//! Ce qu'un partage contient. Un bot : ses textes et ses images publiques ; un lorebook (lore.rs) ; des prompts (prompts.rs).
//! Rien d'autre ne sort d'ici : ni image perso, ni clé, ni session, ni statistiques, ni identifiant de mon compte Janitor.
//! Les anciens scripts non plus : la fiche ne les montre pas, un ami pourrait y mettre ce que je ne verrais pas.
//! Tout ce qui arrive d'un ami est vérifié ici avant de toucher à mes données.
use serde_json::{Map, Value, json};

use super::{lore, prompts};
use crate::error::Res;
use crate::re;
use crate::rules::SHARED;
use crate::store;
use crate::util::{Js, is_janitor_url, is_match, is_uuid, merge};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Kind { Bot, Lorebook, Prompts }
impl Kind {
    pub const ALL: [&str; 3] = ["bot", "lorebook", "prompts"];
    pub fn of(name: &str) -> Option<Self> {
        match name { "bot" => Some(Self::Bot), "lorebook" => Some(Self::Lorebook), "prompts" => Some(Self::Prompts), _ => None }
    }
    pub fn name(self) -> &'static str {
        match self { Self::Bot => "bot", Self::Lorebook => "lorebook", Self::Prompts => "prompts" }
    }
    pub fn said(self) -> &'static str {
        match self { Self::Bot => "this character", Self::Lorebook => "this lorebook", Self::Prompts => "these prompts" }
    }
    /// Les listes de l'interface à relire quand il change.
    pub fn lists(self) -> &'static [&'static str] {
        match self { Self::Bot => &["cards"], Self::Lorebook => &["lorebooks"], Self::Prompts => &["prompts"] }
    }
}
pub fn title(kind: Kind, id: &str) -> Res<String> {
    let title = match kind {
        Kind::Bot => store::get_bot(id)?["title"].text(),
        Kind::Lorebook => lore::read(id)?["title"].text(),
        Kind::Prompts => "Shared prompts".into(),
    };
    Ok(if title.trim().is_empty() { "Untitled".into() } else { title })
}
/// Les seuls champs bien formés de ce que l'autre envoie.
pub fn clean(kind: Kind, doc: &Value) -> Value {
    match kind { Kind::Bot => clean_bot(doc), Kind::Lorebook => lore::clean(doc), Kind::Prompts => prompts::clean(doc) }
}
/// Ce qu'un ami a le droit de changer.
pub fn from_friend(kind: Kind, now: &Value, sent: &Value) -> Value {
    if kind == Kind::Lorebook { lore::from_friend(now, sent) } else { clean(kind, sent) }
}
pub fn read(kind: Kind, id: &str) -> Res<Value> {
    match kind { Kind::Bot => read_bot(id), Kind::Lorebook => lore::read(id), Kind::Prompts => prompts::read(id) }
}
/// Écrit ce qui diffère.
pub fn write(kind: Kind, id: &str, doc: &Value) -> Res<()> {
    match kind { Kind::Bot => write_bot(id, doc), Kind::Lorebook => lore::write(id, doc), Kind::Prompts => if read(kind, id)? == *doc { Ok(()) } else { prompts::write(id, doc) } }
}
/// Après une fusion : ce qui doit rester d'accord avec soi-même.
pub fn tidy(kind: Kind, next: Value, now: &Value, mine: &Value) -> Value {
    if kind == Kind::Lorebook { lore::tidy(next, now, mine) } else { next }
}
/// Ma copie de ce qu'un ami partage. Rend son identifiant.
pub fn make(kind: Kind, doc: &Value) -> Res<String> {
    match kind {
        Kind::Bot => {
            let id = store::create_bot(doc["title"].str(), "local", json!({ "chatName": doc["chatName"].str(), "personalityRaw": "" }))?["id"].text();
            write_bot(&id, &merge(read_bot(&id)?, doc.clone()))?;
            Ok(id)
        }
        Kind::Lorebook => lore::make(doc),
        Kind::Prompts => prompts::make(doc),
    }
}

const FIELDS: [&str; 16] = [
    "title", "chatName", "sections", "personalityRaw", "scenario", "exampleDialogs", "tags", "customTags", "nsfw", "showDefinition", "allowProxy", "bio", "attitude", "avatarStyle", "music", "messages",
];
const LONG: usize = 200_000;
const MOST_IMAGES: usize = 200;

