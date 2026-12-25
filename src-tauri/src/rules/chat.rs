//! Chat natif, partie pure : la demande de réponse telle que le site de Janitor l'envoie, et la lecture du texte qui arrive.
use serde_json::{Map, Value, json};

use crate::re;
use crate::util::{Js, js_len, js_slice, merge, replace_all};

pub const JANITOR_MODEL: &str = "janitor";
pub const CURRENT_MODEL: &str = "current";

/// Message tel que Janitor le range.
pub fn raw_message(value: &Value) -> Value {
    merge(value.clone(), json!({
        "id": value["id"].num().map_or(Value::Null, crate::util::number), "chat_id": value["chat_id"], "is_bot": value["is_bot"].is_true(), "is_main": value["is_main"] != false,
        "message": value["message"].text(), "created_at": value["created_at"].text(), "metadata": if value["metadata"].truthy() { Value::Object(value["metadata"].object()) } else { Value::Null }
    }))
}
pub fn persona_of(m: &Value) -> Option<String> {
    m["metadata"]["persona_id"].opt_text()
}
pub fn public_message(m: &Value) -> Value {
    json!({ "id": m["id"], "isBot": m["is_bot"], "isMain": m["is_main"], "text": m["message"], "at": m["created_at"], "personaId": persona_of(m) })
}
pub fn proxies(config: &Value) -> Vec<&Value> {
    config["proxyConfigurations"].items().iter().filter(|p| p["id"].opt_text().is_some()).collect()
}
pub fn uses_proxy(config: &Value) -> bool {
    config["api"] == "openai" && config["open_ai_mode"] == "proxy"
}
pub fn active_model(config: &Value) -> String {
    if !config["api"].truthy() || config["api"] == JANITOR_MODEL {
        return JANITOR_MODEL.into();
    }
    if uses_proxy(config) && proxies(config).iter().any(|p| p["id"] == config["selectedProxyConfigId"]) {
        return config["selectedProxyConfigId"].text();
    }
    CURRENT_MODEL.into()
}
/// Réglages du compte, avec le modèle choisi dans l'app. Un modèle disparu retombe sur celui du compte.
pub fn with_model(config: &Value, model: Option<&str>) -> Value {
    if model == Some(JANITOR_MODEL) {
        return merge(config.clone(), json!({ "api": "janitor" }));
    }
    let wanted = model.map_or_else(|| config["selectedProxyConfigId"].clone(), |m| json!(m));
    let Some(chosen) = proxies(config).into_iter().find(|p| p["id"] == wanted).filter(|_| model.is_some() || uses_proxy(config)) else { return config.clone() };
    let mut out = config.object();
    let mut set = |k: &str, v: Value| {
        out.insert(k.into(), v);
    };
    set("api", json!("openai"));
    set("open_ai_mode", json!("proxy"));
    set("selectedProxyConfigId", chosen["id"].clone());
    set("open_ai_jailbreak_prompt", if chosen["jailbreakPrompt"].is_null() { json!("") } else { chosen["jailbreakPrompt"].clone() });
    for (key, from) in [("reverseProxyKey", "apiKey"), ("open_ai_reverse_proxy", "apiUrl"), ("openAiModel", "model"), ("proxy_reasoning", "reasoning")] {
        match chosen.get(from) {
            Some(v) => set(key, v.clone()),
            None => set(key, Value::Null),
        }
    }
    // Un champ absent chez Janitor reste absent.
    out.retain(|k, v| !(v.is_null() && matches!(k.as_str(), "reverseProxyKey" | "open_ai_reverse_proxy" | "openAiModel" | "proxy_reasoning")));
    Value::Object(out)
}

