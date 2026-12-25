//! Mes conversations, avec les mêmes appels que la page de chat de Janitor : elles comptent sur le site
//! et utilisent les réglages de mon compte. Le prompt que Janitor prépare pour un proxy peut contenir
//! la définition cachée d'un bot : il va droit au proxy, sans être affiché, noté ni gardé.
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde_json::{Value, json};
use tauri::Url;

use super::client::{Stop, Stream, open_stream};
use super::protocol::{Upload, call, local_time, rows, upload_image};
use crate::core::emit;
use crate::error::{AppError, Res, app, fail};
use crate::net;
use crate::rules::chat::{
    CURRENT_MODEL, Generate, JANITOR_MODEL, ReplyReader, active_model, generate_body, persona_of, proxies, public_message, raw_message, summed_until, uses_proxy, with_model,
};
use crate::rules::endpoints::janitor_image;
use crate::re;
use crate::util::{Js, encode, first_text, is_janitor_url, is_match, js_len, js_slice, merge, now_iso, opt_number, parse_date, sleep, to_list};

const GENERATE: &str = "https://janitorai.com/generateAlpha";

/// Une action demandée par un clic : elle passe devant les lectures d'arrière-plan.
async fn act(label: &str, method: &'static str, path: &str, data: Option<Value>) -> Res<Value> {
    call(label, method, path, data, true).await
}
fn chat_error(message: impl Into<String>) -> AppError {
    AppError::new(message, "CHAT")
}

// ───────────── Mon compte ─────────────
type Kept = Mutex<Option<(Instant, Value)>>;
/// Profil et réglages de chat. Ils contiennent les clés de mes proxys : gardés en mémoire seulement.
static MINE: Kept = Mutex::new(None);
static PERSONAS: Kept = Mutex::new(None);
fn kept(store: &Kept) -> Option<Value> {
    store.lock().as_ref().filter(|(at, _)| at.elapsed() < Duration::from_secs(600)).map(|(_, v)| v.clone())
}
/// Réglages du modèle : Janitor les déplace, compte par compte, du profil vers « api-settings ». Le site n'écoute
/// alors plus l'ancien endroit. Unread : on n'a pas pu savoir, donc on n'écrit rien.
#[derive(Clone, Copy, PartialEq)]
enum Storage {
    Unread,
    Profile,
    Table,
}
static STORAGE: Mutex<Storage> = Mutex::new(Storage::Unread);

pub async fn my_profile(fresh: bool) -> Res<Value> {
    if let Some(profile) = kept(&MINE).filter(|_| !fresh) {
        return Ok(profile);
    }
    let mut profile = act("My chat settings", "GET", "/profiles/mine", None).await?;
    if profile["id"].text().is_empty() {
        return fail("Janitor didn’t return your profile. Sign in again.");
    }
    // Un compte peut être déplacé pendant que l'app est ouverte : redemandé à chaque lecture complète.
    let moved = *STORAGE.lock() != Storage::Profile;
    if fresh || moved {
        let found = match act("My model settings", "GET", "/api-settings", None).await {
            Ok(answer) => adopt_table(&mut profile, &answer),
            Err(e) if e.code == "HTTP" && [404, 409, 422].iter().any(|s| e.message.contains(&format!("answered {s}."))) => Storage::Profile,
            Err(e) if matches!(e.code, "BLOCKED" | "EXPIRED") => return Err(e),
            // Le chat marche quand même, avec ce que le profil contient.
            Err(_) => Storage::Unread,
        };
        *STORAGE.lock() = found;
    }
    *MINE.lock() = Some((Instant::now(), profile.clone()));
    Ok(profile)
}
/// Les places des prompts globaux : nom dans l'app, dans « api-settings », et champ de l'ancien stockage.
const PROMPTS: [(&str, &str, &str); 4] =
    [("janitor", "janitor_prompt", "llm_prompt"), ("proxy", "proxy_global_prompt", "proxy_global_prompt"), ("openai", "openai_prompt", "open_ai_jailbreak_prompt"), ("claude", "claude_prompt", "claude_jailbreak_prompt")];