pub fn short(v: &Value, max: usize) -> bool {
    v.as_str().is_some_and(|t| t.len() <= max)
}
fn is_block(b: &Value) -> bool {
    let known = matches!(b["type"].str(), "top" | "about" | "text" | "quote" | "scenarios" | "gallery" | "info" | "discord" | "divider" | "html");
    known && is_match(re!(r"^[\w-]{1,64}$"), b["id"].str()) && b.as_object().is_some_and(|o| o.iter().all(|(k, v)| match k.as_str() {
        "id" | "type" => true,
        "title" => short(v, 500),
        "body" | "html" => short(v, LONG),
        "columns" => matches!(v.as_i64(), Some(1 | 2)),
        _ => false,
    }))
}
/// Une valeur venue d'ailleurs a-t-elle la forme de ce champ ?
fn fits(key: &str, v: &Value) -> bool {
    let only = |known: &[&str]| v.as_object().is_some_and(|o| o.len() == known.len() && known.iter().all(|k| o.contains_key(*k)));
    match key {
        "title" | "chatName" | "attitude" | "avatarStyle" => short(v, 1000),
        "scenario" | "exampleDialogs" => short(v, LONG),
        "personalityRaw" => v.is_null() || short(v, LONG),
        "music" => v.as_str().is_some_and(|t| is_match(re!(r"^\d{0,24}$"), t)),
        "nsfw" | "showDefinition" | "allowProxy" => v.is_boolean(),
        "tags" | "customTags" => v.as_array().is_some_and(|list| list.len() <= 100 && list.iter().all(|t| short(t, 200))),
        "sections" => {
            let keys: Vec<&str> = SHARED["sectionKeys"].items().iter().map(Js::str).collect();
            only(&keys) && v.object().values().all(|t| short(t, LONG))
        }
        "bio" => {
            only(&["theme", "accent", "blocks", "manualHtml"]) && short(&v["theme"], 60) && (v["accent"].is_null() || is_match(re!("^#[0-9a-fA-F]{6}$"), v["accent"].str()))
                && (v["manualHtml"].is_null() || short(&v["manualHtml"], LONG)) && v["blocks"].as_array().is_some_and(|b| b.len() <= 100 && b.iter().all(is_block) && distinct(b))
        }
        "messages" => v.as_array().is_some_and(|list| !list.is_empty() && list.len() <= 60 && distinct(list) && list.iter().all(|m| {
            m.as_object().is_some_and(|o| o.len() == 4) && is_uuid(m["id"].str()) && short(&m["content"], LONG) && short(&m["cardTitle"], 1000) && m["isCustom"].is_boolean()
        })),
        _ => false,
    }
}
pub fn distinct(list: &[Value]) -> bool {
    let mut seen = std::collections::HashSet::new();
    list.iter().all(|x| seen.insert(x["id"].str()))
}
fn clean_bot(doc: &Value) -> Value {
    Value::Object(FIELDS.iter().filter_map(|k| doc.get(k).filter(|v| fits(k, v)).map(|v| ((*k).to_owned(), v.clone()))).collect())
}

fn read_bot(bot_id: &str) -> Res<Value> {
    let bot = store::get_bot(bot_id)?;
    let messages: Vec<Value> = store::list_messages(bot_id)?.iter().map(|m| json!({ "id": m["id"], "cardTitle": m["cardTitle"], "content": m["content"], "isCustom": m["isCustom"] })).collect();
    let mut out: Map<String, Value> = FIELDS.iter().filter_map(|k| bot.get(k).map(|v| ((*k).to_owned(), v.clone()))).collect();
    out.insert("messages".into(), json!(messages));
    Ok(Value::Object(out))
}
/// Le message qui s'ouvre par défaut le reste.
fn write_bot(bot_id: &str, doc: &Value) -> Res<()> {
    let now = read_bot(bot_id)?;
    let mut patch = changes(&now, doc).object();
    let messages = patch.shift_remove("messages");
    if !patch.is_empty() {
        store::update_bot(bot_id, Value::Object(patch))?;
    }
    if let Some(list) = messages {
        let before = store::list_messages(bot_id)?;
        let chosen = |m: &Value| before.iter().any(|b| b["id"] == m["id"] && b["isSelected"].is_true());
        let list: Vec<Value> = list.items().iter().enumerate().map(|(at, m)| merge(m.clone(), json!({ "botId": bot_id, "position": at, "isSelected": chosen(m) }))).collect();
        store::save_messages(&list)?;
    }
    Ok(())
}
/// Les champs de `b` qui ne sont pas ceux de `a`.
pub fn changes(a: &Value, b: &Value) -> Value {
    Value::Object(b.object().into_iter().filter(|(k, v)| a.get(k) != Some(v)).collect())
}
/// Seulement les champs que `like` porte.
pub fn part(of: &Value, like: &Value) -> Value {
    Value::Object(like.object().keys().filter_map(|k| of.get(k).map(|v| (k.clone(), v.clone()))).collect())
}

