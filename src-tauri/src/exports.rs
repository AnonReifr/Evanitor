//! Fichiers posés dans Téléchargements : jamais de fenêtre, jamais de fichier écrasé.
use std::io::Write;
use std::path::{Path, PathBuf};

use base64::Engine;
use serde_json::{Value, json};
use tauri_plugin_dialog::DialogExt;
use unicode_normalization::UnicodeNormalization;
use zip::write::SimpleFileOptions;

use crate::core::{app, downloads_dir};
use crate::error::{Res, app as fault, fail};
use crate::janitor::client::download_image;
use crate::janitor::ops::read_remote;
use crate::picture;
use crate::re;
use crate::rules::bio::{self, Context, build_bio};
use crate::rules::endpoints::janitor_image;
use crate::rules::script::generate_script;
use crate::rules::sheet::paste_sheet;
use crate::settings;
use crate::store;
use crate::util::{Js, extension, heavy, is_janitor_url, is_uuid, now_iso, replace_all, stem, to_list};

/// Fenêtre de choix du système. Vide si j'annule.
pub async fn ask_files(title: &str, kind: &str, extensions: &[&str], many: bool) -> Vec<PathBuf> {
    #[cfg(feature = "e2e")]
    if let Some(picked) = crate::testport::picked() {
        return picked;
    }
    let (send, receive) = tokio::sync::oneshot::channel();
    let dialog = app().dialog().file().set_title(title).add_filter(kind, extensions);
    #[cfg(desktop)]
    let dialog = match crate::core::main_window() {
        Some(main) => dialog.set_parent(&main),
        None => dialog,
    };
    let paths = move |list: Vec<tauri_plugin_dialog::FilePath>| {
        let _ = send.send(list);
    };
    if many {
        dialog.pick_files(move |found| paths(found.unwrap_or_default()));
    } else {
        dialog.pick_file(move |found| paths(found.into_iter().collect()));
    }
    let picked = receive.await.unwrap_or_default();
    #[cfg(target_os = "android")]
    return crate::phone::picked_files(&picked).await;
    #[cfg(not(target_os = "android"))]
    picked.into_iter().filter_map(|p| p.into_path().ok()).collect()
}
#[cfg(desktop)]
pub async fn ask_folder(title: &str) -> Option<PathBuf> {
    #[cfg(feature = "e2e")]
    if let Some(picked) = crate::testport::picked() {
        return picked.into_iter().next();
    }
    let (send, receive) = tokio::sync::oneshot::channel();
    app().dialog().file().set_title(title).pick_folder(move |found| {
        let _ = send.send(found.and_then(|p| p.into_path().ok()));
    });
    receive.await.ok().flatten()
}

/// Chemin libre dans Téléchargements.
pub fn download_path(name: &str) -> Res<PathBuf> {
    let dir = downloads_dir();
    std::fs::create_dir_all(&dir)?;
    let plain: String = name.nfc().collect();
    let kept = replace_all(re!(r"[^\p{L}\p{N} ._()&'-]+"), &plain, |_| String::new());
    let clean: String = kept.trim_start_matches('.').trim().chars().rev().take(120).collect::<Vec<_>>().into_iter().rev().collect();
    let clean = if clean.is_empty() { "file".to_owned() } else { clean };
    let base = stem(&clean);
    let ext = &clean[base.len()..];
    let names = std::iter::once(clean.clone()).chain((2..).map(|i| format!("{base} ({i}){ext}")));
    Ok(names.map(|n| dir.join(n)).find(|p| !p.exists()).expect("free name"))
}
/// Le fichier est prêt : dit où le trouver. Sur téléphone, il passe dans les Téléchargements du système.
pub fn delivered(path: &Path) -> Res<String> {
    #[cfg(target_os = "android")]
    return crate::phone::to_downloads(path);
    #[cfg(not(target_os = "android"))]
    Ok(path.to_string_lossy().into_owned())
}
pub fn save_download(name: &str, bytes: impl AsRef<[u8]>) -> Res<String> {
    save(name, bytes)
}
fn save(name: &str, bytes: impl AsRef<[u8]>) -> Res<String> {
    let path = download_path(name)?;
    std::fs::write(&path, bytes)?;
    delivered(&path)
}