/// Range la réponse d'« api-settings » dans le profil, comme le site.
fn adopt_table(profile: &mut Value, answer: &Value) -> Storage {
    if !answer["materialized"].is_true() {
        return Storage::Profile;
    }
    if !profile["config"].is_object() {
        profile["config"] = json!({});
    }
    profile["config"] = merge(profile["config"].clone(), answer["legacy_config"].clone());
    profile["prompts"] = PROMPTS.iter().map(|(slot, key, _)| ((*slot).to_owned(), prompt(&answer["settings"][*key]))).collect::<serde_json::Map<_, _>>().into();
    Storage::Table
}
fn prompt(p: &Value) -> Value {
    if p["id"].truthy() { json!({ "id": p["id"].text(), "name": p["name"].text(), "content": p["content"].text() }) } else { Value::Null }
}
async fn my_personas(id: Option<&str>) -> Res<Vec<Value>> {
    let Some(id) = id else { return Ok(vec![]) };
    if let Some(list) = kept(&PERSONAS).filter(|l| l.items().iter().any(|p| p["id"] == id)) {
        return Ok(list.items().to_vec());
    }
    let list = rows(&act("My personas", "GET", "/personas/mine", None).await?);
    *PERSONAS.lock() = Some((Instant::now(), json!(list)));
    Ok(list)
}
pub fn forget_personas() {
    *PERSONAS.lock() = None;
}
pub fn forget_account() {
    *MINE.lock() = None;
    *STORAGE.lock() = Storage::Unread;
    forget_personas();
    OPEN.lock().clear();
}
pub async fn models() -> Res<Value> {
    // Relu à chaque ouverture : le modèle a pu changer sur le site.
    Ok(shown(&my_profile(true).await?))
}
/// Place du prompt global selon ce qui répond.
fn slot_of(config: &Value) -> &'static str {
    match config["api"].str() {
        "openai" if config["open_ai_mode"] == "proxy" => "proxy",
        "openai" => "openai",
        "claude" => "claude",
        _ => "janitor",
    }
}
/// Ce que l'écran voit de mes réglages : jamais une clé ni l'adresse d'un proxy.
fn shown(profile: &Value) -> Value {
    let config = &profile["config"];
    let active = active_model(config);
    let mut models = vec![json!({ "id": JANITOR_MODEL, "label": "Janitor’s model", "proxy": false, "prompt": "janitor" })];
    if active == CURRENT_MODEL {
        let name = first_text(config, &["openAiModel", "claudeModel"]);
        models.push(json!({ "id": CURRENT_MODEL, "label": format!("{} (Janitor settings)", if name.is_empty() { "Your API" } else { &name }), "proxy": uses_proxy(config), "prompt": slot_of(config) }));
    }
    for p in proxies(config) {
        let name = first_text(p, &["name", "model"]);
        models.push(json!({ "id": p["id"].text(), "label": if name.is_empty() { "Proxy" } else { &name }, "proxy": true, "prompt": "proxy" }));
    }
    let made = &config["generation_settings"];
    let mut settings = json!({
        "streaming": config["text_streaming"] != false, "autoscroll": config["enable_chat_autoscroll"] != false, "colorfulEditing": config["chat_custom_colorful_editing"].is_true(),
        "prefillOn": made["prefill_enabled"].is_true(), "prefill": made["prefill_text"].text(), "forbidden": to_list(&config["bad_words"])
    });
    for (key, from, ..) in AMOUNTS {
        settings[key] = opt_number(made[from].num());
    }
    for (key, from, ..) in LOOK_AMOUNTS {
        settings[key] = opt_number(config[from].num());
    }
    for (key, from) in LOOK_TEXTS {
        settings[key] = config[from].opt_text().map_or(Value::Null, Value::from);
    }
    let table = *STORAGE.lock() == Storage::Table;
    let prompts: serde_json::Map<String, Value> = PROMPTS.iter().map(|(slot, _, old)| {
        ((*slot).to_owned(), if table { profile["prompts"][*slot].clone() } else { config[*old].opt_text().map_or(Value::Null, |text| json!({ "id": null, "name": "", "content": text })) })
    }).collect();
    json!({ "active": active, "userName": first_text(profile, &["name", "user_name"]), "models": models, "settings": settings, "prompts": prompts, "library": table, "backgroundUrl": background_url(&config["chat_custom_background_image"]) })
}

type Amount = (&'static str, &'static str, f64, f64, bool);
/// Nom dans l'app, chez Janitor, bornes du site, et nombre entier ou non.
const AMOUNTS: [Amount; 7] = [
    ("temperature", "temperature", 0.0, 2.0, false), ("maxTokens", "max_new_token", 0.0, 5000.0, true), ("context", "context_length", 0.0, 128_000.0, true), ("topK", "top_k", 0.0, 100.0, true),
    ("topP", "top_p", 0.0, 1.0, false), ("repetitionPenalty", "repetition_penalty", 0.0, 2.0, false), ("frequencyPenalty", "frequency_penalty", -2.0, 2.0, false),
];
const LOOK_AMOUNTS: [Amount; 3] =
    [("backgroundOpacity", "chat_custom_background_opacity", 0.0, 100.0, true), ("backgroundBlur", "chat_custom_background_blur", 0.0, 100.0, true), ("fontSize", "chat_custom_font_size", 8.0, 24.0, true)];
const LOOK_TEXTS: [(&str, &str); 8] = [
    ("background", "chat_custom_background_image"), ("fontFamily", "chat_custom_font_family"), ("textColor", "chat_custom_foreground_color"), ("italicColor", "chat_custom_italic_color"),
    ("editColor", "chat_custom_edit_color"), ("boldColor", "chat_custom_bold_color"), ("codeColor", "chat_custom_code_color"), ("dialogueColor", "chat_custom_dialogue_color"),
];
const LOOK_SWITCHES: [(&str, &str); 3] = [("streaming", "text_streaming"), ("autoscroll", "enable_chat_autoscroll"), ("colorfulEditing", "chat_custom_colorful_editing")];