// ───────────── Images ─────────────
const IMAGE: [&str; 6] = ["slot", "position", "chosen", "qcStatus", "mediaUrl", "id"];
/// Seul un bot en a ; celles d'un bot ne voyagent que quand les deux apps sont là.
pub fn images(kind: Kind, bot_id: &str) -> Res<Vec<Value>> {
    if kind != Kind::Bot {
        return Ok(Vec::new());
    }
    Ok(store::list_images(bot_id)?.iter().filter(|i| !i["isPrivate"].is_true() && i["slot"] != "perso" && i["qcStatus"] != "rejected").take(MOST_IMAGES)
        .map(|i| Value::Object(IMAGE.iter().map(|k| ((*k).to_owned(), i[k].clone())).collect())).collect())
}
fn image_field(key: &str, v: &Value) -> bool {
    match key {
        "slot" => v != "perso" && SHARED["slots"].items().contains(v),
        "position" => v.as_i64().is_some_and(|n| (0..10_000).contains(&n)),
        "chosen" => v.is_boolean(),
        "qcStatus" => matches!(v.str(), "todo" | "ok" | "rejected"),
        "mediaUrl" => v == "" || (short(v, 1000) && is_janitor_url(v.str())),
        _ => false,
    }
}
pub fn clean_image(image: &Value) -> Option<Value> {
    (is_uuid(image["id"].str()) && IMAGE[..5].iter().all(|k| image_field(k, &image[*k]))).then(|| part(image, &json!({ "id": 0, "slot": 0, "position": 0, "chosen": 0, "qcStatus": 0, "mediaUrl": 0 })))
}
/// Ce qu'un ami change à une image : jamais son adresse sur Janitor, que mon envoi décide.
pub fn clean_image_patch(patch: &Value) -> Value {
    Value::Object(patch.object().into_iter().filter(|(k, v)| k != "mediaUrl" && image_field(k, v)).collect())
}

/// Un nom affichable : ni saut de ligne, ni signe invisible.
pub fn clean_name(name: &str) -> String {
    let kept: String = name.chars().filter(|c| !c.is_control() && !matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}')).take(40).collect();
    let kept = kept.trim();
    if kept.is_empty() { "Guest".into() } else { kept.to_owned() }
}
/// Une petite image portée par le message lui-même : l'app n'ouvre aucune adresse choisie par l'autre.
pub fn clean_avatar(avatar: &Value) -> Value {
    let ok = short(avatar, 60_000) && is_match(re!("^data:image/webp;base64,[A-Za-z0-9+/]+=*$"), avatar.str());
    if ok { avatar.clone() } else { Value::Null }
}
/// Le champ de la fiche où quelqu'un écrit.
pub fn clean_field(field: &Value) -> Value {
    if is_match(re!(r"^[\w-]{1,80}$"), field.str()) { field.clone() } else { Value::Null }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_friend_cannot_send_anything_else() {
        let id = "11111111-1111-4111-8111-111111111111";
        let sent = json!({ "title": "Mika", "janitorId": "x", "folder": "../..", "visibility": "public", "tags": ["OC", 3], "nsfw": "yes", "music": "12345",
            "messages": [{ "id": id, "cardTitle": "", "content": "Hi", "isCustom": false }] });
        assert_eq!(clean_bot(&sent).object().keys().collect::<Vec<_>>(), ["title", "music", "messages"]);
        let twice = json!({ "messages": [sent["messages"][0], sent["messages"][0]] });
        assert_eq!(clean_bot(&twice), json!({}));
        assert_eq!(clean_bot(&json!({ "bio": { "theme": "a", "accent": "red;}", "blocks": [], "manualHtml": null } })), json!({}));
        assert!(clean_bot(&json!({ "bio": SHARED["defaultBio"] })).get("bio").is_some() && clean_bot(&json!({ "sections": SHARED["emptySections"], "script": SHARED["emptyScript"] })).object().len() == 1);
    }
    #[test]
    fn a_friend_cannot_reach_perso_images_or_addresses() {
        let image = json!({ "id": "11111111-1111-4111-8111-111111111111", "slot": "avatar", "position": 0, "chosen": true, "qcStatus": "ok", "mediaUrl": "" });
        assert!(clean_image(&image).is_some());
        assert!(clean_image(&merge(image.clone(), json!({ "slot": "perso" }))).is_none());
        assert!(clean_image(&merge(image.clone(), json!({ "mediaUrl": "https://evil.test/a.webp" }))).is_none());
        assert!(clean_image(&merge(image, json!({ "id": "../../x" }))).is_none());
        assert_eq!(clean_image_patch(&json!({ "slot": "perso", "chosen": true, "mediaUrl": "", "file": "x" })), json!({ "chosen": true }));
        assert_eq!(clean_avatar(&json!("https://evil.test/track.png")), Value::Null);
        assert_eq!(clean_name("  A\u{202e}b\nc "), "Abc");
        assert_eq!(clean_field(&json!("msg-1\" onclick")), Value::Null);
    }
}
