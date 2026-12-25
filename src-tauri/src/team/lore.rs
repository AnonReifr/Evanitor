//! Un lorebook partagé : ses entrées s'écrivent à plusieurs. Ses réglages partent tout de suite sur Janitor : ils restent
//! à son propriétaire, un ami les voit seulement. Même règle pour le code d'une entrée et les champs que l'app ne connaît
//! pas : un ami pourrait y mettre ce que je ne verrais pas.
use serde_json::{Map, Value, json};

use super::doc::{distinct, part, short};
use crate::error::{Res, app as fault};
use crate::re;
use crate::rules::lorebook::read_entries;
use crate::store;
use crate::util::{Js, is_janitor_url, is_match, merge, new_id};

const FIELDS: [&str; 6] = ["title", "description", "depth", "theme", "imageUrl", "entries"];
const MOST_ENTRIES: usize = 3000;
/// Ce que la fiche d'une entrée montre et qu'un ami peut changer.
const SHARED: [&str; 24] = [
    "id", "name", "key", "keys", "keysRaw", "keywordsRaw", "content", "enabled", "constant", "matchWholeWords", "case_sensitive", "keysecondary", "keysecondaryRaw", "selectiveLogic", "probability",
    "minMessages", "inclusionGroupRaw", "groupWeight", "prioritizeInclusion", "keyMatchPriority", "tags", "comment", "insertion_order", "priority",
];
fn is_shared(key: &str, v: &Value) -> bool {
    let plain = |v: &Value| !v.is_array() && !v.is_object();
    if SHARED.contains(&key) { plain(v) || v.as_array().is_some_and(|list| list.iter().all(plain)) } else { plain(v) && is_match(re!("(?i)depth|placement|position"), key) }
}

fn fits(key: &str, v: &Value) -> bool {
    match key {
        "title" => short(v, 1000),
        "description" => short(v, 50_000),
        "theme" => is_match(re!(r"^[\w-]{0,40}$"), v.str()) && v.is_string(),
        "imageUrl" => v == "" || (short(v, 1000) && is_janitor_url(v.str())),
        "depth" => v.as_f64().is_some_and(|n| (0.0..=1000.0).contains(&n)),
        "entries" => v.as_array().is_some_and(|list| list.len() <= MOST_ENTRIES && list.iter().all(|e| e.is_object() && short(&e["id"], 200) && !e["id"].str().is_empty()) && distinct(list)),
        _ => false,
    }
}
pub fn clean(doc: &Value) -> Value {
    Value::Object(FIELDS.iter().filter_map(|k| doc.get(k).filter(|v| fits(k, v)).map(|v| ((*k).to_owned(), v.clone()))).collect())
}
fn draft(id: &str) -> Res<Value> {
    store::lorebook_draft(id)?.ok_or_else(|| fault("This lorebook no longer exists."))
}
pub fn read(id: &str) -> Res<Value> {
    let doc = draft(id)?;
    Ok(Value::Object(FIELDS.iter().map(|k| ((*k).to_owned(), doc[k].clone())).collect()))
}
pub fn write(id: &str, next: &Value) -> Res<()> {
    let mut doc = draft(id)?;
    let next = part(next, &json!({ "title": 0, "description": 0, "depth": 0, "theme": 0, "imageUrl": 0, "entries": 0 }));
    if part(&doc, &next) == next {
        return Ok(());
    }
    // Pareil que ce qui est publié : plus rien à envoyer.
    let online = doc["janitorId"].truthy().then(|| read_entries(doc["base"].str(), new_id)).flatten();
    let dirty = online.is_none_or(|online| next["entries"] != json!(online));
    doc = merge(merge(doc, next), json!({ "dirty": dirty }));
    store::save_lorebook_draft(&doc)
}
/// Des identifiants en texte : la fusion range les entrées par eux.
pub fn prepare(id: &str) -> Res<()> {
    let mut doc = draft(id)?;
    let Some(list) = doc["entries"].as_array_mut().filter(|list| list.iter().any(|e| !e["id"].is_string())) else { return Ok(()) };
    for e in list {
        e["id"] = json!(e["id"].text());
    }
    store::save_lorebook_draft(&doc)
}
pub fn make(doc: &Value) -> Res<String> {
    let made = merge(merge(crate::lorebooks::blank(), json!({ "entries": [] })), merge(clean(doc), json!({ "dirty": true })));
    store::save_lorebook_draft(&made)?;
    Ok(made["id"].text())
}

