//! Analyse du compte : l'app fait une fois chaque lecture que le site fait lui-même, en GET seulement,
//! et ne garde que celles dont la vraie réponse contient les champs attendus. Aucune page ouverte, aucun clic.
use parking_lot::Mutex;
use serde_json::{Value, json};
use tokio::time::sleep;

use super::client::{Request, blocked_reason, request};
use super::ops::{list_endpoints, save_endpoint};
use super::protocol::API;
use super::traffic::{clear_records, record_read, records};
use crate::core::{changed, emit, notify};
use crate::error::{AppError, Res, fail};
use crate::rules::endpoints::{OPS, auto_mappings, extract, label};
use crate::settings;
use crate::store;
use crate::util::{Js, encode, now_iso, now_ms, parse_date, to_list};

/// À augmenter quand l'analyse apprend une étape : les installations existantes la relancent.
const VERSION: i64 = 4;
static STATE: Mutex<Option<Value>> = Mutex::new(None);

pub fn state() -> Value {
    let mut out = STATE.lock().clone().unwrap_or_else(|| json!({ "running": false, "step": "", "found": [], "missing": [], "message": "" }));
    out["lastRun"] = settings::flag("setupLastRun");
    out
}
fn publish(patch: Value) {
    let next = crate::util::merge(state(), patch);
    *STATE.lock() = Some(next);
    emit("setup", state());
}

/// Une lecture notée. Une réponse inattendue est ignorée ; un blocage ou une session expirée arrête tout.
async fn ask(step: &str, name: &str, path: &str, check: impl Fn(&Value) -> bool) -> Res<Value> {
    if let Some(reason) = blocked_reason() {
        return Err(AppError::new(reason, "BLOCKED"));
    }
    publish(json!({ "step": name }));
    let url = format!("{API}{path}");
    // Une place dans la file par lecture : un clic de ma part passe entre deux.
    match request(Request::get(name, &url)).await {
        Ok(answer) => {
            let json = answer.json.unwrap_or(Value::Null);
            if check(&json) {
                record_read(step, &url, answer.status, &answer.text)?;
            }
            Ok(json)
        }
        Err(error) if error.stops_all() || error.code == "NETWORK" => Err(error),
        Err(_) => Ok(Value::Null),
    }
}
async fn reads() -> Res<()> {
    let any = |_: &Value| true;
    ask("home", label("profile"), "/profiles/mine", any).await?;
    ask("trending", "Trending 24h", "/characters?page=1&language=en&sort=latest&mode=all&special_mode=trending24", any).await?;
    ask("trending", "Weekly Trending", "/characters?page=1&language=en&sort=latest&mode=all&special_mode=trending", any).await?;
    ask("myCharacters", label("myCharacters"), "/characters/v2/mine?page=1&language=en&privacyFilter=all&search=&sort=latest", any).await?;
    // Mes bots, tels que l'app vient de les reconnaître.
    let found = records()?;
    let mine = auto_mappings(&found).into_iter().find(|s| s["op"] == "myCharacters").map(|s| {
        let sample = found.iter().find(|r| r["id"] == s["recordId"]).and_then(|r| serde_json::from_str(r["sample"].str()).ok()).unwrap_or(Value::Null);
        extract(&s["config"], &sample)
    }).unwrap_or_default();
    if let Some(id) = mine.iter().find(|b| b["isPublic"].is_true()).or(mine.first()).and_then(|b| b["id"].opt_text()) {
        ask("bot", label("getCharacter"), &format!("/characters/{}", encode(&id)), any).await?;
        ask("analytics", label("analytics"), &format!("/characters/{}/analytics?timeRange=30d", encode(&id)), any).await?;
    }
    // N'importe quel tag convient, mais la réponse doit vraiment être filtrée.
    let tag = store::list_bots()?.iter().find_map(|b| to_list(&b["customTags"]).into_iter().next()).or_else(|| mine.first().and_then(|b| to_list(&b["customTags"]).into_iter().next())).unwrap_or_else(|| "romance".into());
    ask("search", label("searchTag"), &format!("/characters?page=1&mode=all&sort=popular&custom_tags%5B%5D={}", encode(&tag)), |json| {
        to_list(&json["data"][0]["custom_tags"]).iter().any(|t| t.to_lowercase() == tag.to_lowercase())
    }).await?;
    ask("lorebooks", label("myLorebooks"), "/script/mine", any).await?;
    Ok(())
}

