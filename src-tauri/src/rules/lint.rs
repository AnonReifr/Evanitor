//! Contrôle d'âge commun à toute la fiche, et conseils sur les premiers messages.
use std::sync::LazyLock;

use fancy_regex::Regex;
use serde_json::Value;

use super::SHARED;
use crate::re;
use crate::util::{Js, count, is_match, replace_all, squash};

#[derive(Clone)]
pub struct Issue {
    pub error: bool,
    pub code: &'static str,
    pub message: String,
    /// Montré par l'interface, qui a la même règle ; ici, seul l'essai de parité le lit.
    #[cfg_attr(not(test), allow(dead_code))]
    pub excerpt: String,
}
impl Issue {
    #[cfg(test)]
    pub fn value(&self) -> Value {
        serde_json::json!({ "level": if self.error { "error" } else { "warning" }, "code": self.code, "message": self.message, "excerpt": self.excerpt })
    }
    /// Je poste quand je veux : seuls un âge sous 18 ans et une image du dossier perso empêchent un envoi.
    pub fn stops_posting(&self) -> bool {
        self.error && matches!(self.code, "age" | "private-image")
    }
}

struct Patterns {
    ages: Vec<Regex>,
    minor: Regex,
    school: Regex,
    acts: Vec<Regex>,
    speaks: Vec<Regex>,
}
static PATTERNS: LazyLock<Patterns> = LazyLock::new(|| {
    let one = |v: &Value| Regex::new(v.str()).expect("lint pattern");
    let many = |v: &Value| v.items().iter().map(one).collect();
    let l = &SHARED["lint"];
    Patterns { ages: many(&l["ages"]), minor: one(&l["minor"]), school: one(&l["school"]), acts: many(&l["acts"]), speaks: many(&l["speaks"]) }
});

/// (début, texte trouvé, premier groupe)
fn matches<'t>(re: &Regex, text: &'t str) -> Vec<(usize, &'t str, &'t str)> {
    re.captures_iter(text).filter_map(Result::ok).map(|c| {
        let m = c.get(0).expect("whole match");
        (m.start(), m.as_str(), c.get(1).map_or("", |g| g.as_str()))
    }).collect()
}
fn excerpt(text: &str, index: usize, length: usize) -> String {
    let before: Vec<char> = text[..index].chars().collect();
    let start = before.len().saturating_sub(25);
    let tail: String = text[index + length..].chars().take(35).collect();
    let head: String = before[start..].iter().collect();
    format!("{}{}…", if start > 0 { "…" } else { "" }, squash(&format!("{head}{}{tail}", &text[index..index + length])))
}

/// Âges inférieurs à 18 ans : bloquant partout, y compris dans un flash-back.
pub fn lint_ages(text: &str) -> Vec<Issue> {
    let p = &*PATTERNS;
    let mut issues = Vec::new();
    let mut seen = Vec::new();
    for re in &p.ages {
        for (at, found, raw) in matches(re, text) {
            let raw = raw.to_lowercase();
            let age = raw.parse::<usize>().unwrap_or_else(|_| SHARED["lint"]["units"].items().iter().position(|u| u.str() == raw).map_or(99, |i| i + 1));
            if age >= 18 || seen.contains(&at) {
                continue;
            }
            seen.push(at);
            issues.push(Issue { error: true, code: "age", message: format!("Age under 18 ({}). Every character must be 18 or older.", found.trim()), excerpt: excerpt(text, at, found.len()) });
        }
    }
    for (at, found, _) in matches(&p.minor, text) {
        issues.push(Issue { error: true, code: "age", message: format!("“{found}” suggests a minor. Remove it."), excerpt: excerpt(text, at, found.len()) });
    }
    for (at, found, _) in matches(&p.school, text) {
        issues.push(Issue { error: false, code: "age-context", message: format!("“{found}” may suggest a minor. Prefer “college” or “university”."), excerpt: excerpt(text, at, found.len()) });
    }
    issues
}

