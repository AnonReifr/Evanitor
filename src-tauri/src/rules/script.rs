//! Script d'un bot, écrit à partir de ses règles. Le code autour des règles vient de l'interface.
use serde_json::{Value, json};

use super::SHARED;
use crate::util::{Js, number};

fn n(value: &Value, fallback: i64) -> i64 {
    value.as_f64().map_or(fallback, |v| v.trunc() as i64)
}
fn keywords(rule: &Value) -> Vec<String> {
    rule["keywords"].items().iter().map(|k| k.str().trim().to_lowercase()).filter(|k| !k.is_empty()).collect()
}
/// Entrée compacte : [mots-clés, min, max, heure début, heure fin, chance, cible, texte].
fn encode(rule: &Value) -> Value {
    let kind = rule["kind"].str();
    let use_count = matches!(kind, "phase" | "combo" | "random");
    let use_hours = matches!(kind, "time" | "combo");
    let min = if kind == "once" { n(&rule["from"], 1) } else if use_count { n(&rule["from"], 0) } else { 0 };
    let max = if kind == "once" { min } else if use_count { n(&rule["to"], -1) } else { -1 };
    json!([
        if matches!(kind, "lore" | "mood" | "combo") { keywords(rule) } else { vec![] },
        min,
        max,
        if use_hours { n(&rule["hourFrom"], -1) } else { -1 },
        if use_hours { n(&rule["hourTo"], -1) } else { -1 },
        if kind == "random" { number(rule["chance"].as_f64().unwrap_or(0.0).clamp(0.0, 100.0)) } else { json!(100) },
        i32::from(rule["target"] == "personality"),
        rule["text"].str().trim()
    ])
}

pub fn rule_problem(rule: &Value) -> Option<&'static str> {
    let kind = rule["kind"].str();
    let keys = !keywords(rule).is_empty();
    let set = |key: &str| !rule[key].is_null();
    if rule["text"].str().trim().is_empty() {
        return Some("The injected text is empty.");
    }
    if matches!(kind, "lore" | "mood") && !keys {
        return Some("Add at least one keyword.");
    }
    if kind == "once" && !set("from") {
        return Some("Give the message number.");
    }
    if kind == "time" && !(set("hourFrom") && set("hourTo")) {
        return Some("Give a time range.");
    }
    if matches!(kind, "phase" | "combo") && set("from") && set("to") && rule["to"].as_f64() < rule["from"].as_f64() {
        return Some("The end message is before the start message.");
    }
    if kind == "combo" && [keys, set("hourFrom") && set("hourTo"), set("from") || set("to")].iter().filter(|c| **c).count() < 2 {
        return Some("Combine at least two conditions.");
    }
    None
}

pub fn generate_script(doc: &Value) -> String {
    let rules: Vec<&Value> = doc["rules"].items().iter().filter(|r| r["enabled"].is_true() && rule_problem(r).is_none()).collect();
    if rules.is_empty() {
        return String::new();
    }
    let encoded: Vec<String> = rules.iter().map(|r| format!("  {}", encode(r).to_string().replace('\u{2028}', "\\u2028").replace('\u{2029}', "\\u2029"))).collect();
    let hours = rules.iter().any(|r| matches!(r["kind"].str(), "time" | "combo") && !r["hourFrom"].is_null() && !r["hourTo"].is_null());
    let shell = if !hours { "plain" } else if doc["timezone"] == "paris" { "paris" } else { "fixed" };
    let code = SHARED["script"][shell].str().replace("{{offset}}", &n(&doc["offsetHours"], 0).to_string());
    let (before, after) = code.split_once("{{rules}}").expect("script shell");
    format!("{before}{}{after}", encoded.join(",\n"))
}
