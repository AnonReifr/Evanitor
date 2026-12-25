//! Mes lorebooks. Les entrées sont un brouillon d'ici jusqu'à Publish ; les réglages et les personnages changent tout de suite, comme sur le site.
use parking_lot::Mutex;
use serde_json::{Value, json};

use crate::core::changed;
use crate::error::{AppError, Res, app, fail};
use crate::exports::{ask_files, save_download};
use crate::janitor::ops::sync_lorebooks;
use crate::janitor::protocol::{self, as_json};
use crate::rules::lorebook::{lorebook_problem, read_entries, write_entries};
use crate::{store, team};
use crate::util::{Js, merge, new_id, number, to_list};

const SETTINGS: [&str; 5] = ["title", "description", "depth", "theme", "imageUrl"];

pub fn blank() -> Value {
    json!({
        "id": new_id(), "janitorId": null, "title": "", "description": "", "depth": 3, "theme": "purple", "imageUrl": "", "isPublic": false, "isCodePublic": false, "isCommentAllowed": false, "characters": [],
        // La même entrée vide que celle du site.
        "entries": [{ "category": "general", "content": "", "enabled": true, "id": new_id(), "key": [], "keysRaw": "", "minMessages": 0, "priority": 5, "probability": 100 }],
        "settings": {}, "base": "", "draftHash": "", "dirty": false
    })
}
fn entries_of(text: &str) -> Res<Vec<Value>> {
    read_entries(text, new_id).ok_or_else(|| app("This isn’t a lorebook the app can read."))
}
/// Le lorebook tel qu'il est sur Janitor, à l'instant.
async fn read_online(janitor_id: &str, id: &str) -> Res<Value> {
    let raw = protocol::read_script(janitor_id).await?;
    if raw["type"].truthy() && raw["type"] != "lorebook" {
        return fail("This one is a code script, not a lorebook. Its Script page opens from “⋯”.");
    }
    // Les réglages que l'app ne connaît pas repartent tels quels.
    let settings = serde_json::from_str::<Value>(&as_json(&raw["settings"])).ok().filter(Value::is_object).unwrap_or_else(|| json!({}));
    let characters = match raw["characters"].as_array() {
        Some(list) => list.iter().map(|c| c["id"].text()).filter(|t| !t.is_empty()).map(Value::from).collect(),
        None => store::list_lorebooks()?.iter().find(|l| l["janitorId"] == janitor_id).map_or(json!([]), |l| l["characters"].clone()),
    };
    let base = as_json(&raw["script"]);
    // Un brouillon commencé sur le site passe avant la version publiée, comme là-bas.
    let draft = Some(as_json(&raw["draft"])).filter(|t| !t.is_empty());
    let dirty = draft.as_ref().is_some_and(|d| *d != base);
    Ok(merge(blank(), json!({
        "id": id, "janitorId": janitor_id, "title": raw["title"].text(), "description": raw["description"].text(), "depth": number(settings["depth"].num().unwrap_or(3.0)),
        "theme": raw["theme"].opt_text().unwrap_or_else(|| "purple".into()), "imageUrl": raw["image_url"].text(), "isPublic": raw["is_public"].is_true(), "isCodePublic": raw["is_code_public"].is_true(),
        "isCommentAllowed": raw["is_comment_allowed"].is_true(), "characters": characters, "entries": entries_of(draft.as_deref().unwrap_or(&base))?, "settings": settings, "base": base,
        "draftHash": raw["draft_hash"].text(), "dirty": dirty
    })))
}
fn draft(id: &str) -> Res<Value> {
    store::lorebook_draft(id)?.ok_or_else(|| app("This lorebook no longer exists."))
}
/// Change des champs du brouillon, relu à l'instant : ce qui a été tapé pendant un envoi reste.
fn patch_draft(id: &str, patch: Value) -> Res<Value> {
    let next = merge(draft(id)?, patch);
    store::save_lorebook_draft(&next)?;
    changed(&["lorebooks"]);
    Ok(next)
}
/// Ma copie d'ici tout de suite ; Janitor seulement si je n'en ai pas.
pub async fn open(id: &str) -> Res<Value> {
    let mine = store::lorebook_draft(id)?;
    let (online, own) = match &mine {
        Some(d) if !d["janitorId"].truthy() || d["base"].truthy() => return Ok(d.clone()),
        Some(d) => (d["janitorId"].text(), d["id"].text()),
        None => (id.to_owned(), id.to_owned()),
    };
    let mut doc = read_online(&online, &own).await?;
    // Brouillon d'une ancienne version de l'app : ses entrées restent.
    if let Some(old) = mine.filter(|d| d["dirty"].is_true()) {
        doc = merge(doc, json!({ "entries": old["entries"], "draftHash": old["draftHash"], "dirty": true }));
    }
    store::save_lorebook_draft(&doc)?;
    Ok(doc)
}
/// Le contenu a changé là-bas depuis ma dernière lecture.
fn moved(mine: &Value, online: &Value) -> bool {
    mine["base"] != online["base"] || mine["draftHash"] != online["draftHash"]
}
pub async fn fresh(id: &str) -> Res<Value> {
    let known = draft(id)?;
    let Some(online) = known["janitorId"].opt_text() else { return Ok(json!({ "changed": false, "doc": null })) };
    let next = read_online(&online, known["id"].str()).await?;
    let mine = draft(id)?;
    if mine["dirty"].is_true() {
        return Ok(json!({ "changed": moved(&mine, &next), "doc": null }));
    }
    let differs = mine != next;
    if differs {
        store::save_lorebook_draft(&next)?;
        changed(&["lorebooks"]);
    }
    Ok(json!({ "changed": differs, "doc": next }))
}
/// Le brouillon que la version de Janitor vient de remplacer : « Undo » le rend entier, avec ce dont il était parti.
static REPLACED: Mutex<Option<Value>> = Mutex::new(None);
pub async fn reload(id: &str, back: bool) -> Res<Value> {
    if back {
        let Some(old) = REPLACED.lock().take_if(|d| d["id"] == id) else { return fail("This draft can’t be put back anymore.") };
        store::save_lorebook_draft(&old)?;
        changed(&["lorebooks"]);
        return Ok(old);
    }
    let known = draft(id)?;
    let Some(online) = known["janitorId"].opt_text() else { return fail("This lorebook isn’t on Janitor yet.") };
    let next = read_online(&online, known["id"].str()).await?;
    *REPLACED.lock() = Some(draft(id)?);
    store::save_lorebook_draft(&next)?;
    changed(&["lorebooks"]);
    Ok(next)
}
pub fn create() -> Res<Value> {
    let mut doc = blank();
    for row in store::list_lorebooks()?.iter().filter(|l| !l["janitorId"].truthy()) {
        if let Some(empty) = store::lorebook_draft(row["id"].str())?.filter(|d| !d["title"].truthy() && !d["dirty"].is_true()) {
            doc = empty;
            break;
        }
    }
    store::save_lorebook_draft(&doc)?;
    changed(&["lorebooks"]);
    Ok(doc)
}
pub fn save(id: &str, entries: &Value, dirty: bool) -> Res<()> {
    if !entries.is_array() {
        return fail("These entries can’t be saved.");
    }
    patch_draft(id, json!({ "entries": entries, "dirty": dirty })).map(drop)
}
/// Nom, description, profondeur, couleur, image : tout de suite sur Janitor, comme sur le site.
pub async fn settings(id: &str, patch: &Value) -> Res<Value> {
    team::may_set(id)?;
    let mut wanted = patch.object();
    wanted.retain(|k, _| SETTINGS.contains(&k.as_str()));
    let wanted = Value::Object(wanted);
    let doc = merge(draft(id)?, wanted.clone());
    if let Some(online) = doc["janitorId"].opt_text() {
        if lorebook_problem(&doc).is_some() {
            return fail("A lorebook on Janitor needs a name.");
        }
        let sent = protocol::save_script_info(&online, info(&doc)).await;
        log(&doc, "Lorebook settings", &wanted.object().keys().cloned().collect::<Vec<_>>().join(", "), "", &sent)?;
        sent?;
    }
    let settings = merge(doc["settings"].clone(), json!({ "depth": doc["depth"] }));
    let done = patch_draft(id, merge(wanted, json!({ "settings": settings })))?;
    refresh_list(&done);
    Ok(done)
}
/// Réglages tels que le site les envoie. Les autres clés de « settings » repartent telles quelles.
fn info(doc: &Value) -> Value {
    let settings = if doc["settings"].is_object() { doc["settings"].clone() } else { json!({}) };
    json!({
        "description": doc["description"], "image_url": doc["imageUrl"].opt_text(), "settings": merge(settings, json!({ "depth": doc["depth"] })).to_string(), "theme": doc["theme"], "title": doc["title"].str().trim(),
        "is_public": doc["isPublic"], "is_code_public": doc["isCodePublic"], "is_comment_allowed": doc["isCommentAllowed"]
    })
}
fn log<T>(doc: &Value, action: &str, field: &str, after: &str, result: &Res<T>) -> Res<()> {
    let (ok, detail) = match result {
        Ok(_) => (true, "Accepted by Janitor".to_owned()),
        Err(e) => (false, e.message.clone()),
    };
    store::add_log(json!({ "botId": null, "botTitle": doc["title"], "action": action, "field": field, "before": null, "after": after, "ok": ok, "detail": detail }))?;
    changed(&["log"]);
    Ok(())
}
fn refresh_list(doc: &Value) {
    if doc["janitorId"].truthy() {
        tauri::async_runtime::spawn(sync_lorebooks());
    }
}
pub async fn characters(id: &str, uuids: &Value) -> Res<()> {
    team::may_set(id)?;
    let doc = draft(id)?;
    let list = json!(to_list(uuids));
    if let Some(online) = doc["janitorId"].opt_text() {
        let sent = protocol::set_script_characters(&online, &list).await;
        log(&doc, "Characters of a lorebook", "Characters", &format!("{} linked", list.items().len()), &sent)?;
        sent?;
    }
    refresh_list(&patch_draft(id, json!({ "characters": list }))?);
    Ok(())
}
pub async fn set_order(character: &str, scripts: &Value) -> Res<()> {
    protocol::set_script_order(character, &json!(to_list(scripts))).await
}
/// Le champ de la réponse n'est pas documenté : l'app reprend le seul oui/non que Janitor renvoie, ou s'abstient.
async fn clone_field(id: &str) -> Res<Option<(String, String, bool)>> {
    let Some(online) = online_id(id)? else { return Ok(None) };
    let answer = protocol::clone_permission(&online).await?;
    let flags: Vec<(String, bool)> = answer.object().iter().filter_map(|(k, v)| Some((k.clone(), v.as_bool()?))).collect();
    let clone: Vec<&(String, bool)> = flags.iter().filter(|(k, _)| k.to_lowercase().contains("clon")).collect();
    let found = match (clone.as_slice(), flags.as_slice()) {
        ([one], _) => Some((*one).clone()),
        ([], [one]) => Some(one.clone()),
        _ => None,
    };
    Ok(found.map(|(field, on)| (online, field, on)))
}
pub async fn cloning(id: &str) -> Res<Value> {
    Ok(clone_field(id).await?.map_or(Value::Null, |(_, _, on)| json!(on)))
}
pub async fn set_cloning(id: &str, on: bool) -> Res<()> {
    let Some((online, field, _)) = clone_field(id).await? else { return fail("Janitor doesn’t say how to change this from here. Change it on its Script page.") };
    let sent = protocol::set_clone_permission(&online, json!({ field: on })).await;
    log(&draft(id)?, "Allow cloning", "Cloning", if on { "on" } else { "off" }, &sent)?;
    sent
}
pub async fn publish(id: &str) -> Res<Value> {
    team::may_publish(id)?;
    let doc = draft(id)?;
    if let Some((_, message)) = lorebook_problem(&doc) {
        return Err(AppError::new(message, "LINT"));
    }
    let script = write_entries(&doc["entries"]);
    let online = doc["janitorId"].opt_text();
    let action = if online.is_some() { "Publish a lorebook" } else { "Create a lorebook" };
    let result = send(&doc, online, &script).await;
    log(&doc, action, "Entries", &script, &result)?;
    let done = result?;
    refresh_list(&done);
    Ok(done)
}
const CONFLICT: &str = "This lorebook changed on Janitor since you opened it. Nothing was sent.";
async fn send(doc: &Value, online: Option<String>, script: &str) -> Res<Value> {
    let id = doc["id"].str();
    let hash = if let Some(online) = online {
        // Relu juste avant : un changement fait ailleurs n'est jamais écrasé.
        if moved(doc, &read_online(&online, id).await?) {
            return Err(AppError::new(CONFLICT, "CONFLICT"));
        }
        protocol::publish_script(&online, script, doc["draftHash"].str()).await?.ok_or_else(|| AppError::new(CONFLICT, "CONFLICT"))?
    } else {
        let made = protocol::create_script(merge(info(doc), json!({ "script": script }))).await?;
        // Gardé tout de suite : si la suite échoue, un nouvel essai ne crée pas un second lorebook.
        patch_draft(id, json!({ "janitorId": made["id"], "base": script, "draftHash": made["draft_hash"].text() }))?;
        if !doc["characters"].items().is_empty() {
            protocol::set_script_characters(made["id"].str(), &doc["characters"]).await?;
        }
        made["draft_hash"].text()
    };
    // Ce que j'ai tapé pendant l'envoi reste un brouillon.
    let dirty = draft(id)?["entries"] != doc["entries"];
    patch_draft(id, json!({ "base": script, "draftHash": hash, "dirty": dirty }))
}
fn online_id(id: &str) -> Res<Option<String>> {
    let own = store::lorebook_draft(id)?.and_then(|d| d["janitorId"].opt_text());
    Ok(match own {
        Some(found) => Some(found),
        None => store::list_lorebooks()?.iter().find(|l| l["id"] == id).and_then(|l| l["janitorId"].opt_text()),
    })
}
pub async fn remove(id: &str) -> Res<()> {
    if let Some(online) = online_id(id)? {
        let name = store::list_lorebooks()?.iter().find(|l| l["id"] == id || l["janitorId"] == online.as_str()).map(|l| l["name"].text()).unwrap_or_default();
        protocol::delete_script(&online).await?;
        store::add_log(json!({ "botId": null, "botTitle": name, "action": "Delete a lorebook", "field": "Lorebook", "before": name, "after": "", "ok": true, "detail": "Accepted by Janitor" }))?;
        store::remove_lorebook_mirror(&online)?;
    }
    if let Some(mine) = store::lorebook_draft(id)? {
        team::stop(mine["id"].str()).await?;
    }
    store::remove_lorebook_draft(id)?;
    changed(&["lorebooks", "log"]);
    Ok(())
}
pub async fn versions(id: &str) -> Res<Vec<Value>> {
    match online_id(id)? {
        Some(online) => protocol::script_versions(&online).await,
        None => Ok(vec![]),
    }
}
/// Les entrées d'une ancienne version. Rien n'est enregistré ici : l'interface les met dans le brouillon.
pub async fn version(id: &str, number: &str) -> Res<Vec<Value>> {
    let Some(online) = online_id(id)? else { return fail("This lorebook has no version on Janitor yet.") };
    entries_of(&protocol::script_version(&online, number).await?)
}
/// Un fichier à importer, tel quel : l'interface le lit et le montre avant d'ajouter quoi que ce soit.
pub async fn pick(kind: &str) -> Res<Value> {
    let (title, extensions): (_, &[&str]) = if kind == "text" { ("Upload text", &["txt", "md"]) } else { ("Import JSON", &["json"]) };
    let Some(path) = ask_files(title, "Lorebook", extensions, false).await.into_iter().next() else { return Ok(Value::Null) };
    if std::fs::metadata(&path)?.len() > 10 * 1024 * 1024 {
        return fail("This file is over 10 MB.");
    }
    let bytes = std::fs::read(&path)?;
    Ok(json!({ "name": path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(), "text": String::from_utf8_lossy(&bytes).trim_start_matches('\u{feff}') }))
}
pub fn export(id: &str) -> Res<String> {
    let doc = draft(id)?;
    save_download(&format!("{}.json", doc["title"].opt_text().unwrap_or_else(|| "lorebook".into())), write_entries(&doc["entries"]))
}
/// La ligne où un texte cesse d'être une liste d'entrées ; rien s'il est bon.
pub fn check(text: &str) -> Value {
    let fault = |line: usize, column: usize, message: String| json!({ "line": line, "column": column, "message": message });
    match serde_json::from_str::<Value>(text) {
        Err(e) => {
            let message = e.to_string();
            let short = message.split(" at line ").next().unwrap_or_default();
            // Un guillemet oublié ne se voit qu'au saut de ligne : la faute est sur la ligne d'avant.
            let line = if e.column() == 0 { e.line().saturating_sub(1).max(1) } else { e.line() };
            let short = if short.starts_with("control character") { "a quote is missing" } else { short };
            fault(line, e.column(), short[..1].to_uppercase() + &short[1..])
        }
        Ok(Value::Array(list)) if list.iter().all(Value::is_object) => Value::Null,
        Ok(_) => fault(1, 1, "Expected a list of entries: [ { … } ]".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::check;

    #[test]
    fn says_which_line_is_wrong() {
        let line = |text: &str| check(text)["line"].as_u64();
        assert_eq!(line("[{ \"a\": 1 }]"), None);
        assert_eq!(line("[{\n \"a\": \"x,\n \"b\": 1\n}]"), Some(2));
        assert_eq!(line("[{\n \"a\": 1\n \"b\": 1\n}]"), Some(3));
        assert_eq!(line("[1]"), Some(1));
        assert_eq!(line(""), Some(1));
    }
}