fn amounts(patch: &Value, table: &[Amount]) -> Res<serde_json::Map<String, Value>> {
    let mut out = serde_json::Map::new();
    for (key, to, low, high, whole) in table {
        if let Some(n) = patch[*key].num() {
            if !(*low..=*high).contains(&n) {
                return fail(format!("Use a number between {low} and {high}."));
            }
            out.insert((*to).into(), if *whole { opt_number(Some(n.round())) } else { opt_number(Some((n * 1000.0).round() / 1000.0)) });
        }
    }
    Ok(out)
}
/// Mots interdits, avec les limites du site : 10 mots de 50 caractères, sans doublon.
fn forbidden(list: &Value) -> Res<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    for word in to_list(list) {
        let word = word.trim().to_owned();
        if js_len(&word) > 50 {
            return fail("A forbidden word is 50 characters at most.");
        }
        if !word.is_empty() && !out.iter().any(|w| w.to_lowercase() == word.to_lowercase()) {
            out.push(word);
        }
    }
    if out.len() > 10 { fail("Janitor accepts 10 forbidden words.") } else { Ok(out) }
}
/// Réglages communs à toutes mes conversations, gardés par Janitor. Seul ce qui change part, comme sur le site.
pub async fn configure(patch: &Value) -> Res<Value> {
    let mut made = amounts(patch, &AMOUNTS)?;
    if let Some(on) = patch["prefillOn"].as_bool() {
        made.insert("prefill_enabled".into(), json!(on));
    }
    if let Some(text) = patch["prefill"].as_str() {
        if js_len(text) > 500 {
            return fail("The prefill is 500 characters at most.");
        }
        made.insert("prefill_text".into(), json!(text));
    }
    let mut model = json!({});
    if !made.is_empty() {
        model["generation_settings"] = made.into();
    }
    if patch["forbidden"].is_array() {
        model["bad_words"] = json!(forbidden(&patch["forbidden"])?);
    }
    let mut look = amounts(patch, &LOOK_AMOUNTS)?;
    for (key, to) in LOOK_SWITCHES {
        if let Some(on) = patch[key].as_bool() {
            look.insert(to.into(), json!(on));
        }
    }
    for (key, to) in LOOK_TEXTS {
        let Some(text) = patch[key].as_str() else { continue };
        let fine = match key {
            "background" => text.is_empty() || background_url(&json!(text)).is_some(),
            "fontFamily" => js_len(text) <= 120 && !text.contains([';', '{', '}', '<']),
            _ => text.is_empty() || is_match(re!(r"(?i)^#([0-9a-f]{6}|[0-9a-f]{8})$"), text),
        };
        if !fine {
            return fail("Janitor doesn’t accept this value.");
        }
        look.insert(to.into(), json!(text));
    }
    if look.is_empty() && model.as_object().is_some_and(serde_json::Map::is_empty) {
        return fail("Nothing to change.");
    }
    save(model, look.into()).await
}
/// Une écriture à la fois : deux réglages changés de suite ne s'effacent pas l'un l'autre.
static SAVING: LazyLock<tokio::sync::Mutex<()>> = LazyLock::new(tokio::sync::Mutex::default);
fn storage() -> Res<Storage> {
    match *STORAGE.lock() {
        Storage::Unread => fail("Janitor didn’t send your model settings, so nothing was changed. Try again in a moment."),
        known => Ok(known),
    }
}
/// model : ce qui règle les réponses ; look : l'affichage et les options, toujours dans le profil.
async fn save(model: Value, mut look: Value) -> Res<Value> {
    let _one = SAVING.lock().await;
    let empty = |v: &Value| v.as_object().is_none_or(serde_json::Map::is_empty);
    let unread = *STORAGE.lock() == Storage::Unread;
    my_profile(unread).await?;
    let mut answer = Value::Null;
    if !empty(&model) {
        if storage()? == Storage::Table {
            answer = act("Saving your chat settings", "PATCH", "/api-settings", Some(model)).await?;
        } else {
            look = merge(look, model);
        }
    }
    if !empty(&look) {
        act("Saving your chat settings", "PATCH", "/profiles/mine", Some(json!({ "config": look }))).await?;
    }
    // Ce que je viens d'enregistrer est connu : inutile de tout relire.
    let mut profile = my_profile(false).await?;
    if !profile["config"].is_object() {
        profile["config"] = json!({});
    }
    let made = merge(Value::Object(profile["config"]["generation_settings"].object()), look["generation_settings"].clone());
    profile["config"] = merge(profile["config"].clone(), look);
    profile["config"]["generation_settings"] = made;
    if answer["materialized"].is_true() {
        adopt_table(&mut profile, &answer);
    }
    *MINE.lock() = Some((Instant::now(), profile.clone()));
    Ok(shown(&profile))
}

// ───────────── Prompts globaux ─────────────
fn place(slot: &str) -> Res<(&'static str, &'static str)> {
    PROMPTS.iter().find(|p| p.0 == slot).map(|p| (p.1, p.2)).ok_or_else(|| app("Unknown prompt."))
}
/// Ma bibliothèque de prompts. Vide tant que Janitor garde encore un simple texte pour ce compte.
pub async fn prompts() -> Res<Vec<Value>> {
    my_profile(false).await?;
    if *STORAGE.lock() != Storage::Table {
        return Ok(vec![]);
    }
    let json = act("My prompts", "GET", "/prompt-library", None).await?;
    Ok(json["prompts"].items().iter().filter(|p| p["kind"].is_null() || p["kind"] == "system").map(prompt).filter(|p| !p.is_null()).collect())
}
pub async fn choose_prompt(slot: &str, id: Option<&str>) -> Res<Value> {
    let (key, old) = place(slot)?;
    my_profile(false).await?;
    if storage()? == Storage::Table {
        return save(json!({ (format!("{key}_id")): id }), json!({})).await;
    }
    if id.is_some() { fail("Janitor keeps a single prompt for your account.") } else { save(json!({ old: "" }), json!({})).await }
}
/// Sans id : un nouveau prompt, aussitôt utilisé.
pub async fn save_prompt(slot: &str, id: Option<&str>, name: &str, content: &str) -> Res<Value> {
    let (key, old) = place(slot)?;
    my_profile(false).await?;
    if storage()? != Storage::Table {
        return save(json!({ old: content }), json!({})).await;
    }
    let name = if name.trim().is_empty() { "My prompt" } else { name.trim() };
    let Some(id) = id else {
        let made = act("Saving your prompt", "POST", "/prompt-library", Some(json!({ "content": content, "kind": "system", "name": name }))).await?;
        return match made["id"].opt_text() {
            Some(id) => save(json!({ (format!("{key}_id")): id }), json!({})).await,
            None => fail("Janitor didn’t return the new prompt."),
        };
    };
    act("Saving your prompt", "PATCH", &format!("/prompt-library/{}", encode(id)), Some(json!({ "content": content, "name": name }))).await?;
    // Le texte envoyé avec mes messages vient des réglages : relus, ils contiennent la nouvelle version.
    Ok(shown(&my_profile(true).await?))
}