pub fn final_bio(bot_id: &str) -> Res<String> {
    let bot = store::get_bot(bot_id)?;
    let (messages, images, settings) = (store::list_messages(bot_id)?, store::list_images(bot_id)?, settings::get());
    let html = build_bio(&bot["bio"], &bot, &Context { messages: &messages, images: &images, links: &settings["discordLinks"] });
    Ok(bio::final_bio(&html, &images))
}
fn public_images(bot_id: &str) -> Res<Vec<Value>> {
    Ok(store::list_images(bot_id)?.into_iter().filter(|i| !i["isPrivate"].is_true() && i["slot"] != "perso").collect())
}
fn pick(from: &Value, keys: &[&str]) -> Value {
    Value::Object(keys.iter().map(|k| ((*k).to_owned(), from[*k].clone())).collect())
}
/// JSON du bot, sans rien du dossier perso ni des données internes.
fn bot_json(bot: &Value) -> Res<String> {
    let id = bot["id"].str();
    let mut out = json!({ "format": "janitor-creator-studio/bot", "version": 1 }).object();
    for (key, value) in bot.object() {
        if !matches!(key.as_str(), "id" | "folder" | "remote" | "source" | "checklist") {
            out.insert(key, value);
        }
    }
    out.insert("messages".into(), store::list_messages(id)?.iter().map(|m| pick(m, &["cardTitle", "content", "isCustom", "isSelected"])).collect());
    out.insert("bioHtml".into(), json!(final_bio(id)?));
    out.insert("images".into(), public_images(id)?.iter().map(|i| pick(i, &["slot", "position", "file", "mediaUrl"])).collect());
    Ok(serde_json::to_string_pretty(&out)?)
}
fn text_sheet(bot: &Value) -> Res<String> {
    let id = bot["id"].str();
    Ok(paste_sheet(bot, &store::list_messages(id)?, &final_bio(id)?))
}
pub fn sheet(bot_id: &str) -> Res<String> {
    let bot = store::get_bot(bot_id)?;
    save(&format!("{}-sheet.txt", bot["folder"].str()), text_sheet(&bot)?)
}
pub fn json(bot_id: &str) -> Res<String> {
    let bot = store::get_bot(bot_id)?;
    save(&format!("{}.json", bot["folder"].str()), bot_json(&bot)?)
}
pub fn zip(bot_id: &str) -> Res<String> {
    let bot = store::get_bot(bot_id)?;
    let folder = bot["folder"].str();
    let path = download_path(&format!("{folder}.zip"))?;
    let mut out = zip::ZipWriter::new(std::fs::File::create(&path)?);
    let packed = SimpleFileOptions::default();
    let script = generate_script(&bot["script"]);
    let texts = [("fiche.txt", text_sheet(&bot)?), ("bot.json", bot_json(&bot)?), ("bio.html", final_bio(bot_id)?), ("script.js", script.clone())];
    for (name, text) in texts.iter().filter(|(name, _)| *name != "script.js" || !script.is_empty()) {
        out.start_file(*name, packed)?;
        out.write_all(text.as_bytes())?;
    }
    for image in public_images(bot_id)? {
        out.start_file(format!("images/{}", image["file"].str()), packed.compression_method(zip::CompressionMethod::Stored))?;
        std::io::copy(&mut std::fs::File::open(store::image_path(folder, &image))?, &mut out)?;
    }
    out.finish()?;
    delivered(&path)
}
/// Copie une image locale dans Téléchargements. Rien ne quitte l'ordinateur : une image perso y a droit.
pub fn local_image(id: &str) -> Res<String> {
    let image = store::get_image(id)?;
    let path = download_path(image["file"].str())?;
    std::fs::copy(store::image_path(store::get_bot(image["botId"].str())?["folder"].str(), &image), &path)?;
    delivered(&path)
}
fn url_path(url: &str) -> &str {
    url.split(['?', '#']).next().unwrap_or(url)
}
pub async fn media(url: &str, name: &str) -> Res<String> {
    if !is_janitor_url(url) {
        return fail("Image outside janitorai.com.");
    }
    let bytes = download_image(url, "Downloading an image").await?;
    let ext = match extension(url_path(url)) {
        e if e.is_empty() => "webp".into(),
        e => e,
    };
    let name = if extension(name) == ext { name.to_owned() } else { format!("{}.{ext}", if name.is_empty() { "image" } else { name }) };
    heavy(move || save(&name, bytes)).await
}
/// Carte PNG d'un bot public. La définition n'y est que si son créateur la montre : Janitor ne la donne pas sinon.
pub async fn card(janitor_id: &str) -> Res<Value> {
    if !is_uuid(janitor_id) {
        return fail("This bot has no Janitor page.");
    }
    let remote = read_remote(janitor_id).await?;
    let (v, raw) = (&remote.values, &remote.raw);
    let Some(url) = janitor_image(&raw["avatar"], true) else { return fail("This bot has no image to export.") };
    let open = v["showDefinition"].is_true() && !v["personality"].str().trim().is_empty();
    let shown_text = |key: &str| if open { v[key].text() } else { String::new() };
    let title = v["title"].text();
    let png = picture::to_png(if title.is_empty() { "Card" } else { &title }, download_image(&url, "Card image").await?).await?;
    let greetings = to_list(&v["greetings"]);
    let data = json!({
        "name": v["chatName"].opt_text().unwrap_or_else(|| title.clone()), "description": shown_text("personality"), "personality": "", "scenario": shown_text("scenario"),
        "first_mes": greetings.first().cloned().unwrap_or_default(), "alternate_greetings": greetings.iter().skip(1).collect::<Vec<_>>(), "mes_example": shown_text("exampleDialogs"), "creator_notes": v["bio"].text(),
        "system_prompt": "", "post_history_instructions": "", "tags": ([to_list(&v["tags"]), to_list(&v["customTags"])].concat()), "creator": raw["creator_name"].text(), "character_version": "",
        "extensions": { "janitor": { "url": format!("https://janitorai.com/characters/{janitor_id}") } }
    });
    let card = base64::engine::general_purpose::STANDARD.encode(json!({ "spec": "chara_card_v2", "spec_version": "2.0", "data": data }).to_string());
    let bytes = picture::add_png_text(&png, "chara", &card).ok_or_else(|| fault("This image can’t become a card."))?;
    let name = [title, v["chatName"].text(), "card".into()].into_iter().find(|t| !t.is_empty()).unwrap_or_default();
    Ok(json!({ "path": save(&format!("{name}.png"), bytes)?, "definition": open }))
}
pub fn backup_name() -> String {
    format!("janitor-studio-{}.zip", &now_iso()[..10])
}
