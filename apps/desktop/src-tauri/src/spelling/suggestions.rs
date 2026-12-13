//! Native suggestion search compatible with Electron's nspell ranking.
//! Dictionary forms and edit tables are expanded at build time.
use super::{Dictionary, RU, rules};
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

#[derive(serde::Deserialize)]
struct Edits {
    letters: Vec<char>,
    keyboard: Vec<String>,
    replacements: Vec<(String, String)>,
    excluded: HashSet<String>,
}

static EN: LazyLock<Dictionary> = LazyLock::new(|| {
    fst::Set::new(include_bytes!(concat!(env!("OUT_DIR"), "/en-suggest.fst")).as_slice()).unwrap()
});
static EN_EDITS: LazyLock<Edits> =
    LazyLock::new(|| serde_json::from_str(include_str!("../../gen/spelling/en.json")).unwrap());
static RU_EDITS: LazyLock<Edits> =
    LazyLock::new(|| serde_json::from_str(include_str!("../../gen/spelling/ru.json")).unwrap());

#[derive(PartialEq, Eq)]
enum Case {
    Lower,
    Upper,
    Title,
    Mixed,
}

fn casing(s: &str) -> Case {
    if !s.chars().any(char::is_uppercase) {
        Case::Lower
    } else if !s.chars().any(char::is_lowercase) {
        Case::Upper
    } else if s.starts_with(char::is_uppercase) && !s.chars().skip(1).any(char::is_uppercase) {
        Case::Title
    } else {
        Case::Mixed
    }
}

fn title(lower: &str) -> String {
    let mut chars = lower.chars();
    let Some(first) = chars.next() else {
        return String::new();
    };
    first.to_uppercase().chain(chars).collect()
}

struct Lexicon<'a> {
    base: &'a Dictionary,
    edits: &'a Edits,
    custom: &'a HashSet<String>,
}

impl Lexicon<'_> {
    // Match exact, title and lowercase forms. A known word can
    // be correct and still be excluded as a replacement by Hunspell NOSUGGEST.
    fn known(&self, word: &str, proposing: bool) -> bool {
        let word = word.trim();
        let lookup = |s: &str| {
            (self.base.contains(s) || self.custom.contains(s))
                && (!proposing || !self.edits.excluded.contains(s))
        };
        if lookup(word) {
            return true;
        }
        if !word.chars().any(char::is_uppercase) {
            return false;
        }
        let lower = word.to_lowercase();
        lookup(&lower) || (casing(word) == Case::Upper && lookup(&title(&lower)))
    }

    fn suggest(&self, word: &str) -> Vec<String> {
        if self.known(word, false) {
            return Vec::new();
        }
        let case = casing(word);
        let len = word.encode_utf16().count();
        // Match nspell's length-dependent search budget and stop after
        // the first successful batch at distance two.
        let limit = 15usize.saturating_sub(len).max(3).pow(3);
        let batch = 10usize.saturating_sub(len).max(1).pow(3);
        let mut frontier = Vec::new();
        let mut scores = HashMap::<String, usize>::new();
        // Keep only the prefix needed for the bounded second pass. Repeated
        // edits count as additional votes, even if they yield the same word.
        {
            let mut first = |candidate: String, bonus: usize| {
                if let Some(score) = scores.get_mut(&candidate) {
                    *score += 1;
                } else if self.known(&candidate, true) {
                    scores.insert(candidate, bonus + 1);
                } else if scores.is_empty() && frontier.len() < limit.next_multiple_of(batch) {
                    frontier.push(candidate);
                }
            };
            self.edits.preferred(word, |s| first(s, 10));
            let mut generate = |s: &str| self.edits.single(s, |edit| first(edit, 0));
            generate(word);
            if matches!(case, Case::Lower | Case::Mixed) {
                generate(&title(&word.to_lowercase()));
            }
            let upper = word.to_uppercase();
            if upper != word {
                generate(&upper);
            }
        }
        for chunk in frontier.chunks(batch) {
            if !scores.is_empty() {
                break;
            }
            for candidate in chunk {
                self.edits.single(candidate, |s| {
                    if self.known(&s, true) {
                        *scores.entry(s).or_default() += 1;
                    }
                });
            }
        }
        let mut ranked: Vec<_> = scores.into_iter().collect();
        ranked.sort_by_cached_key(|(text, weight)| {
            let lower = text.to_lowercase();
            (
                std::cmp::Reverse(*weight),
                casing(text) != case,
                lower.replace('ё', "е\u{308}"),
                // In a case-insensitive tie prefer lowercase at the first
                // differing letter (e.g. Кирова before КИРОВА).
                text.chars().map(char::is_uppercase).collect::<Vec<_>>(),
                text.clone(),
            )
        });
        let mut seen = HashSet::new();
        ranked
            .into_iter()
            .map(|(s, _)| s)
            .filter(|s| seen.insert(s.to_lowercase()))
            .take(5)
            .collect()
    }
}

fn flip(c: char) -> char {
    if c.is_uppercase() {
        c.to_lowercase().next().unwrap_or(c)
    } else {
        c.to_uppercase().next().unwrap_or(c)
    }
}