pub fn lint_first_message(text: &str) -> Vec<Issue> {
    if text.trim().is_empty() {
        return vec![Issue { error: true, code: "empty", message: "The message is empty.".into(), excerpt: String::new() }];
    }
    let p = &*PATTERNS;
    let mut issues: Vec<Issue> = Vec::new();
    let mut push = |error: bool, code: &'static str, message: String, at: usize, found: &str| issues.push(Issue { error, code, message, excerpt: excerpt(text, at, found.len()) });

    for (at, found, _) in matches(re!(r"\{\{\s*([^{}]*?)\s*\}\}"), text) {
        if found != "{{user}}" {
            push(true, "macro", format!("Macro {found} is unusual here: only {{{{user}}}} is expected."), at, found);
        }
    }
    for (at, found, _) in matches(re!(r"(?i)(?<!\{)\{(?:user|char|sub|obj|poss)\}(?!\})"), text) {
        push(true, "macro", format!("Macro {found} is misspelled: use {{{{user}}}}."), at, found);
    }
    let mut flagged = Vec::new();
    for re in &p.speaks {
        for (at, found, _) in matches(re, text) {
            flagged.push(at + found.to_lowercase().find("{{user}}").unwrap_or(0));
            push(true, "user-speaks", "{{user}} speaks. The character must never speak for them.".into(), at, found);
        }
    }
    // Une action attribuée à {{user}} par le personnage dans un dialogue reste permise.
    let narration = replace_all(re!("\"[^\"\\n]*\"|“[^”\\n]*”"), text, |c| " ".repeat(c[0].len()));
    for re in &p.acts {
        for (at, found, _) in matches(re, &narration) {
            if flagged.contains(&at) {
                continue;
            }
            flagged.push(at);
            push(true, "user-acts", format!("{{{{user}}}} acts (“{}”). Describe only the character.", squash(found)), at, found);
        }
    }
    let plain = text.replace("**", "");
    let mut note = |error: bool, code: &'static str, message: &str| issues.push(Issue { error, code, message: message.into(), excerpt: String::new() });
    if !matches(re!(r"\*([^*\n][^*]*)\*"), &plain).iter().any(|(_, _, inner)| inner.trim().chars().count() > 3) {
        note(true, "no-narration", "No narration between *asterisks*.");
    }
    if plain.matches('*').count() % 2 == 1 {
        note(false, "asterisks", "Odd number of asterisks: a narration isn’t closed.");
    }
    if !is_match(re!("\"[^\"\\n]+\"|“[^”\\n]+”"), text) {
        note(false, "no-dialogue", "No dialogue in \"quotes\".");
    }
    if let Some(&(at, found, _)) = matches(re!(r"\b(?:I|I'm|I’m|my|myself)\b"), &narration).first() {
        issues.push(Issue { error: false, code: "person", message: "First-person narration. The expected style is third person.".into(), excerpt: excerpt(text, at, found.len()) });
    }
    if let Some(&(at, found, _)) = matches(re!(r"(?i)\b(?:you|your|yourself)\b"), &narration).first() {
        issues.push(Issue { error: false, code: "person", message: "Second-person narration (“you”). Use {{user}}.".into(), excerpt: excerpt(text, at, found.len()) });
    }
    issues.extend(lint_ages(text));
    issues
}

/// Contrôles de la bio dont le moteur se sert : ce qui casse un script, et ce qui empêche un envoi.
pub fn validate_bio(html: &str) -> Vec<Issue> {
    let mut out = Vec::new();
    let mut add = |error: bool, code: &'static str, message: String| out.push(Issue { error, code, message, excerpt: String::new() });
    if html.contains('`') {
        add(true, "backtick", "A backtick (`) would break the console script. Remove it.".into());
    }
    if html.contains("${") {
        add(true, "template", "The sequence “${” would break the console script. Remove it.".into());
    }
    if is_match(re!(r#"(?i)src="[^"]*/perso/"#), html) {
        add(true, "private-image", "An image from the perso folder is used.".into());
    }
    out
}
pub fn count_images(html: &str) -> usize {
    count(re!(r"(?i)<img\b"), html)
}
