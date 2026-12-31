use super::{Response, planner, write_atomic};
use serde_json::Value;
use std::{
    fs::File,
    io::{self, Cursor, Read, Write},
    path::Path,
};
use zip::{ZipArchive, ZipWriter, write::SimpleFileOptions};

pub(super) fn save(path: &Path, tokens: Value, gost: bool) -> Response<bool> {
    if !tokens.is_array() {
        return Err("DOCX_INVALID".into());
    }
    let mut tokens = tokens;
    let toc = if tokens[0]["type"] == "toc" {
        tokens.as_array_mut().unwrap().remove(0)
    } else {
        Value::Null
    };
    let notes = if tokens[0]["type"] == "notes" {
        tokens.as_array_mut().unwrap().remove(0)
    } else {
        Value::Null
    };
    let mut blocks = planner::plan_docx(tokens, gost)?;
    if let Some(title) = toc["content"].as_str() {
        blocks.insert(0, serde_json::json!({"kind":"toc","text":title}));
    }
    write_atomic(path, "docx", |file| {
        package(file, blocks, items(&notes["children"]), gost).map_err(|e| e.to_string())
    })
}

// Blank packages carry the reference styles, section settings and footer.
// Stream the document into the archive without an intermediate XML buffer.
fn package(
    file: &mut File,
    blocks: Vec<Value>,
    notes: &[Value],
    gost: bool,
) -> Result<(), Box<dyn std::error::Error>> {
    let blank: &[u8] = if gost {
        include_bytes!("../../templates/gost.docx")
    } else {
        include_bytes!("../../templates/standard.docx")
    };
    let mut template = ZipArchive::new(Cursor::new(blank))?;
    let mut zip = ZipWriter::new(file);
    const DOC: &str = "word/document.xml";
    const NUM: &str = "word/numbering.xml";
    const NOTES: &str = "word/footnotes.xml";
    const CORE: &str = "docProps/core.xml";
    for i in 0..template.len() {
        let entry = template.by_index(i)?;
        if !entry.is_dir() && !matches!(entry.name()?.as_ref(), DOC | NUM | CORE | NOTES) {
            zip.raw_copy_file(entry)?;
        }
    }
    let mut lists = Vec::new();
    let style = Style::new(gost);
    for name in [DOC, NUM, CORE, NOTES] {
        let mut xml = String::new();
        template.by_name(name)?.read_to_string(&mut xml)?;
        zip.start_file(name, SimpleFileOptions::default())?;
        match name {
            NOTES if !notes.is_empty() => {
                let (head, _) = xml
                    .split_once("</w:footnotes>")
                    .ok_or("Missing footnotes")?;
                zip.write_all(head.as_bytes())?;
                for note in notes {
                    let id = note["tag"].as_str().unwrap_or_default().parse::<u32>()?;
                    let mark = escape(note["content"].as_str().unwrap_or_default());
                    write!(
                        zip,
                        r#"<w:footnote w:id="{id}"><w:p><w:bookmarkStart w:id="{id}" w:name="TCNote{id}"/><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t>{mark}</w:t></w:r><w:bookmarkEnd w:id="{id}"/>"#
                    )?;
                    for (i, paragraph) in items(&note["children"]).iter().enumerate() {
                        if i > 0 {
                            write!(zip, "</w:p><w:p>")?;
                        }
                        Run {
                            font: style.font,
                            size: 20,
                            ..Default::default()
                        }
                        .write(
                            &mut zip,
                            &format!(" {}", paragraph["content"].as_str().unwrap_or_default()),
                        )?;
                    }
                    write!(zip, "</w:p></w:footnote>")?;
                }
                write!(zip, "</w:footnotes>")?;
            }
            DOC if !blocks.is_empty() => {
                let (head, tail) = xml.split_once("<w:p/>").ok_or("Missing blank paragraph")?;
                zip.write_all(head.as_bytes())?;
                let has_toc = blocks[0]["kind"] == "toc";
                for (index, block) in blocks.iter().enumerate() {
                    if block["kind"] == "toc" {
                        write!(
                            zip,
                            r#"<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>{}</w:t></w:r></w:p>"#,
                            escape(block["text"].as_str().unwrap_or_default())
                        )?;
                        write!(
                            zip,
                            r#"<w:p><w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \o "1-6" \h \z \u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r></w:p>"#
                        )?;
                        for (target, heading) in blocks
                            .iter()
                            .enumerate()
                            .filter(|(_, b)| b["kind"] == "heading")
                        {
                            let indent =
                                heading["level"].as_u64().unwrap_or(1).saturating_sub(1) * 360;
                            let text = escape(heading["text"].as_str().unwrap_or_default());
                            write!(
                                zip,
                                r#"<w:p><w:pPr><w:ind w:left="{indent}"/></w:pPr><w:hyperlink w:anchor="Section{target}"><w:r><w:t>{text}</w:t></w:r></w:hyperlink></w:p>"#
                            )?;
                        }
                        write!(
                            zip,
                            r#"<w:p><w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:br w:type="page"/></w:r></w:p>"#
                        )?;
                    } else {
                        style.block(&mut zip, block, &mut lists, has_toc.then_some(index))?;
                    }
                }
                zip.write_all(tail.as_bytes())?;
            }
            NUM => {
                zip.write_all(
                    xml.strip_suffix("</w:numbering>")
                        .ok_or("Invalid numbering")?
                        .as_bytes(),
                )?;
                for (i, id) in lists.iter().enumerate() {
                    write!(
                        zip,
                        r#"<w:num w:numId="{}"><w:abstractNumId w:val="{id}"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>"#,
                        i + 2
                    )?;
                }
                write!(zip, "</w:numbering>")?;
            }
            CORE => {
                let now = chrono::DateTime::<chrono::Utc>::from(std::time::SystemTime::now())
                    .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
                zip.write_all(xml.replace("2000-01-01T00:00:00.000Z", &now).as_bytes())?;
            }
            _ => zip.write_all(xml.as_bytes())?,
        }
    }
    zip.finish()?;
    Ok(())
}

