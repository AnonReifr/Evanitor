//! Le contenu d'un lorebook, gardé exactement comme Janitor l'écrit. L'interface le lit (src/rules/lorebook.ts).
use serde_json::{Value, json};

use crate::util::Js;

/// Entrées d'un script de Janitor : une liste, ou un objet dont chaque valeur est une entrée. Rien n'y est changé,
/// sauf un identifiant manquant ou en double.
pub fn read_entries(text: &str, mut make_id: impl FnMut() -> String) -> Option<Vec<Value>> {
    if text.trim().is_empty() {
        return Some(vec![]);
    }
    let mut entries: Vec<Value> = match serde_json::from_str(text).ok()? {
        Value::Array(list) => list,
        Value::Object(map) => map.into_iter().map(|(_, v)| v).collect(),
        _ => return None,
    };
    if entries.iter().any(|e| !e.is_object()) {
        return None;
    }
    let mut seen = std::collections::HashSet::new();
    for e in &mut entries {
        let id = e["id"].text();
        if id.is_empty() || !seen.insert(id) {
            let id = make_id();
            seen.insert(id.clone());
            e["id"] = json!(id);
        }
    }
    Some(entries)
}
/// Écrit comme le site : deux espaces par niveau.
pub fn write_entries(entries: &Value) -> String {
    serde_json::to_string_pretty(entries).unwrap_or_else(|_| "[]".into())
}
/// Ce qui empêche l'envoi : le champ, et ce qu'il faut y faire.
pub fn lorebook_problem(doc: &Value) -> Option<(String, &'static str)> {
    doc["title"].str().trim().is_empty().then(|| ("lb-title".into(), "Give the lorebook a name."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_what_janitor_wrote() {
        let text = serde_json::to_string_pretty(&json!([
            { "zeta": 1.5, "id": "a", "key": ["/a, b/i"], "content": "é \"x\" \n y", "extensions": { "b": [], "a": {} }, "insertion_order": 100, "unknown": null }
        ])).unwrap();
        let entries = read_entries(&text, || "new".into()).unwrap();
        assert_eq!(write_entries(&json!(entries)), text);
    }
    #[test]
    fn gives_each_entry_its_own_id() {
        let entries = read_entries(r#"{"1":{"id":"a"},"2":{"id":"a"},"3":{}}"#, { let mut n = 0; move || { n += 1; format!("n{n}") } }).unwrap();
        assert_eq!(entries.iter().map(|e| e["id"].text()).collect::<Vec<_>>(), ["a", "n1", "n2"]);
        for bad in ["nope", "12", r#"["a"]"#, r#"{"name":"x"}"#] {
            assert!(read_entries(bad, String::new).is_none(), "{bad}");
        }
        assert_eq!(read_entries(" ", String::new), Some(vec![]));
    }
}
