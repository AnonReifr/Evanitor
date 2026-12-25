//! Les appels que le site fait lui-même : dossiers, images, avatar, réglages, visibilité, personas, lorebooks.
//! Le CONTENU d'une fiche n'est pas ici : Janitor exige sa vérification humaine, il part donc de sa vraie page (pages.rs).
use serde_json::{Value, json};

use super::client::{Request, put_signed, request};
use crate::error::{AppError, Res, app, fail};
use crate::picture;
use crate::rules::endpoints::{clean_tag, janitor_image};
use crate::settings;
use crate::util::{Js, encode, first_text, is_janitor_url, merge, now_iso, now_ms, opt_number, parse_date, sleep, stem};

/// Adresse de l'API, telle qu'écrite dans le code du site.
pub const API: &str = "https://janitorai.com/hampter";

pub async fn call(label: &str, method: &'static str, path: &str, data: Option<Value>, first: bool) -> Res<Value> {
    let answer = request(Request { label: label.into(), method, url: format!("{API}{path}"), body: data.map(|d| d.to_string()), first }).await?;
    answer.json.ok_or_else(|| app(format!("“{label}”: Janitor’s answer isn’t readable.")))
}
pub async fn read(label: &str, path: &str) -> Res<Value> {
    call(label, "GET", path, None, false).await
}
pub fn rows(json: &Value) -> Vec<Value> {
    let list = if json.is_array() { json } else { &json["data"] };
    list.items().iter().filter(|i| i.is_object()).cloned().collect()
}

// ───────────── Tags officiels ─────────────
pub fn known_tags() -> Vec<Value> {
    settings::flag("officialTags")["list"].items().to_vec()
}
/// Relus au plus une fois par semaine : la liste ne change presque jamais.
pub async fn official_tags() -> Res<Vec<Value>> {
    let known = known_tags();
    if !known.is_empty() && parse_date(settings::flag("officialTags")["at"].str()).is_some_and(|at| now_ms() - at < 7 * 86_400_000) {
        return Ok(known);
    }
    let list: Vec<Value> = rows(&read("Janitor’s tags", "/tags").await?).iter().filter_map(|t| {
        let (id, name) = (t["id"].num().filter(|n| *n > 0.0)?, clean_tag(&t["name"].text()));
        (!name.is_empty()).then(|| json!({ "id": id as i64, "name": name }))
    }).collect();
    if list.is_empty() {
        return fail("Janitor’s tag list came back empty.");
    }
    settings::set_flag("officialTags", json!({ "at": now_iso(), "list": list }))?;
    Ok(list)
}

// ───────────── Media Library ─────────────
/// Dossiers directs d'un dossier ; vide = la racine.
pub async fn media_folders(parent: &str) -> Res<Vec<Value>> {
    let path = if parent.is_empty() { "/media/folders".to_owned() } else { format!("/media/folders?folder_id={}", encode(parent)) };
    let json = read(if parent.is_empty() { "Media Library folders" } else { "Media Library subfolders" }, &path).await?;
    Ok(rows(&json).iter().filter(|f| f["id"].truthy()).map(|f| {
        let up = f["parent_id"].opt_text().or_else(|| (!parent.is_empty()).then(|| parent.to_owned()));
        json!({ "id": f["id"].text(), "name": f["name"].opt_text().unwrap_or_else(|| "Untitled".into()), "parentId": up })
    }).collect())
}
/// Images d'un dossier. À la racine, le site n'envoie pas de folder_id.
pub async fn media_files(folder: &str, name: &str) -> Res<Vec<Value>> {
    let mut files: Vec<Value> = Vec::new();
    for page in 1..=60 {
        let more = if page > 1 { format!(", page {page}") } else { String::new() };
        let place = if folder.is_empty() { String::new() } else { format!("folder_id={}&", encode(folder)) };
        let json = read(&format!("Images in “{name}”{more}"), &format!("/media/files?{place}page={page}")).await?;
        let before = files.len();
        for f in rows(&json) {
            let (id, url) = (f["id"].text(), f["url"].text());
            if !id.is_empty() && is_janitor_url(&url) && !files.iter().any(|x| x["id"] == id.as_str()) {
                files.push(json!({ "id": id, "url": url, "name": f["name"].text(), "createdAt": f["created_at"].text() }));
            }
        }
        if files.len() == before || json["total"].num().is_some_and(|t| files.len() as f64 >= t) {
            break;
        }
    }
    Ok(files)
}
pub async fn create_folder(name: &str, parent: Option<&str>) -> Res<String> {
    call("Create a folder", "POST", "/media/folders", Some(json!({ "name": name, "parent_id": parent })), false).await?["id"].opt_text().ok_or_else(|| app("Janitor didn’t return the new folder."))
}
/// target : « file » ou « folder ».
pub async fn rename_media(target: &str, id: &str, name: &str) -> Res<()> {
    call("Rename", "PATCH", &format!("/media/{target}s/{}", encode(id)), Some(json!({ "name": name })), false).await.map(drop)
}
pub async fn move_file(id: &str, folder: &str) -> Res<()> {
    let to = (!folder.is_empty()).then_some(folder);
    call("Move an image", "PATCH", &format!("/media/files/{}", encode(id)), Some(json!({ "folder_id": to })), false).await.map(drop)
}
/// Rend le nombre d'éléments que Janitor a gardés.
pub async fn delete_media(target: &str, ids: &[String]) -> Res<usize> {
    let (path, data) = if target == "file" { ("/media/files", json!({ "file_ids": ids })) } else { ("/media/folders", json!({ "folders_ids": ids })) };
    Ok(call("Delete from the Media Library", "DELETE", path, Some(data), false).await?["not_deleted"].items().len())
}

