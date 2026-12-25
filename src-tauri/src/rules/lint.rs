//! Contrôle d'âge commun à toute la fiche : la seule règle d'écriture. Le style, lui, est libre.
use std::sync::LazyLock;

use fancy_regex::Regex;
use serde_json::Value;

use super::SHARED;
use crate::re;
use crate::util::{Js, count, is_match};

struct Patterns {
    ages: Vec<Regex>,
    minor: Regex,
}
static PATTERNS: LazyLock<Patterns> = LazyLock::new(|| {
    let one = |v: &Value| Regex::new(v.str()).expect("lint pattern");
    let l = &SHARED["lint"];
    Patterns { ages: l["ages"].items().iter().map(one).collect(), minor: one(&l["minor"]) }
});

/// Âges inférieurs à 18 ans : bloquant partout, y compris dans un flash-back. Rend une phrase par passage trouvé.
pub fn lint_ages(text: &str) -> Vec<String> {
    let p = &*PATTERNS;
    let mut issues = Vec::new();
    let mut seen = Vec::new();
    for re in &p.ages {
        for c in re.captures_iter(text).filter_map(Result::ok) {
            let at = c.get(0).map_or(0, |m| m.start());
            let raw = c.get(1).map_or("", |g| g.as_str()).to_lowercase();
            let age = raw.parse::<usize>().unwrap_or_else(|_| SHARED["lint"]["units"].items().iter().position(|u| u.str() == raw).map_or(99, |i| i + 1));
            if age >= 18 || seen.contains(&at) {
                continue;
            }
            seen.push(at);
            issues.push(format!("Age under 18 ({}). Every character must be 18 or older.", c[0].trim()));
        }
    }
    issues.extend(p.minor.find_iter(text).filter_map(Result::ok).map(|m| format!("“{}” suggests a minor. Remove it.", m.as_str())));
    issues
}

/// Une image du dossier perso dans la bio : elle ne part jamais.
pub fn uses_perso(html: &str) -> bool {
    is_match(re!(r#"(?i)src="[^"]*/perso/"#), html)
}
pub fn count_images(html: &str) -> usize {
    count(re!(r"(?i)<img\b"), html)
}
