#![forbid(unsafe_code)]
use regex::Captures;
use std::borrow::Cow;

// Keep JS non-Unicode word boundaries and whitespace, including BOM but not NEL.
macro_rules! re {
    ($pattern:literal) => {{
        static RE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
            regex::Regex::new(
                &$pattern
                    .replace(r"\b", r"(?-u:\b)")
                    .replace(r"\s", r"[[\s\uFEFF]--[\u0085]]"),
            )
            .unwrap()
        });
        &*RE
    }};
}

fn trim(text: &str) -> &str {
    text.trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}'))
}

fn strip_tags(text: &str) -> Cow<'_, str> {
    re!(r"<[^>]+>").replace_all(text, "")
}

pub fn omml_to_latex(xml_node: String) -> Result<String, String> {
    Ok(trim(&math(&xml_node, 0)?).to_owned())
}

fn math(source: &str, depth: usize) -> Result<String, String> {
    if depth > 32 {
        return Err("OMML nesting limit exceeded".into());
    }
    if !source.contains('<') {
        return Ok(source.to_owned());
    }
    let mut text = source.to_owned();
    // Preserve the order and lazy captures of the original OMML substitutions.
    macro_rules! apply {
        ($pattern:literal, |$part:ident| $render:expr) => {{
            let regex = re!($pattern);
            let mut end = 0;
            let mut output = String::new();
            for caps in regex.captures_iter(&text) {
                let found = caps.get(0).unwrap();
                output.push_str(&text[end..found.start()]);
                let $part = |i: usize| math(caps.get(i).map_or("", |m| m.as_str()), depth + 1);
                output.push_str(&$render);
                end = found.end();
            }
            if end != 0 {
                output.push_str(&text[end..]);
                text = output;
            }
        }};
    }
    apply!(
        r"(?s)<m:f\b[^>]*>.*?<m:num\b[^>]*>(.*?)</m:num>.*?<m:den\b[^>]*>(.*?)</m:den>.*?</m:f>",
        |part| format!("\\frac{{{}}}{{{}}}", part(1)?, part(2)?)
    );
    apply!(
        r"(?s)<m:sSup\b[^>]*>.*?<m:e\b[^>]*>(.*?)</m:e>.*?<m:sup\b[^>]*>(.*?)</m:sup>.*?</m:sSup>",
        |part| format!("{{{}}}^{{{}}}", part(1)?, part(2)?)
    );
    apply!(
        r"(?s)<m:sSub\b[^>]*>.*?<m:e\b[^>]*>(.*?)</m:e>.*?<m:sub\b[^>]*>(.*?)</m:sub>.*?</m:sSub>",
        |part| format!("{{{}}}_{{{}}}", part(1)?, part(2)?)
    );
    apply!(
        r"(?s)<m:sSubSup\b[^>]*>.*?<m:e\b[^>]*>(.*?)</m:e>.*?<m:sub\b[^>]*>(.*?)</m:sub>.*?<m:sup\b[^>]*>(.*?)</m:sup>.*?</m:sSubSup>",
        |part| format!("{{{}}}_{{{}}}^{{{}}}", part(1)?, part(2)?, part(3)?)
    );
    apply!(
        r"(?s)<m:rad\b[^>]*>.*?(?:<m:deg\b[^>]*>(.*?)</m:deg>)?.*?<m:e\b[^>]*>(.*?)</m:e>.*?</m:rad>",
        |part| {
            let degree = part(1)?;
            let radicand = part(2)?;
            match trim(&degree) {
                "" => format!("\\sqrt{{{radicand}}}"),
                n => format!("\\sqrt[{n}]{{{radicand}}}"),
            }
        }
    );
    apply!(
        r"(?s)<m:d\b[^>]*>.*?<m:e\b[^>]*>(.*?)</m:e>.*?</m:d>",
        |part| format!("({})", part(1)?)
    );
    let runs = re!(r"(?s)<m:t\b[^>]*>(.*?)</m:t>").replace_all(&text, "$1");
    Ok(strip_tags(&runs).into_owned())
}

