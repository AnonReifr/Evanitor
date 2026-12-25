//! Les prompts qu'on se passe entre amis, avec leurs réglages. Un groupe est une liste ; il se partage comme un bot.
//! Rien n'y va tout seul : seulement ce que j'envoie d'un clic. Ni image, ni dossier de mon ordinateur.
use serde_json::{Map, Value, json};

use super::doc::{clean_name, distinct, short};
use crate::core::{changed, notify};
use crate::db::{all, one, run};
use crate::error::{Res, app as fault};
use crate::janitor::auth;
use crate::args;
use crate::re;
use crate::util::{Js, is_match, is_uuid, merge, new_id, now_iso};

const MOST: usize = 500;

/// Le nom d'un fichier, sans les dossiers où je le range.
fn file(v: &Value) -> Option<Value> {
    let name = v.str().rsplit(['/', '\\']).next().unwrap_or_default();
    (!name.is_empty() && name.len() <= 300).then(|| json!(name))
}
/// Un prompt refait champ par champ : rien d'autre ne passe, dans un sens comme dans l'autre.
fn prompt(p: &Value) -> Option<Value> {
    let mut out = Map::new();
    if !is_uuid(p["id"].str()) || !short(&p["prompt"], 50_000) || !short(&p["at"], 40) {
        return None;
    }
    out.insert("id".into(), p["id"].clone());
    out.insert("by".into(), json!(clean_name(p["by"].str())));
    // Le nom ne suffit pas : deux personnes sans compte portent le même.
    out.insert("from".into(), if is_match(re!("^(owner|[0-9a-f]{16})$"), p["from"].str()) { p["from"].clone() } else { json!("") });
    out.insert("at".into(), p["at"].clone());
    out.insert("prompt".into(), p["prompt"].clone());
    let mut keep = |key: &str, value: Option<Value>| if let Some(value) = value { out.insert(key.into(), value); };
    for key in ["negative", "tags"] {
        keep(key, Some(&p[key]).filter(|v| short(v, 50_000)).cloned());
    }
    keep("flow", Some(&p["flow"]).filter(|v| is_match(re!(r"^[\w.-]{1,80}$"), v.str())).cloned());
    keep("model", file(&p["model"]));
    for key in ["format", "sampler", "scheduler"] {
        keep(key, Some(&p[key]).filter(|v| short(v, 200)).cloned());
    }
    for key in ["width", "height", "seed", "steps", "cfg", "denoise"] {
        keep(key, Some(&p[key]).filter(|v| v.as_f64().is_some_and(|n| (0.0..1e19).contains(&n))).cloned());
    }
    let loras = p["loras"].items().iter().take(40).filter_map(|l| Some(json!({ "name": file(&l["name"])?, "strength": l["strength"].as_f64().filter(|n| n.abs() <= 100.0)?, "on": l["on"] != false }))).collect::<Vec<_>>();
    keep("loras", p["loras"].is_array().then(|| json!(loras)));
    let more: Map<String, Value> = p["more"].object().into_iter().filter(|(k, v)| k.len() <= 60 && short(v, 200)).take(20).collect();
    keep("more", (!more.is_empty()).then(|| Value::Object(more)));
    // Les noms à la place des numéros d'un site ; jamais l'adresse d'une image, que l'autre app irait ouvrir.
    let files = p["files"].items().iter().take(60).filter_map(|f| Some(json!({ "name": file(&f["name"])?, "title": short(&f["title"], 300).then(|| f["title"].clone())?, "family": if short(&f["family"], 60) { f["family"].clone() } else { json!("") }, "thumb": null }))).collect::<Vec<_>>();
    keep("files", (!files.is_empty()).then(|| json!(files)));
    Some(Value::Object(out))
}
pub fn clean(doc: &Value) -> Value {
    let Some(list) = doc["prompts"].as_array() else { return json!({}) };
    let list: Vec<Value> = list.iter().take(MOST).filter_map(prompt).collect();
    if distinct(&list) { json!({ "prompts": list }) } else { json!({}) }
}
pub fn read(id: &str) -> Res<Value> {
    let row = one("SELECT data FROM prompt_boards WHERE id = ?", args![id])?.ok_or_else(|| fault("These prompts no longer exist."))?;
    Ok(json!({ "prompts": serde_json::from_str::<Value>(row["data"].str())? }))
}
pub fn write(id: &str, doc: &Value) -> Res<()> {
    run("UPDATE prompt_boards SET data = ? WHERE id = ?", args![doc["prompts"].to_string(), id])?;
    super::touched(id);
    Ok(())
}
pub fn make(doc: &Value) -> Res<String> {
    let id = new_id();
    let list = clean(doc)["prompts"].items().to_vec();
    run("INSERT INTO prompt_boards (id, data, created_at) VALUES (?,?,?)", args![id, json!(list).to_string(), now_iso()])?;
    Ok(id)
}

