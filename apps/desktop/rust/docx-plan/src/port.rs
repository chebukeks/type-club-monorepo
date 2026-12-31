#![forbid(unsafe_code)]
use regex::Regex;
use serde_json::{Value, json};
use std::sync::LazyLock;

pub fn clean_export_markdown(markdown: String) -> Result<String, String> {
    static RULES: LazyLock<[Regex; 5]> = LazyLock::new(|| {
        [
        r"(?s)^---.*?---\r?\n*",
        r"(?s)^\+\+\+.*?\+\+\+\r?\n*",
        r#"(?s)<(?i-u:span)[^>]*(?i-u:class)="[^"]*(?i-u:suggestion-delete)[^"]*"[^>]*>.*?</(?i-u:span)>"#,
        r#"(?s)<(?i-u:span)[^>]*(?i-u:class)="[^"]*(?i-u:suggestion-insert)[^"]*"[^>]*>(.*?)</(?i-u:span)>"#,
        r#"(?s)<(?i-u:span)[^>]*(?i-u:class)="[^"]*(?i-u:suggestion-note)[^"]*"[^>]*>.*?</(?i-u:span)>"#,
    ].map(|pattern| Regex::new(pattern).unwrap())
    });
    let mut text = markdown;
    for (rule, replacement) in RULES.iter().zip(["", "", "", "$1", ""]) {
        if let std::borrow::Cow::Owned(next) = rule.replace_all(&text, replacement) {
            text = next;
        }
    }
    Ok(text)
}

fn trim(text: &str) -> &str {
    text.trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}'))
}

fn kind(token: &Value) -> &str {
    token["type"].as_str().unwrap_or_default()
}

fn content(token: &Value) -> &str {
    token["content"].as_str().unwrap_or_default()
}

fn children(token: &Value) -> &[Value] {
    token["children"].as_array().map_or(&[], Vec::as_slice)
}

fn inline(tokens: &[Value]) -> Vec<Value> {
    let mut runs = Vec::new();
    let mut marks = Vec::new();
    for token in tokens {
        let text = content(token);
        match kind(token) {
            "strong_open" => marks.push("bold"),
            "em_open" => marks.push("italic"),
            "s_open" => marks.push("strike"),
            "strong_close" | "em_close" | "s_close" => {
                marks.pop();
            }
            "note_mark" | "note_link" => runs.push(json!({
                "kind":kind(token),"text":text,"id":token["tag"]
            })),
            "code_inline" => runs.push(json!({"kind":"code","text":text})),
            "math_inline" | "math_inline_double" => {
                runs.push(json!({"kind":"math","text":trim(text)}))
            }
            "link_open" | "link_close" => (),
            _ if !text.is_empty() => runs.push(json!({"kind":"text","text":text,"marks":marks})),
            _ => (),
        }
    }
    runs
}

pub fn plan_docx(tokens: serde_json::Value, gost: bool) -> Result<Vec<serde_json::Value>, String> {
    // The JS loop treats non-array primitives as empty, except null/undefined.
    if tokens.is_null() || tokens["$undefined"] == true {
        let label = if tokens.is_null() {
            "null"
        } else {
            "undefined"
        };
        return Err(format!(
            "TypeError: Cannot read properties of {label} (reading 'length')"
        ));
    }
    let tokens = tokens.as_array().map_or(&[][..], Vec::as_slice);
    let mut blocks = Vec::new();
    let mut list = None;
    let mut quote = false;
    let mut header = false;
    let mut rows: Vec<Value> = Vec::new();
    let mut cells = Vec::new();
    let mut i = 0;
    while i < tokens.len() {
        let token = &tokens[i];
        if token.is_null() {
            return Err("TypeError: Cannot read properties of null (reading 'type')".into());
        }
        let next = tokens.get(i + 1).filter(|t| kind(t) == "inline");
        match kind(token) {
            "heading_open" => {
                let level = token["tag"]
                    .as_str()
                    .and_then(|s| s.get(1..))
                    .and_then(|s| s.parse::<u32>().ok())
                    .filter(|n| *n != 0)
                    .unwrap_or(1);
                let mut title = next.map_or("", content);
                if gost {
                    title = title.strip_suffix('.').unwrap_or(title);
                }
                blocks.push(json!({"kind":"heading","level":level,"text":title}));
                if let Some(t) = next {
                    let ch = children(t);
                    if ch.iter().any(|t| matches!(kind(t), "note_mark" | "note_link")) {
                        blocks.last_mut().unwrap()["runs"] = Value::Array(inline(ch));
                    }
                }
                i += 2;
            }
            "code_block" | "fence" => {
                let code = content(token).replace("\r\n", "\n");
                for line in code.strip_suffix('\n').unwrap_or(&code).split('\n') {
                    let text = if line.is_empty() { " " } else { line };
                    blocks.push(json!({"kind":"code","text":text}));
                }
            }
            "math_block" => blocks.push(json!({"kind":"math","text":trim(content(token))})),
            "hr" => blocks.push(json!({"kind":"hr"})),
            "bullet_list_open" => list = Some("bullet"),
            "ordered_list_open" => list = Some("ordered"),
            "bullet_list_close" | "ordered_list_close" => list = None,
            "blockquote_open" => quote = true,
            "blockquote_close" => quote = false,
            "paragraph_open" => {
                if let Some(next) = next {
                    let ch = children(next);
                    if ch.len() == 1 && matches!(kind(&ch[0]), "math_inline_double" | "math_block")
                    {
                        blocks.push(json!({"kind":"math","text":trim(content(&ch[0]))}));
                    } else {
                        let block = list.unwrap_or(if quote { "quote" } else { "paragraph" });
                        blocks.push(json!({"kind":block,"quote":quote,"runs":inline(ch)}));
                    }
                    i += 2;
                }
            }
            "table_open" => rows.clear(),
            "table_close" if !rows.is_empty() => {
                blocks.push(json!({"kind":"table","rows":std::mem::take(&mut rows)}))
            }
            "thead_open" => header = true,
            "thead_close" => header = false,
            "tr_open" => cells.clear(),
            "tr_close" => rows.push(json!({"header":header,"cells":std::mem::take(&mut cells)})),
            "th_open" | "td_open" => {
                if let Some(next) = next {
                    cells.push(inline(children(next)));
                    i += 2;
                }
            }
            _ => (),
        }
        i += 1;
    }
    Ok(blocks)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn keeps_accepted_edits() {
        let source = "---title---\r\n<SPAN class=\"suggestion-delete\">old</SPAN><span class=\"suggestion-insert\">новый</span>";
        assert_eq!(clean_export_markdown(source.into()).unwrap(), "новый");
    }

    #[test]
    fn gost_strips_only_one_period() {
        let tokens = vec![
            json!({"type":"heading_open","tag":"h2"}),
            json!({"type":"inline","content":"A..."}),
        ];
        assert_eq!(
            plan_docx(Value::Array(tokens), true).unwrap()[0]["text"],
            "A.."
        );
    }
}