fn decode(s: &str) -> String {
    s.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
}

fn inline(s: &str) -> String {
    let s = re!(r"(?is)<strong\b[^>]*>(.*?)</strong>").replace_all(s, "**$1**");
    let s = re!(r"(?is)<b\b[^>]*>(.*?)</b>").replace_all(&s, "**$1**");
    let s = re!(r"(?is)<em\b[^>]*>(.*?)</em>").replace_all(&s, "*$1*");
    let s = re!(r"(?is)<i\b[^>]*>(.*?)</i>").replace_all(&s, "*$1*");
    let s =
        re!(r"(?is)<(?:s|del|strike)\b[^>]*>(.*?)</(?:s|del|strike)>").replace_all(&s, "~~$1~~");
    let s = re!(r"(?is)<code\b[^>]*>(.*?)</code>").replace_all(&s, "`$1`");
    let s = re!(r"(?i)<br\s*/?>").replace_all(&s, "\n");
    decode(&strip_tags(&s)).replace("&nbsp;", " ")
}

fn cell(s: &str) -> String {
    let s = re!(r"(?i)<p\b[^>]*>").replace_all(s, "");
    let s = re!(r"(?i)</p>|<br\s*/?>").replace_all(&s, " ");
    let s = re!(r"(?is)<strong>(.*?)</strong>").replace_all(&s, "**$1**");
    let s = re!(r"(?is)<em>(.*?)</em>").replace_all(&s, "*$1*");
    let s = re!(r"(?is)<s>(.*?)</s>").replace_all(&s, "~~$1~~");
    let s = re!(r"(?is)<code\b[^>]*>(.*?)</code>").replace_all(&s, "`$1`");
    let s = decode(&strip_tags(&s)).replace("&nbsp;", " ");
    re!(r"\n+").replace_all(trim(&s), " ").replace('|', "\\|")
}

fn table(s: &str) -> String {
    let mut rows = Vec::new();
    let mut width = 0;
    for row in re!(r"(?is)<tr\b[^>]*>(.*?)</tr>").captures_iter(s) {
        let cells: Vec<_> = re!(r"(?is)<(?:th|td)\b[^>]*>(.*?)</(?:th|td)>")
            .captures_iter(&row[1])
            .map(|c| cell(&c[1]))
            .collect();
        if !cells.is_empty() {
            width = width.max(cells.len());
            rows.push(cells);
        }
    }
    if rows.is_empty() {
        return String::new();
    }
    rows.insert(1, vec!["---".to_owned(); width]);
    let mut out = String::from("\n\n");
    for mut row in rows {
        row.resize(width, String::new());
        out.push_str(&format!("| {} |\n", row.join(" | ")));
    }
    out.push('\n');
    out
}

fn list(s: &str, ordered: bool) -> String {
    let mut out = String::from("\n\n");
    for (i, item) in re!(r"(?is)<li\b[^>]*>(.*?)</li>")
        .captures_iter(s)
        .enumerate()
    {
        // The TS item stops at the first closing li. A complete nested block
        // inside that capture therefore cannot itself contain a complete item.
        let content =
            re!(r"(?is)<ul\b[^>]*>.*?</ul>|<ol\b[^>]*>.*?</ol>").replace_all(&item[1], "");
        let prefix = if ordered {
            format!("{}. ", i + 1)
        } else {
            "- ".into()
        };
        out.push_str(&format!("{prefix}{}\n", trim(&inline(&content))));
    }
    out.push('\n');
    out
}