// ───────────── Image de fond ─────────────
fn background_url(value: &Value) -> Option<String> {
    let text = value.text().trim().to_owned();
    if text.starts_with("https://") {
        return is_janitor_url(&text).then_some(text);
    }
    is_match(re!(r"(?i)^[A-Za-z0-9_-]+\.(webp|png|jpe?g|gif|avif)$"), &text).then(|| format!("https://ella.janitorai.com/background-image/{text}"))
}
pub async fn set_background(file: Upload) -> Res<Value> {
    let name = upload_image(file, "background-image", "Uploading the background").await?;
    save(json!({}), json!({ "chat_custom_background_image": name })).await
}

// ───────────── Listes ─────────────
pub async fn partners(page: i64, search: &str) -> Res<Value> {
    let find = if search.trim().is_empty() { String::new() } else { format!("&search={}", encode(search.trim())) };
    let json = act("My chats", "GET", &format!("/chats/character-chats?page={page}&sortBy=latest{find}"), None).await?;
    let items: Vec<Value> = json["characters"].items().iter().filter(|c| c["character_id"].truthy()).map(|c| {
        let name = first_text(c, &["name", "character_name", "chat_name"]);
        json!({ "characterId": c["character_id"].text(), "name": if name.is_empty() { "Untitled" } else { &name }, "avatarUrl": janitor_image(&c["avatar"], true), "count": opt_number(Some(c["chat_count"].num().unwrap_or(1.0))) })
    }).collect();
    Ok(json!({ "items": items, "total": opt_number(json["totalCharacters"].num()), "more": json["hasMore"].is_true() }))
}
pub async fn with_character(id: &str) -> Res<Vec<Value>> {
    let json = act("Chats with this character", "GET", &format!("/chats/character/{}/chats", encode(id)), None).await?;
    let list = if json["chats"].is_array() { rows(&json["chats"]) } else { rows(&json) };
    let mut out: Vec<Value> = list.iter().filter(|c| c["id"].truthy()).map(|c| {
        let label = ["title", "summary", "description", "last_message_preview"].iter().map(|k| c[*k].text().trim().to_owned()).find(|t| !t.is_empty()).unwrap_or_default();
        json!({ "id": c["id"].text(), "updatedAt": first_text(c, &["updated_at", "last_message_at", "created_at"]), "messages": opt_number(c["message_count"].num().or_else(|| c["chat_count"].num())), "label": js_slice(&label, 120) })
    }).collect();
    out.sort_by_key(|c| std::cmp::Reverse(parse_date(c["updatedAt"].str())));
    Ok(out)
}

// ───────────── Conversation ouverte ─────────────
#[derive(Clone)]
struct Conversation {
    chat: Value,
    character: Value,
    messages: Vec<Value>,
    /// Variantes choisies à l'écran : Janitor l'apprend au prochain envoi, comme sur le site.
    picked: HashSet<i64>,
}
static OPEN: Mutex<Vec<(String, Conversation)>> = Mutex::new(Vec::new());
/// Une lecture à la fois, et combien de fois chaque chat a été lu. Un envoi ou un changement attend la lecture
/// en cours : sinon la conversation lue avant lui remplacerait la sienne.
static READS: LazyLock<tokio::sync::Mutex<()>> = LazyLock::new(tokio::sync::Mutex::default);
static READ_COUNT: LazyLock<Mutex<HashMap<String, u64>>> = LazyLock::new(Mutex::default);
/// Chat où le modèle écrit, de quoi l'arrêter, et s'il écrit la mémoire plutôt qu'une réponse.
static RUNNING: Mutex<Option<(String, Stop, bool)>> = Mutex::new(None);

