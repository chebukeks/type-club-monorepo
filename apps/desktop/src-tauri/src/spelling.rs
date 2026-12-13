use fst::Set;
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;
pub mod suggestions;

#[allow(dead_code)]
#[path = "../../rust/spell-rules/src/port.rs"]
pub(crate) mod rules;

type Dictionary = Set<&'static [u8]>;
static RU: LazyLock<Dictionary> = LazyLock::new(|| {
    Set::new(include_bytes!(concat!(env!("OUT_DIR"), "/ru.fst")).as_slice()).unwrap()
});
static EN: LazyLock<Dictionary> = LazyLock::new(|| {
    Set::new(include_bytes!(concat!(env!("OUT_DIR"), "/en.fst")).as_slice()).unwrap()
});

struct Checker {
    ru: bool,
    en: bool,
    custom: HashSet<String>,
    checked: HashMap<String, bool>,
}

impl Checker {
    fn valid(&mut self, word: &str) -> bool {
        if word.encode_utf16().nth(1).is_none() {
            return true;
        }
        if let Some(&answer) = self.checked.get(word) {
            return answer;
        }
        let lower = word.to_lowercase();
        let correct = self.custom.contains(&lower)
            || (self.ru && (RU.contains(word) || RU.contains(&lower)))
            || (self.en
                && (EN.contains(word)
                    || EN.contains(&lower)
                    || (word.contains('’') && EN.contains(lower.replace('’', "'")))))
            || (lower.chars().count() <= 128 && self.compound(&lower));
        self.checked.insert(word.to_owned(), correct);
        correct
    }

    fn compound(&mut self, word: &str) -> bool {
        if self.ru
            && let Ok(forms) = rules::russian_forms(word.to_owned())
        {
            for adjective in forms["adjectives"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|s| s.as_str())
            {
                if RU.contains(adjective) {
                    return true;
                }
            }
            for root in forms["roots"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|s| s.as_str())
            {
                if self.valid(root) {
                    return true;
                }
            }
            // Offsets returned by the shared rules are UTF-16 code units.
            let mut joins = forms["joins"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|i| i.as_u64())
                .peekable();
            let mut offset = 0;
            for (byte, ch) in word.char_indices() {
                if joins.peek().is_none() {
                    break;
                }
                if joins.next_if_eq(&offset).is_some() {
                    let stem = &word[..byte];
                    if ["", "ый", "ий", "а", "ь", "о", "ный"]
                        .iter()
                        .any(|ending| RU.contains(format!("{stem}{ending}")))
                        && self.valid(&word[byte + ch.len_utf8()..])
                    {
                        return true;
                    }
                }
                offset += ch.len_utf16() as u64;
            }
        }
        let Some((head, tail)) = word.split_once('-') else {
            return false;
        };
        if !tail.contains('-') {
            if matches!(tail, "то" | "либо" | "нибудь" | "ка" | "де" | "таки" | "с")
                && self.valid(head)
            {
                return true;
            }
            if matches!(head, "кое" | "кой") && self.valid(tail) {
                return true;
            }
            if head == "по"
                && ["", "й", "ый"]
                    .iter()
                    .any(|ending| self.valid(&format!("{tail}{ending}")))
            {
                return true;
            }
        }
        matches!(word, "из-за" | "из-под" | "всё-таки" | "все-таки")
            || word
                .split('-')
                .all(|part| !part.is_empty() && self.valid(part))
    }
}

fn check(
    words: Vec<String>,
    languages: Vec<String>,
    custom: Vec<String>,
) -> Result<Vec<String>, String> {
    let enabled = |prefix| {
        languages
            .iter()
            .any(|lang| lang.to_ascii_lowercase().starts_with(prefix))
    };
    let mut checker = Checker {
        ru: enabled("ru"),
        en: enabled("en"),
        custom: rules::normalize_words(custom)?.into_iter().collect(),
        checked: HashMap::new(),
    };
    let mut errors = Vec::new();
    for index in rules::candidate_indexes(words.clone())? {
        let raw = &words[index as usize];
        if !checker.valid(
            raw.trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}')),
        ) {
            errors.push(raw.clone());
        }
    }
    Ok(errors)
}

#[tauri::command]
pub async fn check_words(
    words: Vec<String>,
    languages: Vec<String>,
    custom: Vec<String>,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || check(words, languages, custom))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn editor_batch() {
        let words = "привет превет карова корова world wurld проверрка проверка"
            .split_whitespace()
            .map(str::to_owned)
            .collect::<Vec<_>>();
        let errors = check(words.clone(), vec!["ru-RU".into(), "en-US".into()], vec![]).unwrap();
        assert_eq!(errors, ["превет", "карова", "wurld", "проверрка"]);
        println!(
            "EDITOR_BATCH={}",
            serde_json::json!({ "words": words, "errors": errors })
        );
    }

    #[test]
    fn matches_electron_batches_and_custom_dictionary() {
        let expected: Vec<Vec<String>> =
            serde_json::from_str(include_str!("../../rust/spell-rules/expected.json")).unwrap();
        let words: Vec<String> =
            serde_json::from_str(include_str!("../../rust/spell-rules/words.json")).unwrap();
        let both = vec!["ru-RU".into(), "en-US".into()];
        for (i, langs) in [
            both.clone(),
            vec!["RU".into()],
            vec!["en-GB".into()],
            vec![],
        ]
        .into_iter()
        .enumerate()
        {
            assert_eq!(check(words.clone(), langs, vec![]).unwrap(), expected[i]);
        }
        let custom = [" ЗЗЗтест ", "зззтест", "слово", "hello"]
            .map(String::from)
            .to_vec();
        let query = ["зззтест", "Зззтест", "слово", "hello"]
            .map(String::from)
            .to_vec();
        assert_eq!(
            check(query.clone(), both.clone(), custom).unwrap(),
            expected[9]
        );
        assert_eq!(check(query, both, vec![]).unwrap(), expected[10]);
    }
}
