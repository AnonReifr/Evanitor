//! Lectures de Janitor : adresses avec paramètres, chemins dans les réponses, et reconnaissance à partir de vraies réponses.
use serde_json::{Map, Value, json};
use tauri::Url;

use super::SHARED;
use crate::re;
use crate::util::{Js, encode, find_uuid, is_janitor_url, is_match, is_uuid, js_slice, number, opt_number, replace_all, to_list};

pub const OPS: [&str; 7] = ["profile", "myCharacters", "getCharacter", "analytics", "trending", "searchTag", "myLorebooks"];

pub fn label(op: &str) -> &'static str {
    SHARED["opSpecs"][op]["label"].as_str().unwrap_or("")
}
pub fn empty_endpoint(op: &str) -> Value {
    json!({ "op": op, "method": "GET", "url": "", "body": "", "root": "", "fields": {}, "values": {}, "validated": false })
}

/// « $.a.b » part de la racine, « a.b » de l'objet courant, « tags[].name » parcourt une liste.
/// Un chemin avec des accolades compose un texte. None = absent.
pub fn read_path(value: &Value, path: &str, root: &Value) -> Option<Value> {
    if path.is_empty() {
        return None;
    }
    if path.contains('{') {
        let mut empty = false;
        let text = replace_all(re!(r"\{([^{}]+)\}"), path, |c| {
            let part = read_path(value, &c[1], root).map(|v| v.text()).unwrap_or_default();
            empty |= part.is_empty();
            part
        });
        return (!empty).then(|| json!(text));
    }
    if path == "$" {
        return Some(root.clone());
    }
    let (from, rest) = path.strip_prefix("$.").map_or((value, path), |rest| (root, rest));
    let parts: Vec<&str> = rest.split('.').collect();
    step(from, &parts)
}
fn step(from: &Value, parts: &[&str]) -> Option<Value> {
    let Some((head, tail)) = parts.split_first() else { return Some(from.clone()) };
    if let Some(key) = head.strip_suffix("[]") {
        let list = if key.is_empty() { from } else { from.get(key)? };
        return list.as_array().map(|l| Value::Array(l.iter().map(|i| step(i, tail).unwrap_or(Value::Null)).collect()));
    }
    let next = match from {
        Value::Array(list) => list.get(head.parse::<usize>().ok()?)?,
        _ => from.get(*head)?,
    };
    step(next, tail)
}

pub fn fill_url(template: &str, params: &[(&str, &str)]) -> Result<String, String> {
    let mut missing = None;
    let url = replace_all(re!(r"\{(\w+)\}"), template, |c| match params.iter().find(|(k, _)| *k == &c[1]) {
        Some((_, v)) => encode(v),
        None => {
            missing.get_or_insert_with(|| c[1].to_owned());
            String::new()
        }
    });
    missing.map_or(Ok(url), |key| Err(format!("Parameter {{{key}}} is missing from the URL.")))
}
pub fn fill_body(template: &str, params: &[(&str, &str)]) -> String {
    replace_all(re!(r"\{(\w+)\}"), template, |c| params.iter().find(|(k, _)| *k == &c[1]).map_or_else(|| c[0].to_owned(), |(_, v)| {
        let quoted = json!(v).to_string();
        quoted[1..quoted.len() - 1].to_owned()
    }))
}