fn id_of(m: &Value) -> i64 {
    m["id"].num().unwrap_or(-1.0) as i64
}
fn is_bot(m: &Value) -> bool {
    m["is_bot"].is_true()
}
impl Conversation {
    fn id(&self) -> String {
        self.chat["id"].text()
    }
    fn greetings(&self) -> Vec<String> {
        to_list(&self.character["first_messages"])
    }
    /// Début des variantes de la dernière réponse du bot.
    fn last_start(&self) -> usize {
        self.messages.iter().rposition(|m| !is_bot(m)).map_or(0, |i| i + 1)
    }
    fn detail(&self) -> Value {
        // Persona de mon dernier message, sinon celle du chat.
        let persona = match self.messages.iter().rfind(|m| !is_bot(m)) {
            Some(last) => persona_of(last),
            None => self.chat["persona_id"].opt_text(),
        };
        let name = first_text(&self.character, &["chat_name", "name"]);
        json!({
            "id": self.id(), "characterId": self.chat["character_id"].opt_text().unwrap_or_else(|| self.character["id"].text()), "title": self.character["name"].text(), "name": name,
            "avatarUrl": janitor_image(&self.character["avatar"], true), "greetings": self.greetings(), "allowProxy": self.character["allow_proxy"] != false, "personaId": persona,
            "memory": self.chat["summary"].text(), "memoryUntil": Some(summed_until(&self.chat)).filter(|id| *id > 0), "updatedAt": self.chat["updated_at"].text(), "messages": self.messages.iter().map(public_message).collect::<Vec<_>>()
        })
    }
}
fn known(chat_id: &str) -> Option<Conversation> {
    OPEN.lock().iter().find(|(id, _)| id == chat_id).map(|(_, c)| c.clone())
}
fn put(c: &Conversation) {
    let mut open = OPEN.lock();
    let id = c.id();
    match open.iter_mut().find(|(i, _)| *i == id) {
        Some(slot) => slot.1 = c.clone(),
        None => {
            // Quelques conversations seulement en mémoire.
            if open.len() > 5 {
                open.remove(0);
            }
            open.push((id, c.clone()));
        }
    }
}
fn is_running(chat_id: &str) -> bool {
    RUNNING.lock().as_ref().is_some_and(|(id, ..)| id == chat_id)
}
fn read_count(chat_id: &str) -> u64 {
    READ_COUNT.lock().get(chat_id).copied().unwrap_or(0)
}
pub async fn open(chat_id: &str, fresh: bool) -> Res<Value> {
    if let Some(c) = known(chat_id).filter(|_| !fresh || is_running(chat_id)) {
        return Ok(c.detail());
    }
    let before = read_count(chat_id);
    let _one = READS.lock().await;
    // Une autre demande vient de la lire pendant l'attente : inutile de recommencer.
    if let Some(c) = known(chat_id).filter(|_| read_count(chat_id) != before) {
        return Ok(c.detail());
    }
    Ok(read_chat(chat_id).await?.detail())
}
async fn read_chat(chat_id: &str) -> Res<Conversation> {
    let json = act("Opening the chat", "GET", &format!("/chats/{}", encode(chat_id)), None).await?;
    if json["chat"]["id"].text().is_empty() {
        return fail("This chat doesn’t exist any more on Janitor.");
    }
    let mut messages: Vec<Value> = json["chatMessages"].items().iter().map(raw_message).collect();
    messages.sort_by_key(id_of);
    let c = Conversation { chat: json["chat"].clone(), character: json["character"].clone(), messages, picked: HashSet::new() };
    put(&c);
    *READ_COUNT.lock().entry(chat_id.to_owned()).or_default() += 1;
    Ok(c)
}
async fn need(chat_id: &str) -> Res<Conversation> {
    let _one = READS.lock().await;
    match known(chat_id) {
        Some(c) => Ok(c),
        None => read_chat(chat_id).await,
    }
}
fn done(c: Conversation) -> Value {
    put(&c);
    c.detail()
}
pub async fn create(character: &str, persona: Option<&str>) -> Res<String> {
    let mut data = json!({ "character_id": character });
    if let Some(id) = persona {
        data["persona_id"] = json!(id);
    }
    act("Starting a chat", "POST", "/chats", Some(data)).await?["id"].opt_text().ok_or_else(|| app("Janitor didn’t return the new chat."))
}
pub async fn delete(chat_id: &str) -> Res<()> {
    act("Deleting a chat", "DELETE", &format!("/chats/{}", encode(chat_id)), None).await?;
    OPEN.lock().retain(|(id, _)| id != chat_id);
    Ok(())
}
/// until : dernier message compris dans ce texte. Absent : inchangé. Une mémoire vidée repart du début, comme sur le site.
pub async fn save_memory(chat_id: &str, text: &str, until: Option<i64>) -> Res<Value> {
    let mut c = need(chat_id).await?;
    let mark = if text.trim().is_empty() { Value::Null } else { until.map_or_else(|| c.chat["summary_chat_id"].clone(), |id| if id > 0 { json!(id) } else { Value::Null }) };
    act("Saving the chat memory", "PATCH", &format!("/chats/{}", encode(chat_id)), Some(json!({ "summary": text, "summary_chat_id": mark }))).await?;
    c.chat["summary"] = json!(text);
    c.chat["summary_chat_id"] = mark;
    Ok(done(c))
}
/// Le modèle du chat écrit la mémoire, par la même demande que le site. Rien ne change tant qu'il n'a pas fini.
pub async fn summarize(chat_id: &str, options: &Options) -> Res<Value> {
    let turn = Exclusive::start(chat_id, true)?;
    let c = need(chat_id).await?;
    let old = summed_until(&c.chat);
    let whole = c.chat["summary"].text().trim().is_empty();
    let made = generate(&c, if whole { "SUMMARY_FULL" } else { "SUMMARY_LAST" }, options, |text, thinking| push(chat_id, text, thinking, None), &turn.stop).await?;
    if made.cut {
        return Err(if turn.stop.is_set() { Stop::error() } else { chat_error("The summary was cut before its end, so your memory is unchanged. Try again.") });
    }
    // Janitor dit jusqu'où le texte va. Sans réponse claire, l'ancien repère reste : au pire, ces messages sont relus.
    let until = made.covered.filter(|id| *id >= 1 && *id <= made.last && (whole || *id > old)).unwrap_or(old);
    save_memory(chat_id, &made.text, Some(until)).await
}