impl Edits {
    fn preferred(&self, word: &str, mut emit: impl FnMut(String)) {
        for (from, to) in &self.replacements {
            for (i, _) in word.char_indices() {
                if word[i..].starts_with(from) {
                    emit(word.replacen(from, to, 1));
                }
            }
        }
        // Keyboard neighbours and common missing / extra double letters.
        let mut doubles = vec![String::new()];
        for (i, c) in word.char_indices() {
            let suffix = &word[i + c.len_utf8()..];
            let lower = c.to_lowercase().next().unwrap_or(c);
            let mut used = HashSet::new();
            for keys in self.keyboard.iter().filter(|row| row.contains(lower)) {
                for key in keys.chars().filter(|&key| key != lower && used.insert(key)) {
                    let replacement = if c.is_uppercase() { flip(key) } else { key };
                    emit(format!("{}{replacement}{suffix}", &word[..i]));
                }
            }
            let count = doubles.len();
            for index in 0..count {
                // Only the first five prefixes branch, bounding growth on long words.
                if index <= 4 {
                    let mut alt = doubles[index].clone();
                    if !suffix.starts_with(c) {
                        alt.extend([c, c]);
                    }
                    doubles.push(alt);
                }
                doubles[index].push(c);
            }
        }
        doubles.into_iter().for_each(emit);
    }

    fn single(&self, word: &str, mut emit: impl FnMut(String)) {
        let sentence = casing(word) == Case::Title;
        for (i, c) in word
            .char_indices()
            .chain(std::iter::once((word.len(), '\0')))
        {
            let (left, right) = word.split_at(i);
            let tail = right.get(c.len_utf8()..).unwrap_or_default();
            if let Some(next) = tail.chars().next() {
                let rest = &tail[next.len_utf8()..];
                if c.is_uppercase() != next.is_uppercase() {
                    emit(format!("{left}{}{rest}", flip(next)));
                    emit(format!("{left}{}{}{rest}", flip(next), flip(c)));
                }
                emit(format!("{left}{tail}"));
                emit(format!("{left}{next}{c}{rest}"));
            } else {
                emit(format!("{left}{tail}"));
            }
            let upper = if right.is_empty() {
                word.ends_with(char::is_uppercase)
            } else {
                c.is_uppercase()
            };
            for &letter in &self.letters {
                let mut inject = |ch| {
                    emit(format!("{left}{ch}{right}"));
                    emit(format!("{left}{ch}{tail}"));
                };
                if !upper || !sentence || !letter.is_lowercase() {
                    inject(letter);
                }
                if upper && letter.is_lowercase() {
                    inject(flip(letter));
                }
            }
        }
    }
}

fn suggest(
    word: String,
    languages: Vec<String>,
    custom: Vec<String>,
) -> Result<Vec<String>, String> {
    if word.encode_utf16().nth(64).is_some() || languages.is_empty() {
        return Ok(Vec::new());
    }
    let word = word.trim();
    let enabled = |prefix| {
        languages
            .iter()
            .any(|s| s.to_ascii_lowercase().starts_with(prefix))
    };
    let langs = rules::suggestion_languages(word.to_owned(), enabled("ru"), enabled("en"))?;
    let custom = rules::normalize_words(custom)?.into_iter().collect();
    let mut results = Vec::new();
    for lang in langs {
        if lang == "ru" {
            results.extend(
                Lexicon {
                    base: &RU,
                    edits: &RU_EDITS,
                    custom: &custom,
                }
                .suggest(word),
            );
        } else {
            results.extend(
                Lexicon {
                    base: &EN,
                    edits: &EN_EDITS,
                    custom: &custom,
                }
                .suggest(&word.replace('’', "'")),
            );
        }
    }
    rules::unique_suggestions(results)
}

#[tauri::command]
pub async fn suggest_words(
    word: String,
    languages: Vec<String>,
    custom: Vec<String>,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || suggest(word, languages, custom))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ordered_suggestions() {
        let expected: Vec<Vec<String>> =
            serde_json::from_str(include_str!("../../../rust/spell-rules/expected.json")).unwrap();
        let both = vec!["ru-RU".into(), "en-US".into()];
        for (i, word) in ["превет", "helo", "   ", "карова", "wurld"]
            .iter()
            .enumerate()
        {
            assert_eq!(
                suggest(word.to_string(), both.clone(), vec![]).unwrap(),
                expected[i + 4],
                "{word}"
            );
        }
        assert!(
            suggest("превет".into(), both.clone(), vec!["Превет".into()])
                .unwrap()
                .is_empty()
        );
        assert_eq!(
            suggest("превет".into(), both.clone(), vec![]).unwrap(),
            expected[4]
        );
        assert!(suggest("helo".into(), vec![], vec![]).unwrap().is_empty());
        assert!(suggest("😀".repeat(33), both, vec![]).unwrap().is_empty());
    }
    #[test]
    #[ignore = "run via rust/spell-rules/check-tauri-suggestions.mjs"]
    fn electron_comparison() {
        type Query = (String, Vec<String>, Vec<String>);
        let cases: Vec<Query> =
            serde_json::from_str(&std::env::var("TC_SUGGEST_CASES").unwrap()).unwrap();
        let results: Vec<_> = cases
            .into_iter()
            .map(|(word, langs, custom)| suggest(word, langs, custom).unwrap())
            .collect();
        println!("SUGGESTIONS={}", serde_json::to_string(&results).unwrap());
    }

    #[test]
    #[ignore = "manual timing, run alone with --release --nocapture"]
    fn suggestion_latency() {
        let query = |word: &str| {
            let start = std::time::Instant::now();
            let result = suggest(word.into(), vec!["ru".into(), "en".into()], vec![]).unwrap();
            assert!(!result.is_empty());
            start.elapsed()
        };
        let cold = query("превет");
        query("helo");
        let mut samples = Vec::new();
        for _ in 0..5 {
            samples.extend(["превет", "helo", "карова", "wurld"].map(query));
        }
        samples.sort_unstable();
        println!(
            "First RU {cold:?}, warm median {:?}",
            samples[samples.len() / 2]
        );
    }
}