/// Un tour par côté : deux messages de suite du même côté sont réunis.
pub fn merge_sides(messages: &[Value]) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    for m in messages {
        match out.last_mut() {
            Some(last) if last["is_bot"] == m["is_bot"] => last["message"] = json!(format!("{}\n\n{}", last["message"].str(), m["message"].str())),
            _ => out.push(m.clone()),
        }
    }
    out
}
/// Garde la fin de la conversation, dans la limite de taille du site.
pub fn trim_history(messages: &[Value], limit: usize) -> Vec<Value> {
    let mut size = 0;
    let kept = messages.iter().rev().take_while(|m| {
        size += js_len(m["message"].str());
        size <= limit
    }).count();
    messages[messages.len() - kept..].to_vec()
}
/// Un résumé part du début : autant de messages que la limite le permet, un au moins.
/// Coupé après un message à moi, il prend aussi la réponse qui suit.
pub fn trim_summary(messages: &[Value], limit: usize) -> Vec<Value> {
    let mut size = 0;
    let mut kept = messages.iter().take_while(|m| {
        size += js_len(m["message"].str());
        size <= limit
    }).count().max(1);
    if kept < messages.len() && !messages[kept - 1]["is_bot"].is_true() {
        kept += 1;
    }
    messages[..kept.min(messages.len())].to_vec()
}
/// Dernier message déjà compris dans la mémoire du chat ; 0 : aucun.
pub fn summed_until(chat: &Value) -> i64 {
    chat["summary_chat_id"].num().unwrap_or(0.0) as i64
}
pub fn history_limit(config: &Value, premium: bool) -> usize {
    4 * if config["api"] == "openai" || config["api"] == "claude" || premium { 1_000_000 } else { 20_000 }
}