pub struct Upload {
    pub name: String,
    pub mime: &'static str,
    pub bytes: Vec<u8>,
}
/// Le site convertit tout en WebP avant l'envoi, sauf les GIF.
async fn to_webp(file: Upload) -> Res<Upload> {
    if file.mime == "image/gif" && file.bytes.len() > 2 * 1024 * 1024 {
        return fail(format!("{}: Janitor refuses GIFs over 2 MB.", file.name));
    }
    if matches!(file.mime, "image/gif" | "image/webp") {
        return Ok(file);
    }
    let bytes = picture::to_webp(&file.name, file.bytes).await?;
    Ok(Upload { name: format!("{}.webp", stem(&file.name)), mime: "image/webp", bytes })
}
/// Trois étapes, comme le site : réserver la place, déposer le fichier, prévenir. Puis attendre la modération.
pub async fn upload_file(source: Upload, folder: &str) -> Res<Value> {
    let Upload { name, mime, bytes } = to_webp(source).await?;
    let label = format!("Uploading {name}");
    let made = call(&label, "POST", "/media/files", Some(json!({ "content_type": mime, "folder_id": (!folder.is_empty()).then_some(folder), "name": name })), false).await?;
    let (id, address) = (made["id"].text(), made["url"].text());
    if id.is_empty() || address.is_empty() {
        return fail(format!("{name}: Janitor didn’t give an upload address."));
    }
    put_signed(&address, bytes, mime, &label).await?;
    call(&label, "POST", &format!("/media/files/{}/upload-complete", encode(&id)), None, false).await?;
    for _ in 0..60 {
        let status = read(&format!("Janitor checks {name}"), &format!("/media/files/{}/moderation-status", encode(&id))).await?;
        if status["status"] == "approved" {
            let url = status["url"].text();
            if !is_janitor_url(&url) {
                return fail(format!("{name}: uploaded, but Janitor gave no image address. Read the Media Library again."));
            }
            return Ok(json!({ "id": id, "name": name, "url": url, "createdAt": now_iso() }));
        }
        if status["status"] == "rejected" {
            let why = status["details"]["reason"].opt_text().map_or_else(String::new, |r| format!(" ({r})"));
            return fail(format!("{name}: Janitor’s moderation refused it{why}."));
        }
        sleep(if status["rateLimited"].truthy() { 5000 } else { 2500 }).await;
    }
    fail(format!("{name}: uploaded, but Janitor is still checking it. Read the Media Library again in a few minutes."))
}
/// Dépose une image hors de la Media Library (« bot », « background-image ») ; rend le nom que Janitor lui donne.
pub async fn upload_image(source: Upload, kind: &str, label: &str) -> Res<String> {
    let file = to_webp(source).await?;
    let extension = if file.mime == "image/gif" { "gif" } else { "webp" };
    let made = call(label, "POST", "/upload/uploadFile", Some(json!({ "extension": extension, "type": kind })), false).await?;
    let (Some(_), Some(address)) = (janitor_image(&made["filename"], true), made["url"].opt_text()) else {
        return fail("Janitor didn’t give an upload address for the image.");
    };
    put_signed(&address, file.bytes, file.mime, label).await?;
    Ok(made["filename"].text())
}
/// L'image d'un bot : le nom de fichier attendu par la fiche et son adresse.
pub async fn upload_avatar(source: Upload) -> Res<(String, String)> {
    let name = upload_image(source, "bot", "Uploading the avatar").await?;
    let url = janitor_image(&json!(name), true).unwrap_or_default();
    Ok((name, url))
}

