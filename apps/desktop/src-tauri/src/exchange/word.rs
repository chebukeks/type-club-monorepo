use super::{Response, converter};
use base64::{Engine, engine::general_purpose::STANDARD};
use roxmltree::{Document, Node};
use std::collections::HashMap;
use std::io::{Cursor, Read};
use zip::{ZipArchive, result::ZipError};

type Archive<'a> = ZipArchive<Cursor<&'a [u8]>>;
const LIMIT: usize = 32 * 1024 * 1024;

fn part(zip: &mut Archive<'_>, name: &str, limit: usize) -> Response<Option<Vec<u8>>> {
    let entry = match zip.by_name(name) {
        Ok(entry) => entry,
        Err(ZipError::FileNotFound) => return Ok(None),
        Err(_) => return Err("DOCX_INVALID".into()),
    };
    if entry.size() > limit as u64 {
        return Err("DOCX_LIMIT".into());
    }
    let mut bytes = vec![];
    entry
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "DOCX_INVALID")?;
    if bytes.len() > limit {
        return Err("DOCX_LIMIT".into());
    }
    Ok(Some(bytes))
}

fn xml(zip: &mut Archive<'_>, name: &str) -> Response<String> {
    String::from_utf8(part(zip, name, LIMIT)?.unwrap_or_default())
        .map_err(|_| "DOCX_INVALID".into())
}

fn attr<'a>(node: Node<'a, '_>, key: &str) -> Option<&'a str> {
    node.attributes()
        .find(|a| a.name() == key)
        .map(|a| a.value())
}
fn child<'a, 'b>(node: Node<'a, 'b>, name: &str) -> Option<Node<'a, 'b>> {
    node.children().find(|n| n.has_tag_name(name))
}
fn val<'a>(node: Node<'a, '_>, name: &str) -> Option<&'a str> {
    child(node, name).and_then(|n| attr(n, "val"))
}
fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

#[derive(Default)]
struct Styles {
    names: HashMap<String, String>,
    ordered: HashMap<(String, String), bool>,
    targets: HashMap<String, String>,
}

impl Styles {
    fn load(zip: &mut Archive<'_>) -> Response<Self> {
        let mut styles = Self::default();
        let names = xml(zip, "word/styles.xml")?;
        if let Ok(doc) = Document::parse(&names) {
            for n in doc.descendants().filter(|n| n.has_tag_name("style")) {
                if let (Some(id), Some(name)) = (attr(n, "styleId"), val(n, "name")) {
                    styles
                        .names
                        .insert(id.into(), name.to_lowercase().replace(' ', ""));
                }
            }
        }
        let rels = xml(zip, "word/_rels/document.xml.rels")?;
        if let Ok(doc) = Document::parse(&rels) {
            for n in doc.descendants().filter(|n| n.has_tag_name("Relationship")) {
                if let (Some(id), Some(target)) = (attr(n, "Id"), attr(n, "Target")) {
                    styles.targets.insert(id.into(), target.into());
                }
            }
        }
        let nums = xml(zip, "word/numbering.xml")?;
        if let Ok(doc) = Document::parse(&nums) {
            let mut formats = HashMap::new();
            for n in doc.descendants().filter(|n| n.has_tag_name("abstractNum")) {
                for level in n.children().filter(|n| n.has_tag_name("lvl")) {
                    if let (Some(id), Some(i), Some(fmt)) = (
                        attr(n, "abstractNumId"),
                        attr(level, "ilvl"),
                        val(level, "numFmt"),
                    ) {
                        formats.insert((id, i), fmt != "bullet");
                    }
                }
            }
            for n in doc.descendants().filter(|n| n.has_tag_name("num")) {
                if let (Some(id), Some(key)) = (attr(n, "numId"), val(n, "abstractNumId")) {
                    for i in 0..9 {
                        let level = i.to_string();
                        if let Some(&ordered) = formats.get(&(key, level.as_str())) {
                            styles.ordered.insert((id.into(), level), ordered);
                        }
                    }
                }
            }
        }
        Ok(styles)
    }

    fn style(&self, id: &str) -> String {
        self.names
            .get(id)
            .cloned()
            .unwrap_or_else(|| id.to_lowercase())
    }

    fn paragraph_tag(&self, p: Node<'_, '_>) -> &'static str {
        let Some(props) = child(p, "pPr") else {
            return "p";
        };
        if let Some(num) = child(props, "numPr")
            && let Some(id) = val(num, "numId").filter(|id| *id != "0")
        {
            let key = (id.to_owned(), val(num, "ilvl").unwrap_or("0").into());
            return if self.ordered.get(&key) == Some(&true) {
                "ol"
            } else {
                "ul"
            };
        }
        match self.style(val(props, "pStyle").unwrap_or("")).as_str() {
            "heading1" | "заголовок1" => "h1",
            "heading2" | "заголовок2" => "h2",
            "heading3" | "заголовок3" => "h3",
            "heading4" | "заголовок4" => "h4",
            "heading5" | "заголовок5" => "h5",
            "heading6" | "заголовок6" => "h6",
            "quote" | "цитата" => "blockquote",
            "codeblock" => "pre",
            _ => "p",
        }
    }
}

struct Renderer<'a> {
    zip: Archive<'a>,
    styles: Styles,
    remaining_images: usize,
}