/// Lance l'analyse, puis garde les lectures reconnues.
pub async fn run() -> Res<Value> {
    if state()["running"].is_true() {
        return fail("The account analysis is already running.");
    }
    publish(json!({ "running": true, "step": "Waiting for the queue", "message": "" }));
    let result = analyse().await;
    if let Err(error) = &result {
        publish(json!({ "running": false, "step": "", "message": error.message }));
    }
    result
}
async fn analyse() -> Res<Value> {
    clear_records()?;
    reads().await?;
    for found in auto_mappings(&records()?) {
        save_endpoint(&crate::util::merge(found["config"].clone(), json!({ "validated": true, "auto": true })))?;
    }
    let valid = valid_ops()?;
    let (found, missing): (Vec<&str>, Vec<&str>) = OPS.iter().partition(|op| valid.iter().any(|v| v == *op));
    settings::set_flag("setupLastRun", json!(now_iso()))?;
    settings::set_flag("setupVersion", json!(VERSION))?;
    changed(&["endpoints", "settings"]);
    let message = if missing.is_empty() {
        "Every read was recognised.".to_owned()
    } else {
        format!("Reads recognised: {} of {}. Not found: {}.", found.len(), OPS.len(), missing.iter().map(|op| label(op)).collect::<Vec<_>>().join(", "))
    };
    publish(json!({ "running": false, "step": "", "found": found, "missing": missing, "message": message }));
    Ok(state())
}
fn valid_ops() -> Res<Vec<String>> {
    Ok(list_endpoints()?.iter().filter(|e| e["validated"].is_true()).map(|e| e["op"].text()).collect())
}
fn last_run_older_than(ms: i64) -> bool {
    parse_date(settings::flag("setupLastRun").str()).is_none_or(|at| now_ms() - at > ms)
}
/// Une action a besoin d'une lecture inconnue : l'analyse part tout de suite, ou l'action attend celle qui tourne.
pub async fn learn() -> Res<()> {
    // Jamais connecté : rien ne part vers Janitor.
    if super::auth::state()["status"] == "disconnected" {
        return Err(AppError::new("Sign in to Janitor first.", "ENDPOINT"));
    }
    if state()["running"].is_true() {
        while state()["running"].is_true() {
            sleep(std::time::Duration::from_millis(200)).await;
        }
        return Ok(());
    }
    if last_run_older_than(5 * 60_000) { run().await.map(drop) } else { Ok(()) }
}
pub fn relearn_later() {
    if last_run_older_than(3_600_000) && !state()["running"].is_true() {
        tauri::async_runtime::spawn(run());
    }
}
/// Une fois connecté : analyse si une lecture manque (au plus une fois par jour) ou si cette version sait en reconnaître
/// de nouvelles, puis synchronisation de tout ce qui est validé.
pub async fn auto_check() {
    let valid = valid_ops().unwrap_or_default();
    let has = |op: &str| valid.iter().any(|v| v == op);
    let stale = last_run_older_than(86_400_000);
    let outdated = settings::flag("setupVersion").as_i64().unwrap_or(0) < VERSION;
    if outdated || (OPS.iter().any(|op| !has(op)) && (stale || !has("myCharacters"))) {
        match run().await {
            // Elle tourne seule : elle ne parle que s'il manque quelque chose.
            Ok(result) if result["missing"].items().is_empty() => {}
            Ok(result) => notify("warning", format!("Account analysed. {}", result["message"].str())),
            Err(error) if error.code == "BLOCKED" => return,
            Err(error) => notify("warning", format!("Account analysis interrupted. {error}")),
        }
    }
    super::ops::auto_sync().await;
}