const CONFIG_KEYS: [&str; 16] = [
    "allow_mobile_nsfw", "api", "bad_words", "claude_jailbreak_prompt", "claudeApiKey", "claudeModel", "generation_settings", "llm_prompt", "open_ai_jailbreak_prompt", "open_ai_mode",
    "open_ai_reverse_proxy", "openAIKey", "openAiModel", "proxy_global_prompt", "reverseProxyKey", "text_streaming",
];
pub struct Generate<'a> {
    /// NEW, ALTERNATIVE, CONTINUE, SUMMARY_FULL (mémoire vide) ou SUMMARY_LAST (la suite d'une mémoire).
    pub mode: &'a str,
    pub chat: &'a Value,
    pub messages: &'a [Value],
    pub profile: &'a Value,
    pub personas: &'a [Value],
    pub persona_id: Option<&'a str>,
    /// Déjà passé par with_model.
    pub config: &'a Value,
}
/// Objet JSON sans ses champs vides (undefined en JavaScript).
fn compact(pairs: Vec<(&str, Option<Value>)>) -> Value {
    Value::Object(pairs.into_iter().filter_map(|(k, v)| v.map(|v| (k.to_owned(), v))).collect::<Map<_, _>>())
}
fn some(value: &Value) -> Option<Value> {
    (!value.is_null()).then(|| value.clone())
}
fn full(value: &Value) -> Option<Value> {
    value.truthy().then(|| value.clone())
}
pub fn generate_body(g: &Generate) -> Result<Value, String> {
    let (chat, profile, config) = (g.chat, g.profile, g.config);
    let summary = g.mode.starts_with("SUMMARY");
    let after = if g.mode == "SUMMARY_LAST" { summed_until(chat) } else { 0 };
    let kept: Vec<Value> = g.messages.iter().filter(|m| m["is_main"].is_true() && (after == 0 || m["id"].num().is_some_and(|id| id as i64 > after))).cloned().collect();
    if summary && kept.is_empty() {
        return Err("Nothing new to summarize yet.".into());
    }
    let last_mine = kept.iter().rposition(|m| !m["is_bot"].is_true()).map_or(0, |i| i + 1);
    let premium = profile["entitlements"].items().iter().any(|e| e == "premium_chat");
    let limit = history_limit(config, premium);
    let merged = if summary { kept } else { merge_sides(if g.mode == "ALTERNATIVE" { &kept[..last_mine] } else { &kept }) };
    let history = if summary { trim_summary(&merged, limit) } else { trim_history(&merged, limit) };
    if history.is_empty() {
        return Err("The last message is too long for Janitor. Shorten it and try again.".into());
    }
    let persona = g.persona_id.and_then(|id| g.personas.iter().find(|p| p["id"] == id));
    let user_name = [persona.map_or(String::new(), |p| p["name"].text()), profile["name"].text(), profile["user_name"].text()].into_iter().find(|n| !n.is_empty()).unwrap_or_else(|| "{{user}}".into());
    let cut = limit * 7 / 10;
    let mine = || history.iter().filter(|m| !m["is_bot"].is_true());
    let mut used: Vec<(String, String)> = Vec::new();
    for m in mine() {
        if let Some(id) = persona_of(m) {
            let name = m["metadata"]["persona_name"].text();
            match used.iter_mut().find(|(k, _)| *k == id) {
                Some(entry) => entry.1 = name,
                None => used.push((id, name)),
            }
        }
    }
    let as_profile = used.is_empty() || mine().any(|m| persona_of(m).is_none());
    let mut profiles = Vec::new();
    if as_profile {
        profiles.push(compact(vec![("appearance", full(&profile["profile"])), ("id", some(&profile["id"])), ("name", some(&profile["name"])), ("type", Some(json!("profile"))), ("user_name", full(&profile["user_name"]))]));
    }
    for (id, name) in &used {
        profiles.push(match g.personas.iter().find(|p| p["id"] == id.as_str()) {
            Some(p) => compact(vec![("appearance", full(&p["appearance"])), ("id", Some(json!(id))), ("name", some(&p["name"])), ("pronouns", some(&p["pronouns"])), ("type", Some(json!("persona")))]),
            None => json!({ "id": id, "name": if name.is_empty() { "Unknown persona" } else { name }, "type": "persona" }),
        });
    }
    let messages: Vec<Value> = history.iter().enumerate().map(|(i, m)| {
        let bot = m["is_bot"].is_true();
        let text = if i == 0 { replace_all(re!(r"(?i)\{\{user\}\}"), m["message"].str(), |_| user_name.clone()) } else { m["message"].text() };
        compact(vec![
            ("character_id", bot.then(|| chat["character_id"].clone())), ("chat_id", m.get("chat_id").cloned()), ("created_at", m.get("created_at").cloned()), ("id", m.get("id").cloned()), ("is_bot", Some(json!(bot))), ("is_main", m.get("is_main").cloned()),
            ("message", Some(json!(text))), ("persona_id", if bot { None } else { persona_of(m).map(|p| json!(p)) }),
        ])
    }).collect();
    let mut user_config: Map<String, Value> = CONFIG_KEYS.iter().filter_map(|k| config.get(*k).map(|v| ((*k).to_owned(), v.clone()))).collect();
    if config["proxy_reasoning"]["protocol"].opt_text().is_some() {
        user_config.insert("proxy_reasoning".into(), config["proxy_reasoning"].clone());
    }
    user_config.insert("api".into(), some(&config["api"]).unwrap_or(json!("janitor")));
    user_config.insert("llm_prompt".into(), json!(js_slice(&config["llm_prompt"].text(), cut)));
    user_config.insert("janitor_router_enabled".into(), json!(false));
    Ok(compact(vec![
        ("chat", Some(compact(vec![
            ("character_id", chat.get("character_id").cloned()), ("conversation_locale", chat.get("conversation_locale").cloned()), ("id", chat.get("id").cloned()),
            ("persona_id", g.persona_id.map(|p| json!(p)).or_else(|| some(&chat["persona_id"]))), ("summary", Some(json!(js_slice(&chat["summary"].text(), cut)))), ("summary_chat_id", some(&chat["summary_chat_id"])), ("user_id", chat.get("user_id").cloned()),
        ]))),
        ("chatMessages", Some(json!(messages))),
        ("clientPlatform", Some(json!("web"))),
        ("forcedPromptGenerationCacheRefetch", Some(json!({ "character": false, "chat": false, "profile": false, "script": false }))),
        ("generateMode", Some(json!(g.mode))),
        ("generateType", Some(json!("CHAT"))),
        ("personas", persona.map(|p| json!([compact(vec![("appearance", p.get("appearance").cloned()), ("id", p.get("id").cloned()), ("name", p.get("name").cloned()), ("pronouns", some(&p["pronouns"])), ("user_id", profile.get("id").cloned())])]))),
        ("profile", Some(compact(vec![("id", profile.get("id").cloned()), ("name", profile.get("name").cloned()), ("user_appearance", if persona.is_some() { None } else { full(&profile["profile"]) }), ("user_name", full(&profile["user_name"]))]))),
        ("profiles", Some(json!(profiles))),
        ("userConfig", Some(Value::Object(user_config))),
        ("historyTrimmed", (!summary && history.len() < merged.len()).then(|| json!(true))),
        ("reportSummaryCoverage", summary.then(|| json!(true))),
    ]))
}