// ───────────── Messages ─────────────
async fn patch_message(chat_id: &str, id: i64, data: Value) -> Res<()> {
    act("Updating a message", "PATCH", &format!("/chats/{}/messages/{id}", encode(chat_id)), Some(data)).await.map(drop)
}
async fn drop_messages(c: &mut Conversation, ids: &[i64]) -> Res<()> {
    if !ids.is_empty() {
        act("Deleting messages", "DELETE", &format!("/chats/{}/messages", encode(&c.id())), Some(json!({ "message_ids": ids, "keep_summary": true }))).await?;
        c.messages.retain(|m| !ids.contains(&id_of(m)));
        put(c);
    }
    Ok(())
}
async fn add_message(c: &mut Conversation, from_bot: bool, message: &str, metadata: Value) -> Res<()> {
    let mut sent = json!({ "character_id": c.chat["character_id"], "chat_id": c.chat["id"], "created_at": now_iso(), "is_bot": from_bot, "is_main": true, "message": message });
    if metadata.as_object().is_some_and(|m| !m.is_empty()) {
        sent["metadata"] = metadata;
    }
    let json = act(if from_bot { "Saving the reply" } else { "Sending the message" }, "POST", &format!("/chats/{}/messages", encode(&c.id())), Some(sent.clone())).await?;
    let made = if json.is_array() { json[0].clone() } else { json };
    if made["id"].num().is_none() {
        return fail("Janitor didn’t confirm the message. Reopen the chat to see what was saved.");
    }
    c.messages.push(raw_message(&merge(sent, made)));
    put(c);
    Ok(())
}
pub async fn pick_variant(chat_id: &str, id: i64) -> Res<Value> {
    let mut c = need(chat_id).await?;
    let start = c.last_start();
    if !c.messages[start..].iter().any(|m| id_of(m) == id) {
        return fail("Only the last reply can be switched.");
    }
    for m in &mut c.messages[start..] {
        m["is_main"] = json!(id_of(m) == id);
    }
    c.picked.insert(id);
    Ok(done(c))
}
pub async fn pick_greeting(chat_id: &str, text: &str) -> Res<Value> {
    let mut c = need(chat_id).await?;
    if c.messages.len() != 1 || !is_bot(&c.messages[0]) || !c.greetings().iter().any(|g| g == text) {
        return fail("The greeting can only change before your first message.");
    }
    patch_message(chat_id, id_of(&c.messages[0]), json!({ "is_main": true, "message": text })).await?;
    c.messages[0]["message"] = json!(text);
    Ok(done(c))
}
pub async fn edit(chat_id: &str, id: i64, text: &str) -> Res<Value> {
    let mut c = need(chat_id).await?;
    let text = text.trim();
    let Some(at) = c.messages.iter().position(|m| id_of(m) == id).filter(|_| !text.is_empty()) else { return fail("Write something first, or delete the message.") };
    patch_message(chat_id, id, json!({ "message": text })).await?;
    c.messages[at]["message"] = json!(text);
    Ok(done(c))
}
pub async fn delete_messages(chat_id: &str, ids: &[i64]) -> Res<Value> {
    let mut c = need(chat_id).await?;
    let ids: Vec<i64> = ids.iter().copied().filter(|id| c.messages.iter().any(|m| id_of(m) == *id)).collect();
    drop_messages(&mut c, &ids).await?;
    Ok(done(c))
}