// ───────────── Bot : visibilité et réglages, acceptés sans vérification ─────────────
pub async fn set_public(id: &str, on: bool) -> Res<()> {
    call(if on { "Set the bot to Public" } else { "Set the bot to Private" }, "POST", &format!("/characters/{id}/publish"), Some(json!({ "desired_new_public_state": on })), false).await.map(drop)
}
pub async fn set_bot_settings(id: &str, settings: Value) -> Res<()> {
    call("Proxy and definition settings", "PATCH", &format!("/characters/{id}"), Some(settings), false).await.map(drop)
}
/// Déjà parti : ce n'est pas une erreur.
fn ignore_missing(result: Res<Value>) -> Res<()> {
    match result {
        Err(e) if e.code == "HTTP" && e.message.contains(" 404.") => Ok(()),
        other => other.map(drop),
    }
}
/// Suppression définitive, comme le bouton Delete du site.
pub async fn delete_character(id: &str) -> Res<()> {
    ignore_missing(call("Delete the character", "DELETE", &format!("/characters/{id}"), None, false).await)
}

// ───────────── Personas ─────────────
fn persona(p: &Value) -> Value {
    json!({ "id": p["id"].text(), "name": p["name"].text(), "appearance": p["appearance"].text(), "pronouns": p["pronouns"].text(), "avatar": p["avatar"].text(), "avatarUrl": janitor_image(&p["avatar"], false) })
}
pub async fn list_personas() -> Res<Vec<Value>> {
    Ok(rows(&read("My personas", "/personas/mine").await?).iter().map(persona).filter(|p| p["id"].truthy()).collect())
}
fn avatar_of(input: &Value) -> Value {
    json!(input["avatar"].opt_text())
}
pub async fn create_persona(input: &Value) -> Res<Value> {
    let made = call("Create a persona", "POST", "/personas", Some(json!({ "appearance": input["appearance"], "avatar": avatar_of(input), "groupId": null, "name": input["name"], "pronouns": null })), false).await?;
    if made["id"].text().is_empty() {
        return fail("Janitor didn’t return the new persona.");
    }
    Ok(persona(&merge(input.clone(), made)))
}
/// Le site renvoie la persona entière : on part de ce que Janitor a, pour ne rien effacer.
pub async fn update_persona(id: &str, input: &Value) -> Res<()> {
    let current = rows(&read("My personas", "/personas/mine").await?).into_iter().find(|p| p["id"].text() == id).ok_or_else(|| app("This persona is no longer on Janitor."))?;
    let next = merge(current, json!({ "name": input["name"], "appearance": input["appearance"], "avatar": avatar_of(input) }));
    call("Save the persona", "PATCH", &format!("/personas/{}", encode(id)), Some(next), false).await.map(drop)
}
pub async fn delete_persona(id: &str) -> Res<()> {
    ignore_missing(call("Delete the persona", "DELETE", &format!("/personas/{}", encode(id)), None, false).await)
}