/// Dit ce qu'un ami vient de partager.
pub fn announce(before: &Value, now: &Value, me: &str) {
    let new: Vec<&Value> = now["prompts"].items().iter().filter(|p| p["from"] != me && !before["prompts"].items().iter().any(|b| b["id"] == p["id"])).collect();
    match new.as_slice() {
        [] => {}
        [one] => notify("info", format!("{} shared a prompt.", one["by"].str())),
        more => notify("info", format!("{} new shared prompts.", more.len())),
    }
}

// ───────────── Commandes ─────────────
/// own : je l'ai partagé moi-même.
pub fn list() -> Res<Vec<Value>> {
    let marks = super::marks();
    all("SELECT id, data FROM prompt_boards ORDER BY created_at", &[])?.iter().map(|row| {
        let me = marks.get(row["id"].str()).map_or(super::OWNER, String::as_str);
        let list: Vec<Value> = serde_json::from_str::<Vec<Value>>(row["data"].str())?.into_iter().map(|p| { let own = p["from"] == me; merge(p, json!({ "own": own })) }).collect();
        Ok(json!({ "id": row["id"], "prompts": list }))
    }).collect()
}
/// Mon groupe : le mien s'il existe, sinon un neuf.
pub fn mine() -> Res<String> {
    let own = one("SELECT id FROM prompt_boards WHERE id NOT IN (SELECT id FROM teams WHERE role = 'friend') ORDER BY created_at", &[])?;
    let id = match own {
        Some(row) => row["id"].text(),
        None => make(&json!({ "prompts": [] }))?,
    };
    changed(&["prompts"]);
    Ok(id)
}
/// Le plus récent en haut.
pub fn add(board: &str, wanted: &Value) -> Res<()> {
    let from = super::marks().remove(board).unwrap_or_else(|| super::OWNER.to_owned());
    let by = clean_name(auth::state()["username"].str());
    let made = prompt(&merge(wanted.clone(), json!({ "id": new_id(), "by": by, "from": from, "at": now_iso() }))).ok_or_else(|| fault("This prompt can’t be shared."))?;
    let mut list = vec![made];
    list.extend(read(board)?["prompts"].items().iter().take(MOST - 1).cloned());
    write(board, &json!({ "prompts": list }))?;
    changed(&["prompts"]);
    Ok(())
}
pub fn remove(board: &str, id: &str) -> Res<()> {
    let left: Vec<Value> = read(board)?["prompts"].items().iter().filter(|p| p["id"] != id).cloned().collect();
    write(board, &json!({ "prompts": left }))?;
    changed(&["prompts"]);
    Ok(())
}
/// Quitte le groupe d'un ami : ma copie s'en va.
pub async fn leave(board: &str) -> Res<()> {
    super::stop(board).await?;
    run("DELETE FROM prompt_boards WHERE id = ?", args![board])?;
    changed(&["prompts"]);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_prompt_carries_its_settings_and_nothing_of_my_computer() {
        let id = "11111111-1111-4111-8111-111111111111";
        let sent = json!({ "id": id, "by": "Rob\nin", "from": "me@home", "at": "2026-12-25", "prompt": "1girl", "negative": "x", "model": "C:\\me\\models\\anima.safetensors", "image": "jcs://studio/perso/a.png", "price": 3, "steps": 14, "cfg": "1",
            "loras": [{ "name": "me/turbo.safetensors", "strength": 0.5, "on": true, "path": "/home" }, { "name": "x" }], "more": { "mode": "PRO", "deep": {} }, "files": [{ "name": "12", "title": "Anima", "thumb": "https://evil.test/i.png" }] });
        assert_eq!(clean(&json!({ "prompts": [sent, { "id": "no" }] })), json!({ "prompts": [{
            "id": id, "by": "Robin", "from": "", "at": "2026-12-25", "prompt": "1girl", "negative": "x", "model": "anima.safetensors", "steps": 14,
            "loras": [{ "name": "turbo.safetensors", "strength": 0.5, "on": true }], "more": { "mode": "PRO" }, "files": [{ "name": "12", "title": "Anima", "family": "", "thumb": null }]
        }] }));
        assert_eq!(clean(&json!({ "prompts": "x" })), json!({}));
    }
}