/// Accumule un flux SSE au format OpenAI, ou le texte brut du modèle de Janitor.
#[derive(Default)]
pub struct ReplyReader {
    plain: bool,
    buffer: String,
    content: String,
    reasoning: String,
    finish: Option<String>,
    error: Option<String>,
}
pub struct ReplyState {
    pub text: String,
    pub thinking: String,
    pub finish: Option<String>,
    pub error: Option<String>,
}
impl ReplyReader {
    pub fn new(plain: bool) -> Self {
        Self { plain, ..Self::default() }
    }
    pub fn push(&mut self, chunk: &str) {
        if self.plain {
            self.content.push_str(chunk);
            return;
        }
        self.buffer.push_str(chunk);
        while let Some(at) = self.buffer.find('\n') {
            let line: String = self.buffer.drain(..=at).collect();
            self.line(line.trim_end_matches(['\n', '\r']));
        }
    }
    /// Fin du flux : la dernière ligne n'a pas toujours de retour. Un proxy sans streaming répond en un seul JSON.
    pub fn end(&mut self) {
        let rest = std::mem::take(&mut self.buffer);
        if !rest.trim().is_empty() {
            self.line(&rest);
        }
    }
    fn line(&mut self, line: &str) {
        let data = match line.strip_prefix("data:") {
            Some(d) => d.trim(),
            None if line.trim().starts_with('{') => line.trim(),
            None => return,
        };
        let Ok(json) = serde_json::from_str::<Value>(data) else { return };
        if json["error"].truthy() {
            self.error = json["error"]["message"].opt_text().or_else(|| json["error"].opt_text()).or_else(|| Some("Unknown error".into()));
        }
        let Some(choice) = json["choices"].items().first() else { return };
        let part = if choice["delta"].is_null() { &choice["message"] } else { &choice["delta"] };
        self.content += &part["content"].text();
        self.reasoning += &part["reasoning_content"].opt_text().unwrap_or_else(|| part["reasoning"].text());
        if let Some(f) = choice["finish_reason"].opt_text() {
            self.finish = Some(f);
        }
    }
    /// La réflexion du modèle est montrée à part et n'est jamais enregistrée dans le chat.
    pub fn state(&self) -> ReplyState {
        let mut thinking = self.reasoning.clone();
        let mut text = String::with_capacity(self.content.len());
        let mut rest = self.content.as_str();
        while let Some(at) = rest.find("<think>") {
            text += &rest[..at];
            let inner = &rest[at + 7..];
            match inner.find("</think>") {
                Some(end) => {
                    thinking += &inner[..end];
                    rest = &inner[end + 8..];
                }
                None => {
                    thinking += inner;
                    rest = "";
                }
            }
        }
        text += rest;
        ReplyState { text: text.trim_start().to_owned(), thinking: thinking.trim().to_owned(), finish: self.finish.clone(), error: self.error.clone() }
    }
}