// ───────────── Réponse du bot ─────────────
pub fn stop(chat_id: &str) {
    if let Some((id, stop, _)) = RUNNING.lock().as_ref() && id == chat_id {
        stop.stop();
    }
}
/// Refus de Janitor. Ses réponses de sécurité sont montrées telles quelles, sans contournement.
fn refusal(status: i64, text: &str) -> AppError {
    let json: Value = serde_json::from_str(text).unwrap_or(Value::Null);
    let code = first_text(&json, &["code", "error"]);
    let said = json["message"].opt_text().unwrap_or_else(|| json["error"]["message"].text());
    match status {
        449 if format!("{code}{said}").to_lowercase().contains("underage") => AppError::new("Janitor stopped this chat: characters and users must be adults.", "SAFETY"),
        449 => AppError::new("Janitor paused this reply because your message sounds like you may be going through something hard. You can talk to someone now, for free: findahelpline.com lists the lines in your country.", "SAFETY"),
        402 => chat_error(if said.is_empty() { "This model needs a paid Janitor plan. Pick another one next to the message box.".into() } else { said }),
        429 => {
            let resets = parse_date(json["reset_at"].str()).map_or_else(String::new, |at| format!(" It resets on {}.", local_time(at, "%b %-d, %Y at %I:%M %p")));
            chat_error(format!("{}{resets}", if said.is_empty() { "You’ve used up your replies on Janitor’s model for now." } else { &said }))
        }
        _ if !said.is_empty() || !code.is_empty() => chat_error(format!("Janitor refused the reply: {}", if said.is_empty() { code } else { said })),
        _ => chat_error(format!("Janitor couldn’t write the reply ({status}). Try again in a moment.")),
    }
}
fn proxy_address(raw: &str) -> Res<Url> {
    Url::parse(raw).ok().filter(|u| {
        let local = matches!(u.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
        u.scheme() == "https" || (u.scheme() == "http" && local)
    }).ok_or_else(|| chat_error("The proxy address in your Janitor settings isn’t valid."))
}
enum Source {
    Janitor(Box<Stream>),
    /// Réponse du proxy, et le début d'un caractère coupé entre deux morceaux.
    Proxy(reqwest::Response, Vec<u8>),
}
impl Source {
    async fn next(&mut self, stop: &Stop) -> Res<Option<String>> {
        match self {
            Self::Janitor(stream) => stream.next().await,
            Self::Proxy(res, rest) => {
                let part = tokio::select! {
                    () = stop.wait() => return Err(Stop::error()),
                    part = res.chunk() => part.map_err(|_| chat_error("The connection to your proxy was cut while the reply was coming in. Try again."))?,
                    () = sleep(180_000) => return Err(chat_error("No answer for 3 minutes. Try again, or pick another model.")),
                };
                let Some(bytes) = part else { return Ok(None) };
                rest.extend_from_slice(&bytes);
                let good = match std::str::from_utf8(rest) {
                    Ok(text) => text.len(),
                    Err(e) if e.error_len().is_none() => e.valid_up_to(),
                    Err(_) => rest.len(),
                };
                Ok(Some(String::from_utf8_lossy(&rest.drain(..good).collect::<Vec<u8>>()).into_owned()))
            }
        }
    }
}
/// Deuxième moitié du mode proxy : le site envoie lui-même au proxy ce que Janitor a préparé.
async fn ask_proxy(mut prompt: Value, config: &Value, stop: &Stop) -> Res<Source> {
    if let Some(p) = prompt.as_object_mut() {
        p.shift_remove("debug");
    }
    prompt["stream"] = json!(config["text_streaming"] != false);
    let url = proxy_address(config["open_ai_reverse_proxy"].str())?;
    let mut req = net::STRICT.post(url.clone()).header("accept", "text/event-stream").header("content-type", "application/json")
        .header("authorization", format!("Bearer {}", config["reverseProxyKey"].text())).body(prompt.to_string());
    if url.host_str().is_some_and(|h| h.ends_with("openrouter.ai")) {
        req = req.header("HTTP-Referer", "https://janitorai.com").header("X-Title", "janitor");
    }
    let res = tokio::select! {
        () = stop.wait() => return Err(Stop::error()),
        res = req.send() => res.map_err(|_| chat_error("Your proxy can’t be reached. Check your connection, or pick another model."))?,
    };
    let status = res.status().as_u16();
    if res.status().is_success() {
        return Ok(Source::Proxy(res, Vec::new()));
    }
    let known = match status {
        401 => "Your proxy refused the key saved in your Janitor settings.".into(),
        402 => "Your proxy says the credit is used up.".into(),
        404 => "Your proxy doesn’t know this model.".into(),
        429 => "Your proxy is limiting requests. Wait a moment, or pick another model.".into(),
        _ => format!("Your proxy answered {status}."),
    };
    let json: Value = res.bytes().await.ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
    let said = [&json["error"]["message"], &json["error"], &json["message"]].into_iter().map(Js::text).find(|t| !t.is_empty()).map_or_else(String::new, |t| format!(" {}", js_slice(&t, 240)));
    Err(chat_error(format!("{known}{said}")))
}

struct Reply {
    text: String,
    request_id: String,
    model: String,
    /// Arrêtée ou coupée avant la fin.
    cut: bool,
    /// Dernier message envoyé, et dernier compris dans un résumé selon Janitor.
    last: i64,
    covered: Option<i64>,
}
#[derive(Clone, Default)]
pub struct Options {
    pub persona: Option<String>,
    pub model: Option<String>,
}
impl Options {
    pub fn of(v: &Value) -> Self {
        Self { persona: v["personaId"].opt_text(), model: v["model"].opt_text() }
    }
}
async fn generate(c: &Conversation, mode: &str, options: &Options, live: impl Fn(&str, &str), stop: &Stop) -> Res<Reply> {
    let profile = my_profile(false).await?;
    let config = with_model(&profile["config"], options.model.as_deref());
    let proxy = uses_proxy(&config);
    if proxy && !config["reverseProxyKey"].truthy() {
        return Err(chat_error("This proxy has no key in your Janitor settings. Add it there, or pick another model."));
    }
    let personas = my_personas(options.persona.as_deref()).await?;
    let body = generate_body(&Generate { mode, chat: &c.chat, messages: &c.messages, profile: &profile, personas: &personas, persona_id: options.persona.as_deref(), config: &config }).map_err(chat_error)?;
    let mut head = open_stream("Writing the reply", GENERATE, &body, json!({ "x-request-id": profile["id"].text() }), stop).await?;
    if head.status != 200 {
        let text = head.whole().await?;
        head.check(&text)?;
        return Err(refusal(head.status, &text));
    }
    let header = |name: &str| head.headers.get(name).cloned().unwrap_or_default();
    let covered = header("x-summary-covered-through").trim().parse().ok();
    let sent = body["chatMessages"].items().last().map_or(0, id_of);
    let (request_id, model, plain) = (header("x-generation-request-id"), header("x-model-version"), !proxy && header("version") == "1.0.1");
    let mut source = if proxy && header("x-proxy-mode") != "server" {
        let text = head.whole().await?;
        let Ok(prompt) = serde_json::from_str::<Value>(&text) else {
            head.check(&text)?;
            return Err(chat_error("Janitor didn’t prepare the message for your proxy. Try again."));
        };
        ask_proxy(prompt, &config, stop).await?
    } else {
        Source::Janitor(Box::new(head))
    };
    let mut reader = ReplyReader::new(plain);
    let mut last: Option<Instant> = None;
    let cut = loop {
        match source.next(stop).await {
            Ok(Some(part)) => {
                reader.push(&part);
                if last.is_none_or(|at| at.elapsed() > Duration::from_millis(60)) {
                    last = Some(Instant::now());
                    let now = reader.state();
                    live(&now.text, &now.thinking);
                }
            }
            Ok(None) => {
                reader.end();
                break None;
            }
            Err(error) => break Some(error),
        }
    };
    let state = reader.state();
    // Arrêté ou coupé en route : ce qui est déjà écrit est gardé.
    let stopped = cut.is_some();
    if let Some(error) = cut.filter(|_| state.text.is_empty()) {
        return Err(if stop.is_set() { Stop::error() } else { error });
    }
    if state.text.trim().is_empty() {
        return Err(chat_error(match state.error {
            Some(error) => format!("The model answered with an error: {}", js_slice(&error, 240)),
            None if state.finish.as_deref() == Some("content_filter") => "The model’s filter refused this reply. Pick another model, or change your message.".into(),
            None => "The model sent an empty reply. Try again, or pick another model.".into(),
        }));
    }
    Ok(Reply { text: state.text.trim_end().to_owned(), request_id, model, cut: stopped, last: sent, covered })
}

/// Une seule réponse à la fois, comme sur le site.
struct Exclusive {
    chat_id: String,
    stop: Stop,
}
fn push(chat_id: &str, text: &str, thinking: &str, detail: Option<Value>) {
    let summary = RUNNING.lock().as_ref().is_some_and(|(id, _, summary)| id == chat_id && *summary);
    let mut out = json!({ "chatId": chat_id, "text": text, "thinking": thinking, "running": is_running(chat_id), "summary": summary });
    if let Some(d) = detail {
        out["detail"] = d;
    }
    emit("chat", out);
}
impl Exclusive {
    fn start(chat_id: &str, summary: bool) -> Res<Self> {
        let mut running = RUNNING.lock();
        if let Some((id, _, writing)) = running.as_ref() {
            return Err(chat_error(if id == chat_id && *writing { "The summary of this chat is still being written." } else if id == chat_id { "A reply is already coming in." } else { "Another chat is still getting its reply. Wait for it, or stop it." }));
        }
        let stop = Stop::default();
        *running = Some((chat_id.to_owned(), stop.clone(), summary));
        drop(running);
        push(chat_id, "", "", None);
        Ok(Self { chat_id: chat_id.to_owned(), stop })
    }
}
impl Drop for Exclusive {
    fn drop(&mut self) {
        *RUNNING.lock() = None;
        push(&self.chat_id, "", "", known(&self.chat_id).map(|c| c.detail()));
    }
}
pub async fn reply(chat_id: &str, mode: &str, options: &Options) -> Res<Value> {
    let turn = Exclusive::start(chat_id, false)?;
    let c = need(chat_id).await?;
    answer(c, mode, options, &turn).await
}
async fn answer(mut c: Conversation, mode: &str, options: &Options, turn: &Exclusive) -> Res<Value> {
    let id = &turn.chat_id;
    if c.messages.iter().all(is_bot) {
        return Err(chat_error("Write the first message to get a reply."));
    }
    let start = c.last_start();
    if mode == "continue" {
        let Some(at) = c.messages.iter().rposition(|m| m["is_main"].is_true()).filter(|at| *at >= start) else { return Err(chat_error("There’s no reply to continue.")) };
        let begin = c.messages[at]["message"].text();
        let more = generate(&c, "CONTINUE", options, |text, thinking| push(id, &format!("{begin}\n\n{text}"), thinking, None), &turn.stop).await?;
        let message = format!("{begin}\n\n{}", more.text);
        patch_message(id, id_of(&c.messages[at]), json!({ "message": message })).await?;
        c.messages[at]["message"] = json!(message);
        return Ok(done(c));
    }
    let made = generate(&c, if mode == "again" { "ALTERNATIVE" } else { "NEW" }, options, |text, thinking| push(id, text, thinking, None), &turn.stop).await?;
    for at in start..c.messages.len() {
        if c.messages[at]["is_main"].is_true() {
            patch_message(id, id_of(&c.messages[at]), json!({ "is_main": false })).await?;
            c.messages[at]["is_main"] = json!(false);
        }
    }
    c.picked.clear();
    let mut metadata = json!({});
    if !made.request_id.is_empty() {
        metadata["generationRequestId"] = json!(made.request_id);
    }
    if !made.model.is_empty() {
        metadata["modelVersion"] = json!(made.model);
    }
    add_message(&mut c, true, &made.text, metadata).await?;
    Ok(done(c))
}
pub async fn send(chat_id: &str, message: &str, options: &Options) -> Res<Value> {
    let text = message.trim();
    if text.is_empty() {
        return Err(chat_error("Write a message first."));
    }
    let turn = Exclusive::start(chat_id, false)?;
    let mut c = need(chat_id).await?;
    if c.messages.is_empty() {
        if let Some(greeting) = c.greetings().first().cloned() {
            add_message(&mut c, true, &greeting, Value::Null).await?;
        }
    } else {
        // Comme le site : la variante choisie reste, les autres sont effacées quand la conversation avance.
        let start = c.last_start();
        let (kept, others): (Vec<i64>, Vec<i64>) = {
            let (a, b): (Vec<&Value>, Vec<&Value>) = c.messages[start..].iter().partition(|m| m["is_main"].is_true());
            (a.into_iter().map(id_of).collect(), b.into_iter().map(id_of).collect())
        };
        if !kept.is_empty() {
            for id in kept.iter().filter(|id| c.picked.contains(id)) {
                patch_message(chat_id, *id, json!({ "is_main": true })).await?;
            }
            drop_messages(&mut c, &others).await?;
        }
        c.picked.clear();
    }
    let persona = my_personas(options.persona.as_deref()).await?.into_iter().find(|p| p["id"].opt_text() == options.persona);
    add_message(&mut c, false, text, persona.map_or(Value::Null, |p| json!({ "persona_id": p["id"], "persona_name": p["name"] }))).await?;
    push(chat_id, "", "", Some(c.detail()));
    answer(c, "new", options, &turn).await
}