pub fn mammoth_html_to_markdown(html: String) -> Result<String, String> {
    let text = trim(&html).replace("\r\n", "\n").replace('\r', "\n");
    let text = re!(r"(?is)<pre\b[^>]*><code\b[^>]*>(.*?)</code></pre>")
        .replace_all(&text, |c: &Captures| {
            format!("\n\n```\n{}\n```\n\n", trim(&decode(&c[1])))
        });
    let text =
        re!(r"(?is)<table\b[^>]*>(.*?)</table>").replace_all(&text, |c: &Captures| table(&c[1]));
    let text =
        re!(r"(?is)<ul\b[^>]*>(.*?)</ul>").replace_all(&text, |c: &Captures| list(&c[1], false));
    let text =
        re!(r"(?is)<ol\b[^>]*>(.*?)</ol>").replace_all(&text, |c: &Captures| list(&c[1], true));
    let mut text = re!(r"(?is)<blockquote\b[^>]*>(.*?)</blockquote>")
        .replace_all(&text, |c: &Captures| {
            let lines = trim(&inline(&c[1]))
                .split('\n')
                .map(|line| match trim(line) {
                    "" => ">".to_owned(),
                    s => format!("> {s}"),
                })
                .collect::<Vec<_>>()
                .join("\n");
            format!("\n\n{lines}\n\n")
        })
        .into_owned();

    static HEADINGS: std::sync::LazyLock<Vec<regex::Regex>> = std::sync::LazyLock::new(|| {
        (1..=6)
            .map(|i| regex::Regex::new(&format!(r"(?is)<h{i}(?-u:\b)[^>]*>(.*?)</h{i}>")).unwrap())
            .collect()
    });
    for (i, heading) in HEADINGS.iter().enumerate().rev() {
        if let Cow::Owned(next) = heading.replace_all(&text, |c: &Captures| {
            let value = inline(&c[1]);
            let title = trim(&value);
            let title = if title.starts_with("**") && title.ends_with("**") {
                trim(&title[2..(title.len() - 2).max(2)])
            } else {
                title
            };
            format!("\n\n{} {title}\n\n", "#".repeat(i + 1))
        }) {
            text = next;
        }
    }

    let text = re!(r"(?i)<hr\s*/?>").replace_all(&text, "\n\n---\n\n");
    let text = re!(r#"(?i)<img\b[^>]*src="([^"]*)"[^>]*alt="([^"]*)"[^>]*/?>"#)
        .replace_all(&text, "\n\n![$2]($1)\n\n");
    let text = re!(r#"(?i)<img\b[^>]*alt="([^"]*)"[^>]*src="([^"]*)"[^>]*/?>"#)
        .replace_all(&text, "\n\n![$1]($2)\n\n");
    let text = re!(r#"(?i)<img\b[^>]*src="([^"]*)"[^>]*/?>"#).replace_all(&text, "\n\n![]($1)\n\n");
    let text = re!(r#"(?is)<a\b[^>]*href="([^"]*)"[^>]*>(.*?)</a>"#)
        .replace_all(&text, |c: &Captures| {
            format!("[{}]({})", trim(&inline(&c[2])), &c[1])
        });
    let text = re!(r"(?is)<p\b[^>]*>(.*?)</p>").replace_all(&text, |c: &Captures| {
        match trim(&inline(&c[1])) {
            "" => String::new(),
            s => format!("\n\n{s}\n\n"),
        }
    });
    Ok(trim(&re!(r"\n{3,}").replace_all(&strip_tags(&text), "\n\n")).to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fraction_with_root() {
        let xml = "<m:f><m:num>1</m:num><m:den><m:rad><m:e>π</m:e></m:rad></m:den></m:f>";
        assert_eq!(omml_to_latex(xml.into()).unwrap(), r"\frac{1}{\sqrt{π}}");
    }

    #[test]
    fn pads_short_rows_and_escapes_pipes() {
        let html = "<table><tr><th>A|B</th></tr><tr><td>1</td><td>2</td></tr></table>";
        assert_eq!(
            mammoth_html_to_markdown(html.into()).unwrap(),
            "| A\\|B |  |\n| --- | --- |\n| 1 | 2 |"
        );
    }

    #[test]
    fn keeps_math_in_paragraphs() {
        let html = "<h2><strong>Формула</strong></h2><p>$x^2$<br>😀</p>";
        assert_eq!(
            mammoth_html_to_markdown(html.into()).unwrap(),
            "## Формула\n\n$x^2$\n😀"
        );
    }
}