fn escape(text: &str) -> String {
    let mut xml = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => xml.push_str("&amp;"),
            '<' => xml.push_str("&lt;"),
            '>' => xml.push_str("&gt;"),
            '"' => xml.push_str("&quot;"),
            '\'' => xml.push_str("&apos;"),
            '\t' | '\n' | '\r' => xml.push(c),
            '\u{fffe}' | '\u{ffff}' | '\0'..='\u{1f}' => (),
            _ => xml.push(c),
        }
    }
    xml
}

#[derive(Default)]
struct Run<'a> {
    font: &'a str,
    size: u8,
    color: Option<&'a str>,
    bold: Option<bool>,
    italic: Option<bool>,
    strike: bool,
    inline_code: bool,
    shading: bool,
}

impl Run<'_> {
    fn write(&self, out: &mut impl Write, text: &str) -> io::Result<()> {
        write!(out, "<w:r><w:rPr>")?;
        if self.inline_code {
            write!(out, r#"<w:rStyle w:val="Code"/>"#)?;
        }
        let font = self.font;
        write!(
            out,
            r#"<w:rFonts w:ascii="{font}" w:cs="{font}" w:eastAsia="{font}" w:hAnsi="{font}"/>"#
        )?;
        for (attr, flag) in [("b", self.bold), ("i", self.italic)] {
            if let Some(enabled) = flag {
                let val = if enabled { "" } else { r#" w:val="false""# };
                write!(out, "<w:{attr}{val}/><w:{attr}Cs{val}/>")?;
            }
        }
        if self.strike {
            write!(out, "<w:strike/>")?;
        }
        if let Some(color) = self.color {
            write!(out, r#"<w:color w:val="{color}"/>"#)?;
        }
        let size = self.size;
        write!(out, r#"<w:sz w:val="{size}"/><w:szCs w:val="{size}"/>"#)?;
        if self.shading {
            write!(out, r#"<w:shd w:fill="F3F4F6" w:val="clear"/>"#)?;
        }
        write!(
            out,
            r#"</w:rPr><w:t xml:space="preserve">{}</w:t></w:r>"#,
            escape(text)
        )
    }
}

fn math(out: &mut impl Write, text: &str) -> io::Result<()> {
    write!(
        out,
        "<m:oMath><m:r><m:t>{}</m:t></m:r></m:oMath>",
        escape(text)
    )
}

fn spacing(out: &mut impl Write, before: u16, after: u16, line: u16) -> io::Result<()> {
    write!(
        out,
        r#"<w:spacing w:after="{after}" w:before="{before}" w:line="{line}"/>"#
    )
}

fn items(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}

struct Style {
    gost: bool,
    font: &'static str,
    size: u8,
    small: u8,
    line: u16,
    align: &'static str,
}

impl Style {
    fn new(gost: bool) -> Self {
        if gost {
            Self {
                gost,
                font: "Times New Roman",
                size: 28,
                small: 24,
                line: 360,
                align: "both",
            }
        } else {
            Self {
                gost,
                font: "Calibri",
                size: 22,
                small: 20,
                line: 276,
                align: "left",
            }
        }
    }

    fn runs(
        &self,
        out: &mut impl Write,
        runs: &Value,
        quote: bool,
        header: Option<bool>,
    ) -> io::Result<()> {
        for run in items(runs) {
            let text = run["text"].as_str().unwrap_or_default();
            let marked = |mark: &str| items(&run["marks"]).iter().any(|m| m == mark);
            match run["kind"].as_str() {
                Some(kind @ ("note_mark" | "note_link")) => {
                    let id = run["id"]
                        .as_str()
                        .and_then(|s| s.parse::<u32>().ok())
                        .ok_or(io::ErrorKind::InvalidData)?;
                    if kind == "note_link" {
                        write!(out, r#"<w:hyperlink w:anchor="TCNote{id}">"#)?;
                    }
                    write!(
                        out,
                        r#"<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr>"#
                    )?;
                    if kind == "note_mark" {
                        write!(
                            out,
                            r#"<w:footnoteReference w:id="{id}" w:customMarkFollows="1"/>"#
                        )?;
                    }
                    write!(out, "<w:t>{}</w:t></w:r>", escape(text))?;
                    if kind == "note_link" {
                        write!(out, "</w:hyperlink>")?;
                    }
                }
                Some("math") => math(out, text)?,
                Some("code") => Run {
                    font: "Consolas",
                    size: self.small,
                    inline_code: true,
                    shading: !self.gost,
                    ..Default::default()
                }
                .write(out, text)?,
                _ => Run {
                    font: self.font,
                    size: if header.is_some() {
                        self.small
                    } else {
                        self.size
                    },
                    color: self.gost.then_some("000000"),
                    bold: marked("bold").then_some(true).or(header),
                    italic: marked("italic")
                        .then_some(true)
                        .or(header.is_none().then_some(quote)),
                    strike: marked("strike"),
                    ..Default::default()
                }
                .write(out, text)?,
            }
        }
        Ok(())
    }

    fn block(
        &self,
        out: &mut impl Write,
        block: &Value,
        lists: &mut Vec<u8>,
        bookmark: Option<usize>,
    ) -> io::Result<()> {
        let kind = block["kind"].as_str().unwrap_or_default();
        let text = block["text"].as_str().unwrap_or_default();
        let gost = self.gost;
        if kind == "table" {
            return self.table(out, items(&block["rows"]));
        }
        write!(out, "<w:p><w:pPr>")?;
        match kind {
            "heading" => {
                let level = block["level"].as_u64().unwrap_or(1);
                write!(out, r#"<w:pStyle w:val="Heading{level}"/>"#)?;
                let (before, after, size, color, align) = match (gost, level) {
                    (true, 1) => (360, 240, 32, "000000", "center"),
                    (true, _) => (240, 180, 28, "000000", "left"),
                    (false, 1) => (240, 120, 36, "1F4E79", "left"),
                    (false, 2) => (240, 120, 28, "2F5597", "left"),
                    _ => (240, 120, 24, "333333", "left"),
                };
                spacing(out, before, after, self.line)?;
                if gost && level > 1 {
                    write!(out, r#"<w:ind w:firstLine="709"/>"#)?;
                }
                write!(out, r#"<w:jc w:val="{align}"/>"#)?;
                if let Some(id) = bookmark {
                    write!(
                        out,
                        r#"<w:outlineLvl w:val="{}"/></w:pPr><w:bookmarkStart w:id="{id}" w:name="Section{id}"/>"#,
                        level.saturating_sub(1)
                    )?;
                } else {
                    write!(out, "</w:pPr>")?;
                }
                if block["runs"].is_array() {
                    self.runs(out, &block["runs"], false, None)?;
                } else {
                    Run {
                        font: self.font,
                        size,
                        color: Some(color),
                        bold: Some(true),
                        ..Default::default()
                    }
                    .write(out, text)?;
                }
                if let Some(id) = bookmark {
                    write!(out, r#"<w:bookmarkEnd w:id="{id}"/>"#)?;
                }
            }
            "code" => {
                write!(out, r#"<w:pStyle w:val="CodeBlock"/>"#)?;
                if !gost {
                    write!(
                        out,
                        r#"<w:pBdr><w:left w:val="single" w:color="D0D5DD" w:sz="12"/></w:pBdr><w:shd w:fill="F4F5F7" w:val="clear"/>"#
                    )?;
                }
                spacing(out, 0, 0, 240)?;
                write!(out, "</w:pPr>")?;
                Run {
                    font: "Consolas",
                    size: if gost { 22 } else { 19 },
                    ..Default::default()
                }
                .write(out, text)?;
            }
            "math" => {
                spacing(out, 180, 180, 240)?;
                write!(out, r#"<w:jc w:val="center"/></w:pPr>"#)?;
                math(out, text)?;
            }
            "hr" => {
                let color = if gost { "000000" } else { "CCCCCC" };
                write!(
                    out,
                    r#"<w:pBdr><w:bottom w:val="single" w:color="{color}" w:sz="6"/></w:pBdr><w:spacing w:after="180" w:before="180"/></w:pPr>"#
                )?;
            }
            "paragraph" | "quote" | "bullet" | "ordered" => {
                if kind == "quote" {
                    let color = if gost { "000000" } else { "4F81BD" };
                    write!(
                        out,
                        r#"<w:pStyle w:val="Quote"/><w:pBdr><w:left w:val="single" w:color="{color}" w:sz="24"/></w:pBdr>"#
                    )?;
                    spacing(out, 120, 120, self.line)?;
                    write!(out, r#"<w:ind w:left="709"/>"#)?;
                } else {
                    if kind == "paragraph" {
                        let space = if gost { 0 } else { 80 };
                        spacing(out, space, space, self.line)?;
                        if gost {
                            write!(out, r#"<w:ind w:firstLine="709"/>"#)?;
                        }
                    } else {
                        // The blank template reserves numId 1. Allocate subsequent
                        // instances in order of first use, as the Electron exporter does.
                        let id = if kind == "ordered" {
                            4
                        } else if gost {
                            3
                        } else {
                            2
                        };
                        let index = lists.iter().position(|v| *v == id).unwrap_or_else(|| {
                            lists.push(id);
                            lists.len() - 1
                        });
                        write!(
                            out,
                            r#"<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="{}"/></w:numPr>"#,
                            index + 2
                        )?;
                        spacing(out, 40, 40, self.line)?;
                    }
                    write!(out, r#"<w:jc w:val="{}"/>"#, self.align)?;
                }
                write!(out, "</w:pPr>")?;
                self.runs(out, &block["runs"], block["quote"] == true, None)?;
            }
            _ => return Err(io::Error::other("Unsupported DOCX block")),
        }
        write!(out, "</w:p>")
    }

    fn table(&self, out: &mut impl Write, rows: &[Value]) -> io::Result<()> {
        write!(
            out,
            r#"<w:tbl><w:tblPr><w:tblW w:type="pct" w:w="5000"/><w:tblBorders>"#
        )?;
        for side in ["top", "left", "bottom", "right", "insideH", "insideV"] {
            write!(out, r#"<w:{side} w:val="single" w:color="auto" w:sz="4"/>"#)?;
        }
        write!(out, "</w:tblBorders></w:tblPr><w:tblGrid>")?;
        let columns = rows
            .iter()
            .map(|r| items(&r["cells"]).len())
            .max()
            .unwrap_or_default();
        // A4 width less the section margins, in twips.
        let available = if self.gost { 9638 } else { 9026 };
        for _ in 0..columns {
            let width = (available + columns / 2) / columns;
            write!(out, r#"<w:gridCol w:w="{width}"/>"#)?;
        }
        write!(out, "</w:tblGrid>")?;
        for row in rows {
            let header = row["header"] == true;
            let flag = if header { "" } else { r#" w:val="off""# };
            let align = if header { "center" } else { "left" };
            write!(out, "<w:tr><w:trPr><w:tblHeader{flag}/></w:trPr>")?;
            for cell in items(&row["cells"]) {
                write!(out, "<w:tc>")?;
                if header && !self.gost {
                    write!(
                        out,
                        r#"<w:tcPr><w:shd w:fill="F9FAFB" w:val="clear"/></w:tcPr>"#
                    )?;
                }
                write!(out, "<w:p><w:pPr>")?;
                spacing(out, 40, 40, 240)?;
                write!(out, r#"<w:jc w:val="{align}"/></w:pPr>"#)?;
                self.runs(out, cell, false, Some(header))?;
                write!(out, "</w:p></w:tc>")?;
            }
            write!(out, "</w:tr>")?;
        }
        write!(out, "</w:tbl>")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shared_footnote_has_one_definition_and_a_repeat_link() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notes.docx");
        let tokens = serde_json::json!([
            {"type":"notes","children":[{"tag":"1","content":"[7]","children":[{"content":"A & B"}]}]},
            {"type":"paragraph_open"},
            {"type":"inline","children":[{"type":"note_mark","tag":"1","content":"[7]"},
                {"type":"note_link","tag":"1","content":"[7]"}]},
            {"type":"paragraph_close"}
        ]);
        for gost in [false, true] {
            save(&path, tokens.clone(), gost).unwrap();
            let mut archive = ZipArchive::new(File::open(&path).unwrap()).unwrap();
            let mut xml = String::new();
            archive
                .by_name("word/document.xml")
                .unwrap()
                .read_to_string(&mut xml)
                .unwrap();
            assert_eq!(xml.matches("<w:footnoteReference ").count(), 1);
            assert!(xml.contains("TCNote1"));
            xml.clear();
            archive
                .by_name("word/footnotes.xml")
                .unwrap()
                .read_to_string(&mut xml)
                .unwrap();
            assert!(xml.contains("[7]"));
            assert_eq!(xml.matches("A &amp; B").count(), 1);
        }
    }

    #[test]
    fn contents_field_precedes_heading_on_new_page() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("contents.docx");
        let tokens = serde_json::json!([
            {"type":"toc","content":"Contents"},
            {"type":"heading_open","tag":"h2"},
            {"type":"inline","content":"A & B"},
            {"type":"heading_close"}
        ]);
        for gost in [false, true] {
            save(&path, tokens.clone(), gost).unwrap();
            let mut xml = String::new();
            ZipArchive::new(File::open(&path).unwrap())
                .unwrap()
                .by_name("word/document.xml")
                .unwrap()
                .read_to_string(&mut xml)
                .unwrap();
            let (toc, body) = xml.split_once(r#"<w:br w:type="page"/>"#).unwrap();
            assert!(toc.contains(r#"TOC \o "1-6" \h"#));
            assert!(toc.contains("A &amp; B"));
            assert!(body.contains("Heading2"));
            assert!(toc.contains(r#"w:anchor="Section1""#));
            assert!(body.contains(r#"w:name="Section1""#));
        }
    }

    #[test]
    fn escaped_word_text() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.docx");
        let tokens = serde_json::json!([{"type":"paragraph_open"},{"type":"inline","children":[{"type":"text","content":"Привет\u{1} <&> 😀"}]}]);
        for gost in [false, true] {
            save(&path, tokens.clone(), gost).unwrap();
            let mut xml = String::new();
            ZipArchive::new(File::open(&path).unwrap())
                .unwrap()
                .by_name("word/document.xml")
                .unwrap()
                .read_to_string(&mut xml)
                .unwrap();
            assert!(xml.contains("Привет &lt;&amp;&gt; 😀"));
        }
    }

    #[test]
    #[ignore = "Run via rust/docx-plan/check-tauri-export.mjs"]
    fn compare_docx_exports() {
        let dir = std::path::PathBuf::from(std::env::var_os("TC_DOCX_FIXTURES").unwrap());
        let cases: Vec<(bool, Value)> =
            serde_json::from_slice(&std::fs::read(dir.join("cases.json")).unwrap()).unwrap();
        for (i, (gost, tokens)) in cases.into_iter().enumerate() {
            save(&dir.join(format!("{i}.docx")), tokens, gost).unwrap();
        }
    }
}