fn normalize(key: &str) -> String {
    key.to_lowercase().chars().filter(char::is_ascii_lowercase).collect()
}
fn leaves<'a>(value: &'a Value, prefix: &str, depth: u8, out: &mut Vec<(String, &'a Value)>) {
    let Some(map) = value.as_object().filter(|_| depth <= 3) else { return };
    for (key, child) in map {
        let path = if prefix.is_empty() { key.clone() } else { format!("{prefix}.{key}") };
        out.push((path.clone(), child));
        leaves(child, &path, depth + 1, out);
    }
}
fn find_list<'a>(value: &'a Value, prefix: &str, depth: u8) -> Option<(String, &'a Vec<Value>)> {
    if let Some(list) = value.as_array() {
        return list.first().is_some_and(|v| v.is_object() || v.is_array() || v.is_null()).then(|| (if prefix.is_empty() { "$".into() } else { prefix.to_owned() }, list));
    }
    let map = value.as_object().filter(|_| depth <= 3)?;
    let mut best: Option<(String, &Vec<Value>)> = None;
    for (key, child) in map {
        let found = find_list(child, &if prefix.is_empty() { key.clone() } else { format!("{prefix}.{key}") }, depth + 1);
        if let Some(f) = found && best.as_ref().is_none_or(|b| f.1.len() > b.1.len()) {
            best = Some(f);
        }
    }
    best
}
fn match_fields(op: &str, item: &Value, root: &Value) -> Map<String, Value> {
    let (mut local, mut global) = (Vec::new(), Vec::new());
    leaves(item, "", 0, &mut local);
    leaves(root, "", 0, &mut global);
    let compares = |p: &str| is_match(re!("(?i)previous|prior|compar"), p);
    let mut fields = Map::new();
    for field in SHARED["opSpecs"][op]["fields"].as_object().expect("fields").keys() {
        let outer = field == "total";
        for alias in SHARED["aliases"][field].items() {
            // Le chemin le plus court gagne, et jamais une période de comparaison.
            let list = if outer { &global } else { &local };
            let hit = list.iter().filter(|(p, _)| normalize(p.rsplit('.').next().unwrap_or("")) == alias.str())
                .min_by_key(|(p, _)| (compares(p), p.matches('.').count()));
            let Some((path, value)) = hit else { continue };
            let named = value.items().first().is_some_and(|v| v.as_object().is_some_and(|o| o.contains_key("name")));
            fields.insert(field.clone(), json!(format!("{}{path}{}", if outer { "$." } else { "" }, if named { "[].name" } else { "" })));
            break;
        }
    }
    fields
}
fn template_url(op: &str, raw: &str) -> Option<(String, Map<String, Value>)> {
    let url = Url::parse(raw).ok()?;
    let params = SHARED["opSpecs"][op]["params"].items();
    let has = |p: &str| params.iter().any(|v| v == p);
    let mut path = url.path().to_owned();
    if has("id") && let Some((at, id)) = find_uuid(&path) {
        path.replace_range(at..at + id.len(), "{id}");
    }
    let special = url.query_pairs().any(|(k, _)| k == "special_mode");
    let mut values = Map::new();
    let mut query = Vec::new();
    for (key, value) in url.query_pairs() {
        let k = normalize(&key);
        let mut out = encode(&value);
        if has("page") && k == "page" {
            out = "{page}".into();
        } else if has("tag") && (k.contains("tag") || k.contains("search")) && !value.is_empty() && !is_match(re!(r"^(true|false|\d+)$"), &value) {
            out = "{tag}".into();
        } else if has("id") && find_uuid(&value).is_some() {
            out = "{id}".into();
        } else if has("range") && if op == "trending" && special { k == "specialmode" } else { is_match(re!("range|period|sort|window|days|time"), &k) } {
            out = "{range}".into();
            if op == "analytics" && is_match(re!(r"^(\d+d|all)$"), &value) {
                // Valeurs de période du site lui-même : 7d, 30d, 90d, all.
                values.insert("7d".into(), json!("7d"));
                values.insert("all".into(), json!("all"));
            } else {
                let guess = if op == "trending" { if is_match(re!("24|day"), &value) { "24h" } else { "weekly" } } else if is_match(re!("7|week"), &value) { "7d" } else { "all" };
                values.insert(guess.into(), json!(value));
            }
        }
        query.push(format!("{}={out}", encode(&key)));
    }
    let origin = url.origin().ascii_serialization();
    Some((format!("{origin}{path}{}", if query.is_empty() { String::new() } else { format!("?{}", query.join("&")) }), values))
}
fn required(op: &str) -> Vec<&'static str> {
    SHARED["opSpecs"][op]["fields"].as_object().expect("fields").iter().filter(|(_, l)| l.str().ends_with('*')).map(|(k, _)| k.as_str()).collect()
}