// ───────────── Lorebooks (« scripts » chez Janitor) ─────────────
fn script_path(id: &str) -> String {
    format!("/script/{}", encode(id))
}
pub async fn read_script(id: &str) -> Res<Value> {
    read("Reading the lorebook", &script_path(id)).await
}
/// Rend le lorebook créé : son identifiant et l'empreinte de son brouillon.
pub async fn create_script(data: Value) -> Res<Value> {
    let made = call("Create the lorebook", "POST", "/script", Some(merge(data, json!({ "type": "lorebook" }))), false).await?;
    if made["id"].truthy() { Ok(made) } else { fail("Janitor didn’t return the new lorebook.") }
}
pub async fn save_script_info(id: &str, data: Value) -> Res<()> {
    call("Lorebook name and settings", "PATCH", &script_path(id), Some(data), false).await.map(drop)
}
/// Publie le contenu et rend sa nouvelle empreinte. Rien si Janitor a changé entre-temps : il refuse alors l'envoi.
pub async fn publish_script(id: &str, script: &str, base_hash: &str) -> Res<Option<String>> {
    let mut data = json!({ "draft": script, "script": script });
    if !base_hash.is_empty() {
        data["base_draft_hash"] = json!(base_hash);
    }
    match call("Publish the lorebook", "PATCH", &format!("{}?include_status=1", script_path(id)), Some(data), false).await {
        Err(e) if e.message.contains(" 409.") => Ok(None),
        other => Ok(Some(other?["draft_hash"].text())),
    }
}
/// Les lorebooks et scripts d'un personnage, dans l'ordre de sa fiche.
pub async fn script_order(character: &str) -> Res<Vec<Value>> {
    let sheet = read("Lorebooks of the character", &format!("/characters/{}", encode(character))).await?;
    Ok(sheet["scripts"].items().iter().filter(|s| s["id"].truthy()).map(|s| json!({ "id": s["id"].text(), "name": first_text(s, &["title", "name"]) })).collect())
}
pub async fn set_script_order(character: &str, scripts: &Value) -> Res<()> {
    call("Order of the lorebooks", "PATCH", &format!("/script/character/{}/order", encode(character)), Some(json!({ "script_ids": scripts })), false).await.map(drop)
}
pub async fn clone_permission(id: &str) -> Res<Value> {
    read("Cloning of the lorebook", &format!("{}/clone-permission", script_path(id))).await
}
pub async fn set_clone_permission(id: &str, data: Value) -> Res<()> {
    call("Cloning of the lorebook", "PATCH", &format!("{}/clone-permission", script_path(id)), Some(data), false).await.map(drop)
}
pub async fn link_script(script: &str, character: &str, on: bool) -> Res<()> {
    call(if on { "Link a lorebook" } else { "Unlink a lorebook" }, if on { "POST" } else { "DELETE" }, &format!("{}/character/{}", script_path(script), encode(character)), None, false).await.map(drop)
}
pub async fn set_script_characters(id: &str, characters: &Value) -> Res<()> {
    call("Characters of the lorebook", "PUT", &format!("{}/characters", script_path(id)), Some(json!({ "characterIds": characters })), false).await.map(drop)
}
pub async fn delete_script(id: &str) -> Res<()> {
    ignore_missing(call("Delete the lorebook", "DELETE", &script_path(id), None, false).await)
}
/// Le nom exact des champs de cette liste n'a jamais été observé : on accepte les formes voisines.
pub async fn script_versions(id: &str) -> Res<Vec<Value>> {
    let json = read("Lorebook versions", &format!("{}/versions", script_path(id))).await?;
    let list = if json["versions"].is_array() { rows(&json["versions"]) } else { rows(&json) };
    Ok(list.iter().filter_map(|v| {
        let number = first_text(v, &["version_number", "versionNumber", "version", "number"]);
        // Le site marque les versions publiées : on lit le champ oui/non qui en parle, s'il existe.
        let published = v.object().iter().filter(|(k, _)| k.to_lowercase().contains("publish")).find_map(|(_, v)| v.as_bool());
        let at = first_text(v, &["created_at", "createdAt"]);
        (!number.is_empty()).then(|| json!({ "number": number, "at": (!at.is_empty()).then_some(at), "note": v["description"].text(), "published": published }))
    }).collect())
}
pub fn local_time(ms: i64, format: &str) -> String {
    jiff::Timestamp::from_millisecond(ms).map(|t| jiff::tz::TimeZone::system().to_datetime(t).strftime(format).to_string()).unwrap_or_default()
}
/// Un texte, ou un objet écrit en JSON.
pub fn as_json(value: &Value) -> String {
    if value.is_object() || value.is_array() { value.to_string() } else { value.text() }
}
pub async fn script_version(id: &str, number: &str) -> Res<String> {
    let v = read("Reading a version", &format!("{}/versions/{}", script_path(id), encode(number))).await?;
    [&v["content"], &v["script"], &v["version"]["content"]].into_iter().map(as_json).find(|t| !t.is_empty()).ok_or_else(|| AppError::new("Janitor returned an empty version.", "APP"))
}

/// Total d'une liste, tel que Janitor l'annonce.
pub fn total(json: &Value) -> Value {
    opt_number(json["total"].num())
}
