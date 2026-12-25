//! Réglages visibles, et état interne de l'app (clés préfixées par « _ »).
use serde_json::{Value, json};

use crate::args;
use crate::core::data_dir;
use crate::db;
use crate::error::Res;
use crate::rules::SHARED;
use crate::util::Js;

fn defaults() -> Value {
    const CDN: &str = "https://ella.janitorai.com/media-approved/";
    json!({
        "storageDir": data_dir().to_string_lossy(),
        "comfyUrl": "http://127.0.0.1:8188",
        "comfyWorkflow": "",
        "comfyLan": false,
        "comfyNegative": SHARED["defaultNegative"],
        "slotPrompts": {},
        "discordLinks": [
            { "id": "own", "label": "Join my server", "url": "https://discord.gg/JDp8df99fv", "image": format!("{CDN}OKq740-1SXLovjlsPtRRq.webp"), "mine": true },
            { "id": "p1", "label": "Partner server", "url": "https://discord.gg/PNuhJqPanR", "image": format!("{CDN}zxifAaEb2JGvioonD0wjH.webp"), "mine": false },
            { "id": "p2", "label": "Janitors Unite", "url": "https://discord.gg/DNBK2Jg53U", "image": "https://janitorsunite.b-cdn.net/media-approved/4C7No48O9eeJz6hYzWTIc.webp", "mine": false }
        ],
        "timezone": "Europe/Paris",
        "autoSync": true,
        "discordActivity": true,
        "manualUsername": "",
        "presetTags": SHARED["presetTags"],
        "tracks": [],
        "pages": {
            "home": "https://janitorai.com",
            "login": "https://janitorai.com/login",
            "myCharacters": "https://janitorai.com/my_characters",
            "create": "https://janitorai.com/create_character",
            "edit": "https://janitorai.com/edit_character/{param}",
            "media": "https://janitorai.com/media-library",
            "bot": "https://janitorai.com/characters/{param}",
            "search": "https://janitorai.com/search?mode=all&sort=popular&custom_tags={param}&page=1",
            // Janitor appelle ses lorebooks des « scripts ».
            "lorebooks": "https://janitorai.com/scripts",
            "script": "https://janitorai.com/scripts/{param}",
            "chats": "https://janitorai.com/my_chats",
            "following": "https://janitorai.com/following"
        }
    })
}

pub fn get() -> Value {
    let mut out = defaults();
    for row in db::all("SELECT key, value FROM settings WHERE key NOT LIKE '\\_%' ESCAPE '\\'", &[]).unwrap_or_default() {
        let Ok(value) = serde_json::from_str::<Value>(row["value"].str()) else { continue };
        if row["key"] == "pages" {
            if let (Some(pages), Value::Object(own)) = (out["pages"].as_object_mut(), value) {
                pages.extend(own);
            }
        } else if row["key"] == "storageDir" && !std::path::Path::new(value.str()).is_absolute() {
            // Vide après la reprise de l'ancienne version : le dossier de l'app, jamais celui d'où elle est lancée.
        } else {
            out[row["key"].str()] = value;
        }
    }
    out
}
pub fn text(key: &str) -> String {
    get()[key].text()
}
pub fn page(name: &str) -> String {
    get()["pages"][name].text()
}
pub fn set(patch: &Value) -> Res<Value> {
    let known = defaults();
    db::transaction(|| {
        for (key, value) in patch.as_object().into_iter().flatten().filter(|(k, _)| known.get(k.as_str()).is_some()) {
            put(key, value)?;
        }
        Ok(())
    })?;
    #[cfg(desktop)]
    crate::discord::wake();
    Ok(get())
}
fn put(key: &str, value: &Value) -> Res<()> {
    db::run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", args![key, value.to_string()])?;
    Ok(())
}
pub fn set_flag(key: &str, value: Value) -> Res<()> {
    put(&format!("_{key}"), &value)
}
/// Null si rien n'est gardé sous ce nom.
pub fn flag(key: &str) -> Value {
    db::one("SELECT value FROM settings WHERE key = ?", args![format!("_{key}")]).ok().flatten()
        .and_then(|r| serde_json::from_str(r["value"].str()).ok()).unwrap_or(Value::Null)
}