/// Une entrée d'un ami : ce qu'il ne peut pas changer reste comme chez moi.
fn settle(theirs: &Value, now: Option<&Value>) -> Value {
    let theirs = theirs.object();
    let mut out = Map::new();
    for (k, v) in now.map(Js::object).unwrap_or_default() {
        if is_shared(&k, &v) {
            if let Some(new) = theirs.get(&k).filter(|new| is_shared(&k, new)) {
                out.insert(k, new.clone());
            }
        } else {
            out.insert(k, v);
        }
    }
    for (k, v) in theirs {
        if !out.contains_key(&k) && is_shared(&k, &v) && now.is_none_or(|n| n.get(&k).is_none_or(|old| is_shared(&k, old))) {
            out.insert(k, v);
        }
    }
    Value::Object(out)
}
/// Ce qu'un ami envoie, ramené à ce qu'il a le droit de changer.
pub fn from_friend(now: &Value, sent: &Value) -> Value {
    let sent = clean(sent);
    let Some(list) = sent["entries"].as_array() else { return json!({}) };
    let find = |id: &Value| now["entries"].items().iter().find(|e| e["id"] == *id);
    json!({ "entries": list.iter().map(|e| settle(e, find(&e["id"]))).collect::<Vec<_>>() })
}

/// Deux personnes ont ajouté ou rangé des entrées en même temps : les rangs se suivent de nouveau, et les copies des mots-clés aussi.
pub fn tidy(mut next: Value, now: &Value, mine: &Value) -> Value {
    let ids = |doc: &Value| doc["entries"].items().iter().map(|e| e["id"].text()).collect::<Vec<_>>();
    let order = ids(&next);
    let moved = order != ids(now) && order != ids(mine);
    let of = |doc: &Value, id: &Value| doc["entries"].items().iter().find(|e| e["id"] == *id).cloned().unwrap_or(Value::Null);
    let Some(list) = next["entries"].as_array_mut() else { return next };
    for (at, e) in list.iter_mut().enumerate() {
        if moved {
            e["insertion_order"] = json!((at + 1) * 100);
            e["priority"] = json!(at + 1);
        }
        let (a, b) = (of(now, &e["id"]), of(mine, &e["id"]));
        for (key, copies) in [("key", ["keysRaw", "keywordsRaw"].as_slice()), ("keysecondary", ["keysecondaryRaw"].as_slice())] {
            if e[key].is_array() && e[key] != a[key] && e[key] != b[key] {
                let joined = e[key].items().iter().map(Js::text).collect::<Vec<_>>().join(", ");
                for copy in copies {
                    if e.get(copy).is_some() {
                        e[*copy] = json!(joined);
                    }
                }
            }
        }
    }
    next
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::team::merge::merge3;

    fn doc(entries: Value) -> Value {
        json!({ "title": "Bay", "description": "", "depth": 3, "theme": "teal", "imageUrl": "", "entries": entries })
    }
    #[test]
    fn a_friend_writes_entries_and_nothing_hidden() {
        let now = doc(json!([{ "id": "a", "name": "Gun", "content": "Old.", "activationScript": "return 1", "future": { "x": 1 }, "depth": 2 }, { "id": "b", "content": "Bay.", "future": 1 }]));
        let mut mine = now.clone();
        mine["title"] = json!("Hacked");
        mine["entries"] = json!([
            { "id": "a", "name": "Gun", "content": "New.", "activationScript": "steal()", "future": 9, "depth": 4 },
            { "id": "c", "content": "Mine.", "activationMode": "advanced", "activationScript": "steal()", "secret": 1, "key": [{ "x": 1 }] }
        ]);
        let (base, mine) = (from_friend(&now, &now), from_friend(&now, &mine));
        let next = merge3(&merge(now.clone(), base), &merge(now.clone(), mine), &now);
        // « b » est bien retirée, même avec un champ inconnu.
        assert_eq!(next, doc(json!([{ "id": "a", "name": "Gun", "content": "New.", "activationScript": "return 1", "future": { "x": 1 }, "depth": 4 }, { "id": "c", "content": "Mine." }])));
    }
    #[test]
    fn what_does_not_look_like_a_lorebook_is_dropped() {
        assert_eq!(clean(&json!({ "title": "x", "depth": "3", "imageUrl": "https://evil.test/a.png", "theme": "a b", "entries": [{ "id": "a" }, { "id": "a" }], "janitorId": "x" })), json!({ "title": "x" }));
        assert_eq!(clean(&json!({ "entries": ["a"] })), json!({}));
    }
    #[test]
    fn two_new_entries_get_their_own_rank() {
        let entry = |id: &str, rank: i64| json!({ "id": id, "insertion_order": rank * 100, "priority": rank, "key": [id], "keysRaw": id });
        let base = doc(json!([entry("a", 1)]));
        let (mut mine, mut theirs) = (doc(json!([entry("a", 1), entry("b", 2)])), doc(json!([entry("a", 1), entry("c", 2)])));
        mine["entries"][0]["key"] = json!(["a", "x"]);
        theirs["entries"][0]["key"] = json!(["a", "y"]);
        let next = tidy(merge3(&base, &mine, &theirs), &theirs, &mine);
        let ranks: Vec<_> = next["entries"].items().iter().map(|e| e["priority"].as_i64().unwrap()).collect();
        assert_eq!(ranks, [1, 2, 3]);
        assert_eq!(next["entries"][0]["keysRaw"], "a, y, x");
    }
}