/// Propose une correspondance par lecture à partir des requêtes enregistrées. Rien n'est validé ici.
pub fn suggest_endpoints(records: &[Value]) -> Vec<Value> {
    let mut best: Vec<Value> = Vec::new();
    for record in records.iter().filter(|r| r["method"] == "GET") {
        let payload: Value = serde_json::from_str(record["sample"].str()).unwrap_or(Value::Null);
        for (op, spec) in SHARED["opSpecs"].as_object().expect("ops") {
            let hint = fancy_regex::Regex::new(SHARED["urlHints"][op].str()).expect("hint");
            let raw = record["url"].str();
            if !is_match(&hint, raw) {
                continue;
            }
            let list = if spec["list"].is_true() { find_list(&payload, "", 0) } else { None };
            if spec["list"].is_true() && list.is_none() {
                continue;
            }
            let Some((url, values)) = template_url(op, raw) else { continue };
            let wants_id = spec["params"].items().iter().any(|p| p == "id");
            if (wants_id && !url.contains("{id}")) || (op == "searchTag" && !url.contains("{tag}")) {
                continue;
            }
            let (root, item) = list.map_or(("".to_owned(), &payload), |(path, items)| (path, &items[0]));
            let fields = match_fields(op, item, &payload);
            let missing = required(op).iter().filter(|k| !fields.contains_key(**k)).count() as i64;
            let strong = if Url::parse(raw).is_ok_and(|u| is_match(&hint, u.path())) { 2 } else { 0 };
            let score = fields.len() as i64 + strong - missing * 4;
            if score <= 0 {
                continue;
            }
            let mut config = empty_endpoint(op);
            for (key, value) in [("method", record["method"].clone()), ("url", json!(url)), ("root", json!(root)), ("fields", Value::Object(fields)), ("values", Value::Object(values.clone()))] {
                config[key] = value;
            }
            let made = json!({ "op": op, "recordId": record["id"], "config": config, "score": score });
            match best.iter_mut().find(|b| b["op"] == op.as_str()) {
                None => best.push(made),
                Some(previous) => {
                    let old = previous["config"]["values"].object();
                    if score > previous["score"].as_i64().unwrap_or(0) {
                        let mut all = old;
                        all.extend(values);
                        *previous = made;
                        previous["config"]["values"] = Value::Object(all);
                    } else {
                        let mut all = values;
                        all.extend(old);
                        previous["config"]["values"] = Value::Object(all);
                    }
                }
            }
        }
    }
    best
}

/// Lectures sûres : vues à la bonne étape, et dont la vraie réponse contient chaque champ indispensable.
pub fn auto_mappings(records: &[Value]) -> Vec<Value> {
    let mut best: Vec<Value> = Vec::new();
    for (step, ops) in SHARED["stepOps"].as_object().expect("steps") {
        let seen: Vec<Value> = records.iter().filter(|r| r["context"] == step.as_str() && r["method"] == "GET" && r["sample"].truthy() && r["status"].as_i64().is_none_or(|s| s < 300)).cloned().collect();
        for s in suggest_endpoints(&seen) {
            if !ops.items().contains(&s["op"]) {
                continue;
            }
            let sample = seen.iter().find(|r| r["id"] == s["recordId"]).and_then(|r| serde_json::from_str(r["sample"].str()).ok()).unwrap_or(Value::Null);
            if !complete(&s, &sample) {
                continue;
            }
            match best.iter_mut().find(|b| b["op"] == s["op"]) {
                Some(previous) if s["score"].as_i64() > previous["score"].as_i64() => *previous = s,
                Some(_) => {}
                None => best.push(s),
            }
        }
    }
    best
}
fn complete(suggestion: &Value, sample: &Value) -> bool {
    let items = extract(&suggestion["config"], sample);
    let Some(first) = items.first() else { return false };
    let needed = required(suggestion["op"].str());
    if needed.is_empty() {
        // Sans champ indispensable (Analytics), il faut au moins deux nombres lus.
        return first.as_object().is_some_and(|o| o.values().filter(|v| v.num().is_some()).count() >= 2);
    }
    needed.iter().all(|k| match &first[*k] {
        Value::Null => false,
        Value::String(s) => !s.is_empty(),
        Value::Array(a) => !a.is_empty(),
        _ => true,
    })
}

/// Éléments d'une réponse selon root, chacun lu avec les chemins de champs.
pub fn extract(config: &Value, response: &Value) -> Vec<Value> {
    let root = config["root"].str();
    let target = if root.is_empty() { Some(response.clone()) } else { read_path(response, root, response) };
    let items = match target {
        Some(Value::Array(list)) => list,
        Some(Value::Null) | None => vec![],
        Some(one) => vec![one],
    };
    items.iter().map(|item| Value::Object(config["fields"].as_object().into_iter().flatten().filter(|(_, p)| p.truthy())
        .filter_map(|(key, path)| read_path(item, path.str(), response).map(|v| (key.clone(), v))).collect())).collect()
}

/// Janitor renvoie souvent un simple nom de fichier pour les avatars.
pub fn janitor_image(value: &Value, bot: bool) -> Option<String> {
    let text = value.text().trim().to_owned();
    if text.starts_with("https://") {
        return is_janitor_url(&text).then_some(text);
    }
    is_match(re!(r"(?i)^[A-Za-z0-9_-]+\.(webp|png|jpe?g|gif|avif)$"), &text)
        .then(|| if bot { format!("https://ella.janitorai.com/bot-avatars/{text}?width=400") } else { format!("https://ella.janitorai.com/avatars/{text}?width=200") })
}
/// « 👩‍🦰 Female » → « Female » : le site préfixe ses tags d'un emoji.
pub fn clean_tag(name: &str) -> String {
    let solid = |c: char| !is_match(re!(r"[\p{L}\p{N}]"), c.encode_utf8(&mut [0; 4]));
    name.trim_matches(solid).to_owned()
}

