#![forbid(unsafe_code)]
use regex::Regex;
use std::collections::HashSet;
use std::sync::LazyLock;

fn trim(s: &str) -> &str {
    s.trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}'))
}

fn candidate(raw: &str) -> bool {
    static SKIP: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"[0-9._/\\:@#%&*~^|<>=+$]|^[`()\[\]{}-]+$|^\p{Lu}{2,}$|[а-яА-Яa-zA-Z][A-Z]")
            .unwrap()
    });
    let word = trim(raw);
    word.encode_utf16().nth(1).is_some() && !SKIP.is_match(word)
}

pub fn candidate_indexes(words: Vec<String>) -> Result<Vec<f64>, String> {
    Ok(words
        .iter()
        .enumerate()
        .filter(|(_, s)| candidate(s))
        .map(|(i, _)| i as f64)
        .collect())
}

pub fn normalize_words(words: Vec<String>) -> Result<Vec<String>, String> {
    let mut seen = HashSet::new();
    Ok(words
        .iter()
        .map(|s| trim(s).to_lowercase())
        .filter(|s| !s.is_empty() && seen.insert(s.clone()))
        .collect())
}

pub fn suggestion_languages(word: String, ru: bool, en: bool) -> Result<Vec<String>, String> {
    if trim(&word).is_empty() {
        return Ok(Vec::new());
    }
    if ru && word.chars().any(|c| ('\u{400}'..='\u{4ff}').contains(&c)) {
        return Ok(vec!["ru".into()]);
    }
    if en && word.bytes().any(|c| c.is_ascii_alphabetic()) {
        return Ok(vec!["en".into()]);
    }
    let mut langs = Vec::new();
    if ru {
        langs.push("ru".into());
    }
    if en {
        langs.push("en".into());
    }
    Ok(langs)
}

pub fn unique_suggestions(words: Vec<String>) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    for word in words {
        if !out.contains(&word) {
            out.push(word);
        }
        if out.len() == 5 {
            break;
        }
    }
    Ok(out)
}

// Mirrored from modernWords.ts. The shadow test exercises every prefix and ending.
const PREFIXES: &[&str] = &[
    "нейро",
    "меж",
    "микро",
    "макро",
    "мульти",
    "поли",
    "моно",
    "стерео",
    "видео",
    "аудио",
    "фото",
    "кино",
    "теле",
    "радио",
    "био",
    "гео",
    "эко",
    "агро",
    "социо",
    "психо",
    "кибер",
    "нано",
    "квази",
    "псевдо",
    "супер",
    "гипер",
    "ультра",
    "экстра",
    "пост",
    "прото",
    "пан",
    "анти",
    "контр",
    "дез",
    "суб",
    "транс",
    "интер",
    "пара",
    "орто",
    "мета",
    "изо",
    "гомо",
    "гетеро",
    "авто",
    "авиа",
    "аэро",
    "гидро",
    "термо",
    "электро",
    "опто",
    "кванто",
    "хроно",
    "турбо",
    "крипто",
    "фито",
    "зоо",
    "антропо",
    "кардио",
    "иммуно",
    "фармако",
    "токсико",
    "пато",
    "морфо",
    "этно",
    "лингво",
    "астро",
    "космо",
    "спец",
    "гос",
    "глав",
];
const ENDINGS: &[&str] = &["остью", "ость", "ости", "остям", "остями", "остях", "остей"];

pub fn russian_forms(lower: String) -> Result<serde_json::Value, String> {
    let mut adjectives = Vec::new();
    for ending in ENDINGS {
        if let Some(stem) = lower.strip_suffix(ending) {
            for suffix in ["ый", "ный", "нный", "ий"] {
                adjectives.push(format!("{stem}{suffix}"));
            }
        }
    }
    let roots: Vec<_> = PREFIXES
        .iter()
        .filter_map(|prefix| lower.strip_prefix(prefix))
        .filter(|root| root.encode_utf16().nth(2).is_some())
        .collect();
    // JS slices by UTF-16 code unit. Return offsets to avoid copying every pair of stems.
    let mut joins = Vec::new();
    let len = lower.encode_utf16().count();
    if len >= 8 {
        for (i, c) in lower.encode_utf16().enumerate().take(len - 3).skip(3) {
            if c == 'о' as u16 || c == 'е' as u16 {
                joins.push(i);
            }
        }
    }
    Ok(serde_json::json!({"adjectives":adjectives, "roots":roots, "joins":joins}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ignores_markup_and_acronyms() {
        for word in ["ЁЖ", "API", "abcZ", "file.md", "x1", "[]"] {
            assert!(!candidate(word));
        }
        for word in ["ёж", "Дом", "по-русски", "word"] {
            assert!(candidate(word));
        }
    }
    #[test]
    fn uses_utf16_offsets() {
        assert_eq!(
            russian_forms("😀аоабвг".into()).unwrap()["joins"],
            serde_json::json!([3])
        );
    }
    #[test]
    fn preserves_suggestion_priority() {
        let words = ["б", "а", "б", "в", "г", "д", "е"]
            .map(String::from)
            .to_vec();
        assert_eq!(
            unique_suggestions(words).unwrap(),
            ["б", "а", "в", "г", "д"]
        );
    }
}
