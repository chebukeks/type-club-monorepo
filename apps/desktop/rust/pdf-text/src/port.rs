//! PDF text reconstruction for the desktop importer.
#![forbid(unsafe_code)]

use regex::Regex;
use std::sync::LazyLock;

// ECMAScript whitespace includes BOM and excludes NEXT LINE.
fn pattern(source: &str) -> Regex {
    Regex::new(&source.replace(r"\s", r"[[\s\uFEFF]--[\u0085]]")).unwrap()
}

static PAGE: LazyLock<Regex> = LazyLock::new(|| {
    pattern(
        r"(?i)^[ \t]*(?:Страница|Page)\s+[0-9]+(?:\s*(?:из|of)\s*[0-9]+)?[ \t]*(?:$|[\n\u2028\u2029])",
    )
});
static DASHED: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"^[ \t]*[-–—]\s*[0-9]+\s*[-–—][ \t]*(?:$|[\n\u2028\u2029])"));
static NUMBER: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"^[ \t]*[0-9]{1,4}[ \t]*(?:$|[\n\u2028\u2029])"));
static HYPHEN: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"([а-яa-zА-ЯA-Z0-9])-[\t ]*\n[\t ]*([а-яa-zА-ЯA-Z0-9])"));
static ITEM: LazyLock<Regex> = LazyLock::new(|| pattern(r"^(?:[-*+•–]|[0-9]+[.)]|#{1,6})\s"));

fn remove_headers(mut text: &str, header: &Regex) -> String {
    // JS multiline anchors also recognize Unicode separators. A header may span lines.
    let mut result = String::with_capacity(text.len());
    let breaks = ['\n', '\u{2028}', '\u{2029}'];
    while !text.is_empty() {
        if let Some(found) = header.find(text) {
            let end = found.as_str().trim_end_matches(breaks).len();
            text = &text[end..];
        }
        let line = text.split_inclusive(breaks).next().unwrap_or_default();
        result.push_str(line);
        text = &text[line.len()..];
    }
    result
}

pub fn clean_pdf_text(raw_text: String) -> Result<String, String> {
    let normalized = raw_text.replace("\r\n", "\n").replace('\r', "\n");
    let text = [&*PAGE, &*DASHED, &*NUMBER]
        .into_iter()
        .fold(normalized, |s, re| remove_headers(&s, re));
    let text = HYPHEN.replace_all(&text, "$1$2");
    let mut output = String::with_capacity(text.len());
    let mut previous = "";
    for raw in text.split('\n') {
        let line =
            raw.trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}'));
        if !line.is_empty() {
            if !output.is_empty() {
                let paragraph = previous.is_empty()
                    || ITEM.is_match(line)
                    || (previous.ends_with(['.', '!', '?', ':'])
                        && matches!(line.chars().next(), Some('А'..='Я' | 'A'..='Z' | 'Ё'))
                        && (previous.encode_utf16().take(50).count() < 50
                            || ITEM.is_match(previous)));
                output.push_str(if paragraph { "\n\n" } else { " " });
            }
            output.push_str(line);
        }
        previous = line;
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reconstructs_pdf() {
        let text = "Страница 1 из 2\r\nИсследо-\nвание.\nЁж\n— 2 —\n• пункт\nсписка";
        assert_eq!(
            clean_pdf_text(text.into()).unwrap(),
            "Исследование.\n\nЁж\n\n• пункт списка"
        );
    }

    #[test]
    fn counts_utf16_units_at_sentence_boundary() {
        let prefix = "😀".repeat(24);
        for (extra, separator) in [("", "\n\n"), ("x", " ")] {
            let sentence = format!("{prefix}{extra}.");
            assert_eq!(
                clean_pdf_text(format!("{sentence}\nNext")).unwrap(),
                format!("{sentence}{separator}Next")
            );
        }
    }
}