impl Renderer<'_> {
    fn image(&mut self, drawing: Node<'_, '_>) -> Response<String> {
        let Some(target) = drawing
            .descendants()
            .find_map(|n| attr(n, "embed"))
            .and_then(|id| self.styles.targets.get(id))
        else {
            return Ok(String::new());
        };
        let mime = match target
            .rsplit('.')
            .next()
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str()
        {
            "png" => "png",
            "jpg" | "jpeg" => "jpeg",
            "gif" => "gif",
            "webp" => "webp",
            _ => return Ok(String::new()),
        };
        let Some(bytes) = part(
            &mut self.zip,
            &format!("word/{target}"),
            self.remaining_images,
        )?
        else {
            return Ok(String::new());
        };
        self.remaining_images -= bytes.len();
        let alt = drawing
            .descendants()
            .find_map(|n| attr(n, "descr"))
            .unwrap_or("");
        Ok(format!(
            r#"<img src="data:image/{mime};base64,{}" alt="{}"/>"#,
            STANDARD.encode(bytes),
            escape(alt)
        ))
    }

    fn paragraph(&mut self, p: Node<'_, '_>) -> Response<String> {
        let block = !p.descendants().any(|n| {
            n.has_tag_name("t")
                && n.parent()
                    .is_some_and(|r| r.tag_name().namespace() == p.tag_name().namespace())
                && !n.text().unwrap_or("").trim().is_empty()
        });
        let mut out = String::new();
        for n in p.descendants().filter(|n| n.is_element()) {
            if n.has_tag_name("oMath") {
                let math =
                    converter::omml_to_latex(n.document().input_text()[n.range()].to_owned())?;
                if block {
                    out.push_str(&format!("$$\n{math}\n$$"))
                } else {
                    out.push_str(&format!("${math}$"))
                }
            } else if n.has_tag_name("r") && n.tag_name().namespace() == p.tag_name().namespace() {
                let mut text = String::new();
                for item in n.children().filter(|c| c.is_element()) {
                    match item.tag_name().name() {
                        "t" => text.push_str(&escape(item.text().unwrap_or(""))),
                        "tab" => text.push('\t'),
                        "br" | "cr" => text.push_str("<br/>"),
                        "drawing" => text.push_str(&self.image(item)?),
                        _ => (),
                    }
                }
                if text.is_empty() {
                    continue;
                }
                if let Some(props) = child(n, "rPr") {
                    for (key, tag) in [("b", "strong"), ("i", "em"), ("strike", "s")] {
                        if child(props, key).is_some()
                            && !matches!(val(props, key), Some("0" | "false" | "off"))
                        {
                            text = format!("<{tag}>{text}</{tag}>");
                        }
                    }
                    if self.styles.style(val(props, "rStyle").unwrap_or("")) == "code" {
                        text = format!("<code>{text}</code>");
                    }
                }
                if let Some(url) = n
                    .parent()
                    .filter(|p| p.has_tag_name("hyperlink"))
                    .and_then(|p| attr(p, "id"))
                    .and_then(|id| self.styles.targets.get(id))
                    .filter(|url| {
                        url.starts_with("https://")
                            || url.starts_with("http://")
                            || url.starts_with("mailto:")
                    })
                {
                    text = format!(r#"<a href="{}">{text}</a>"#, escape(url));
                }
                out.push_str(&text);
            }
        }
        Ok(out)
    }

    fn body(&mut self, body: Node<'_, '_>) -> Response<String> {
        let mut html = String::new();
        let mut current = None;
        for node in body.children().filter(|n| n.is_element()) {
            let tag = self.styles.paragraph_tag(node);
            let list = matches!(tag, "ul" | "ol").then_some(tag);
            if current != list {
                if let Some(old) = current {
                    html.push_str(&format!("</{old}>"));
                }
                if let Some(new) = list {
                    html.push_str(&format!("<{new}>"));
                }
                current = list;
            }
            if node.has_tag_name("p") {
                let text = self.paragraph(node)?;
                let tag = if list.is_some() { "li" } else { tag };
                if tag == "pre" {
                    html.push_str(&format!("<pre><code>{text}</code></pre>"));
                } else {
                    html.push_str(&format!("<{tag}>{text}</{tag}>"));
                }
            } else if node.has_tag_name("tbl") {
                html.push_str("<table>");
                for row in node.children().filter(|n| n.has_tag_name("tr")) {
                    html.push_str("<tr>");
                    for cell in row.children().filter(|n| n.has_tag_name("tc")) {
                        html.push_str("<td>");
                        for p in cell.children().filter(|n| n.has_tag_name("p")) {
                            html.push_str(&format!("<p>{}</p>", self.paragraph(p)?));
                        }
                        html.push_str("</td>");
                    }
                    html.push_str("</tr>");
                }
                html.push_str("</table>");
            }
        }
        if let Some(old) = current {
            html.push_str(&format!("</{old}>"));
        }
        converter::mammoth_html_to_markdown(html)
    }
}

pub fn read(data: &[u8]) -> Response<String> {
    let mut zip = ZipArchive::new(Cursor::new(data)).map_err(|_| "DOCX_INVALID")?;
    let xml = xml(&mut zip, "word/document.xml")?;
    let doc = Document::parse(&xml).map_err(|_| "DOCX_INVALID")?;
    let body = child(doc.root_element(), "body").ok_or("DOCX_INVALID")?;
    let styles = Styles::load(&mut zip)?;
    Renderer {
        zip,
        styles,
        remaining_images: LIMIT,
    }
    .body(body)
}