/// Valeurs calculées comme sur la page Analytics du site quand Janitor ne donne que les compteurs.
pub fn analytics_values(item: &Value) -> Value {
    let num = |key: &str| item[key].num();
    let ratio = |a: Option<f64>, b: Option<f64>| Some(a? / b.filter(|b| *b > 0.0)?);
    let round = |v: f64| (v + 0.5).floor();
    let percent = |v: Option<f64>| v.map(|v| round(v * 1000.0) / 10.0);
    let skips = num("quickSkips");
    json!({
        "newChats": opt_number(num("newChats")),
        "pageViews": opt_number(num("pageViews")),
        "chatRate": opt_number(num("chatRate").or_else(|| percent(ratio(num("newChats"), num("pageViews"))))),
        "messagesPerChatter": opt_number(num("messagesPerChatter").or_else(|| ratio(num("messages"), num("uniqueChatters")).map(|v| round(v * 10.0) / 10.0))),
        "sessionSeconds": opt_number(num("sessionSeconds").or_else(|| ratio(num("chatMs"), num("chatSessions")).map(|v| round(v / 1000.0)))),
        "favorites": opt_number(num("favorites")),
        // Compteur brut et impressions : taux, comme sur le site.
        "quickSkips": opt_number(if num("impressions").is_some() && skips.is_some() { percent(ratio(skips, num("impressions"))) } else { skips }),
    })
}

/// Décoration d'un profil ; rien s'il n'est pas décoré : l'app montre alors sa propre page.
pub fn custom_of(profile: &Value) -> Value {
    let style = &profile["style"];
    let about = profile["about_me"].text();
    let css = style["custom_style"].text().trim().to_owned();
    let image = style["background_image"].text().trim().to_owned();
    let (color, text, effect) = (style["background_color"].text(), style["text_color"].text(), style["effect"].text());
    let decorated = [&css, &image, &effect, &color, &text].iter().any(|t| !t.is_empty())
        || is_match(re!(r"(?i)<style|<img|<div|<table|\sstyle\s*=|\sclass\s*=|!\["), &about);
    if !decorated {
        return Value::Null;
    }
    let src = if image.is_empty() || image.starts_with("https://") || image.contains('(') {
        image
    } else {
        format!("https://ella.janitorai.com/{}{}", if image.starts_with("/background-image") { "" } else { "background-image/" }, image.strip_prefix('/').unwrap_or(&image))
    };
    json!({
        "about": about, "css": css, "image": src, "opacity": number(style["background_opacity"].num().unwrap_or(10.0)), "blur": number(style["background_blur"].num().unwrap_or(0.0)),
        "color": color, "text": text, "effect": effect, "since": profile["created_at"].text()
    })
}

/// « apiKey », « openAIKey », « reverseProxyKey » : le profil Janitor contient les clés de mes proxys.
pub fn is_sensitive_key(key: &str) -> bool {
    is_match(re!("(?i)token|email|password|secret|authorization|phone|birth|(api|ai|proxy)[_-]?key"), key)
}
/// Réduit un JSON : 3 éléments par liste, textes coupés, clés sensibles masquées.
pub fn shrink(value: &Value, depth: u8) -> Value {
    match value {
        Value::String(s) if s.len() > 400 => {
            let cut = js_slice(s, 400);
            if cut.len() < s.len() { json!(format!("{cut}…")) } else { value.clone() }
        }
        Value::Array(_) | Value::Object(_) if depth > 8 => Value::Null,
        Value::Array(list) => Value::Array(list.iter().take(3).map(|v| shrink(v, depth + 1)).collect()),
        Value::Object(map) => Value::Object(map.iter().map(|(k, v)| (k.clone(), if is_sensitive_key(k) && v.is_string() { json!("[masked]") } else { shrink(v, depth + 1) })).collect()),
        _ => value.clone(),
    }
}
pub fn shrink_text(text: &str) -> String {
    match serde_json::from_str::<Value>(text) {
        Ok(v) => shrink(&v, 0).to_string(),
        Err(_) => if text.is_empty() { String::new() } else { "[non-JSON response]".into() },
    }
}
pub fn tags_of(value: &Value) -> Vec<String> {
    to_list(value).iter().map(|t| clean_tag(t)).filter(|t| !t.is_empty()).collect()
}
#[allow(dead_code)]
pub fn is_id(text: &str) -> bool {
    is_uuid(text)
}
