//! PixAI par son API officielle, avec ma clé : https://platform.pixai.art/en/docs
use std::collections::HashMap;
use std::path::PathBuf;

use serde_json::{Value, json};

use super::online::{self, Lost, Now, Sent, download, nearest, words_of};
use crate::error::{Res, app as fault, fail};
use crate::files::{cache_dir, hash};
use crate::re;
use crate::secrets;
use crate::util::{Js, encode, is_match, merge, new_id};

pub const KEY: &str = "pixaiKey";

fn base() -> String {
    #[cfg(feature = "e2e")]
    if let Ok(url) = std::env::var("JCS_PIXAI") {
        return url;
    }
    "https://api.pixai.art".into()
}
fn pictures() -> String {
    #[cfg(feature = "e2e")]
    if let Ok(url) = std::env::var("JCS_PIXAI") {
        return url;
    }
    "https://images-ng.pixai.art".into()
}

// ───────────── Demander ─────────────
async fn ask(key: Option<&str>, path: &str, body: Option<&Value>) -> Result<(u16, Value), Lost> {
    online::ask(format!("{}/v2/{path}", base()), key, body).await
}
/// Une clé refusée se reconnaît sans rien générer : PixAI répond 401, sinon 404 pour une image qui n'existe pas.
pub async fn check_key(key: &str) -> Res<String> {
    let key = key.trim();
    if key.len() < 16 || key.len() > 4096 || key.contains(char::is_whitespace) {
        return fail("That isn’t a PixAI key. Copy the key on PixAI, then click Paste key.");
    }
    match ask(Some(key), "task/1", None).await {
        Ok((401 | 403, _)) => fail("PixAI refused this key. Copy it again, or create a new one."),
        Ok((200 | 404, _)) => Ok(key.to_owned()),
        _ => fail("PixAI can’t be reached, so the key wasn’t checked. Try again."),
    }
}
/// Pourquoi PixAI refuse, dit simplement. Rien n'a été créé, donc rien n'est payé.
fn refusal(status: u16, answer: &Value) -> String {
    let said = answer["message"].text();
    match answer["code"].str() {
        "INSUFFICIENT_BALANCE" => "Not enough PixAI credits for this. Nothing was made.".into(),
        "LORA_NUM_EXCEEDED" => "Too many LoRA for your PixAI plan".into(),
        "NSFW_PROMPT_REJECTED" | "NSFW_PROMPTS_DETECTED" => format!("PixAI refused this prompt: {}", if said.is_empty() { "its content rules" } else { &said }),
        "NOT_FOUND" => "This model is no longer on PixAI. Pick another one.".into(),
        "REQUIRE_MEMBERSHIP" => "This needs a PixAI membership.".into(),
        _ if status == 429 => "PixAI asks to slow down. Nothing was made. Retry in a few minutes.".into(),
        _ if status >= 500 => "PixAI had a problem and made nothing. Retry in a moment.".into(),
        _ => {
            let issue = answer["data"]["issues"].items().first().map(|i| format!("{} ({})", i["message"].text(), i["path"].items().iter().map(Js::text).collect::<Vec<_>>().join(".")));
            format!("PixAI refused these settings: {}", issue.or_else(|| Some(said).filter(|s| !s.is_empty())).unwrap_or_else(|| format!("error {status}")))
        }
    }
}

// ───────────── Modèles et LoRA ─────────────
/// Les noms des familles sur PixAI, dits comme sur le site.
const TYPES: [(&str, &str); 5] = [("SDXL_MODEL", "SDXL"), ("SD_V1_MODEL", "SD 1.5"), ("MMDIT26A_MODEL", "Tsubaki.2"), ("MMDIT26B_MODEL", "Tsubaki.3"), ("DIT7B_MODEL", "Tsubaki")];
fn family(kind: &str) -> String {
    TYPES.iter().find(|t| t.0 == kind).map_or_else(|| kind.trim_end_matches("_MODEL").to_owned(), |t| t.1.to_owned())
}
fn kind_of(family: &str) -> String {
    TYPES.iter().find(|t| t.1 == family).map_or_else(|| format!("{family}_MODEL"), |t| t.0.to_owned())
}
/// Ceux que PixAI recommande dans sa documentation. Le numéro est celui de la version.
struct Known { id: &'static str, title: &'static str, kind: &'static str, thumb: &'static str, modes: &'static [&'static str], negative: bool }
const RECOMMENDED: [Known; 7] = [
    Known { id: "2084181602237314823", title: "Tsubaki 3.5", kind: "MMDIT26B_MODEL", thumb: "d898b8e8-fb4e-4452-bd98-947d132d57c1", modes: &["pro", "ultra"], negative: true },
    Known { id: "2088487252071792482", title: "Tsubaki 3.5 Flash", kind: "MMDIT26B_MODEL", thumb: "b34917f7-2e92-49c8-a43d-a8e1723253ef", modes: &[], negative: false },
    Known { id: "2024383379556065549", title: "Tsubaki.3", kind: "MMDIT26B_MODEL", thumb: "73248b29-56b3-4756-b277-5a4329fbb4d1", modes: &["pro", "ultra"], negative: true },
    Known { id: "2050048243034896798", title: "Tsubaki.3 Flash", kind: "MMDIT26B_MODEL", thumb: "be11b28d-1788-4cdf-a84a-008817206305", modes: &[], negative: false },
    Known { id: "1983308862240288769", title: "Tsubaki.2", kind: "MMDIT26A_MODEL", thumb: "2f37a8e3-1022-40c8-98a8-1dee2edd952d", modes: &["lite", "standard", "pro", "ultra"], negative: true },
    Known { id: "1861558740588989558", title: "Haruka v2", kind: "SDXL_MODEL", thumb: "3943b605-77e2-4e3a-8106-e0872b6bea18", modes: &[], negative: true },
    Known { id: "1954632828118619567", title: "Hoshino v2", kind: "SDXL_MODEL", thumb: "927abe4f-1418-4787-8047-5fafb385d42b", modes: &[], negative: true },
];
fn known(id: &str) -> Option<&'static Known> {
    RECOMMENDED.iter().find(|k| k.id == id)
}
/// Format, nom, largeur et hauteur à 1k, puis à 1.5k.
const FORMATS: [(&str, &str, [i64; 2], [i64; 2]); 11] = [
    ("3:4", "Portrait", [864, 1152], [1152, 1536]), ("1:1", "Square", [1024, 1024], [1536, 1536]), ("16:9", "Wide", [1280, 720], [1536, 864]),
    ("2:3", "Photo portrait", [848, 1280], [1024, 1536]), ("3:2", "Photo", [1280, 848], [1536, 1024]), ("4:3", "Standard", [1152, 864], [1536, 1152]),
    ("9:16", "Phone", [720, 1280], [864, 1536]), ("3:5", "Tall", [768, 1280], [912, 1536]), ("5:3", "Large", [1280, 768], [1536, 912]),
    ("1:3", "Very tall", [512, 1536], [512, 1536]), ("3:1", "Banner", [1536, 512], [1536, 512]),
];
/// Ceux de la page de PixAI, où d'autres ne se choisissent pas.
const PAGE_FORMATS: [&str; 7] = ["3:4", "1:1", "16:9", "3:5", "9:16", "4:3", "5:3"];
pub fn has_steps(model: &str) -> bool {
    known(model).is_some_and(|k| k.kind == "SDXL_MODEL")
}
pub fn page_ratio(own: &Value) -> &'static str {
    nearest(own, FORMATS.iter().filter(|f| PAGE_FORMATS.contains(&f.0)).map(|f| (f.0, f.2)))
}
/// Cette taille est-elle celle du format demandé ? PixAI arrondit un peu.
#[cfg(target_os = "linux")]
pub fn is_page_ratio(own: &Value, (width, height): (u32, u32)) -> bool {
    let ratio = page_ratio(own);
    FORMATS.iter().find(|f| f.0 == ratio).is_some_and(|f| (f64::from(width) / f64::from(height.max(1)) * f.2[1] as f64 / f.2[0] as f64 - 1.0).abs() < 0.04)
}
/// Sans clé, mes images se font sur la page de PixAI : ce que l'app sait y remplir. Les étapes et le CFG n'existent que pour les SDXL.
pub fn page_catalog() -> Value {
    let whole = catalog();
    let formats: Vec<&Value> = PAGE_FORMATS.iter().filter_map(|p| ["formats", "otherFormats"].iter().flat_map(|k| whole[*k].items()).find(|f| f["value"] == **p)).collect();
    let accepts = merge(whole["accepts"].clone(), json!({ "steps": true, "cfg": true }));
    let own = |k: &Known| json!({ "accepts": accepts, "samplers": [], "schedulers": [], "more": [], "limits": { "steps": [1, 50], "cfg": [1, 15] }, "family": family(k.kind), "ratios": [] });
    merge(whole.clone(), json!({
        "formats": formats[..3], "otherFormats": formats[3..], "more": [], "modes": {},
        "models": RECOMMENDED.iter().zip(whole["models"].items()).map(|(k, m)| if k.kind == "SDXL_MODEL" { merge(m.clone(), json!({ "best": { "steps": 28, "cfg": if k.title == "Hoshino v2" { 5.5 } else { 5.0 } } })) } else { m.clone() }).collect::<Vec<_>>(),
        "only": RECOMMENDED.iter().filter(|k| k.kind == "SDXL_MODEL").map(|k| (k.id, own(k))).collect::<HashMap<_, _>>(),
        "preset": { "model": RECOMMENDED[0].id, "format": "3:4", "loras": [], "steps": 28, "cfg": 5 }
    }))
}
/// La même forme que ce que rend ComfyUI.
pub fn catalog() -> Value {
    let formats: Vec<Value> = FORMATS.iter().map(|(ratio, label, size, _)| json!({ "value": ratio, "label": label, "ratio": ratio, "width": size[0], "height": size[1] })).collect();
    json!({
        "flow": "pixai", "name": "PixAI", "engine": "pixai", "mode": "text", "missing": [], "absent": [], "samplers": [], "schedulers": [], "loras": [], "embeddings": [], "qualityTags": "", "warnings": {},
        "models": RECOMMENDED.iter().map(|k| json!({ "name": k.id, "title": k.title, "family": family(k.kind), "thumb": format!("jcs://pixai/{}", k.thumb) })).collect::<Vec<_>>(),
        "formats": formats[..3], "otherFormats": formats[3..],
        "more": [{ "key": "size", "label": "Resolution", "value": "1k", "options": ["1k", "1.5k"] }],
        "modes": RECOMMENDED.iter().map(|k| (k.id, k.modes)).collect::<HashMap<_, _>>(),
        "noNegative": RECOMMENDED.iter().filter(|k| !k.negative).map(|k| k.id).collect::<Vec<_>>(),
        "accepts": { "loras": true, "negative": true, "steps": false, "cfg": false, "seed": true, "size": true, "image": false, "denoise": false },
        "preset": { "model": RECOMMENDED[0].id, "format": "3:4", "loras": [] }
    })
}
/// Le catalogue public de PixAI. what : « model » ou « lora » ; pour une LoRA, seulement celles faites pour cette famille.
pub async fn search(what: &str, words: &str, base_family: &str, offset: i64) -> Res<Value> {
    let lora = what == "lora";
    let mut path = format!("generation-model/search?usageType={}&size=30&offset={}", if lora { "LORA" } else { "MODEL" }, offset.clamp(0, 10_000));
    let words: String = words.trim().chars().take(200).collect();
    if !words.is_empty() {
        path += &format!("&keyword={}", encode(&words));
    }
    if lora && !base_family.is_empty() && base_family != "Unknown" {
        path += &format!("&loraBaseModelTypes={}", encode(&kind_of(base_family)));
    }
    // Avec ma clé, PixAI applique les réglages de contenu de mon compte ; sans elle, un filtre plus strict.
    let key = secrets::get(KEY).await?;
    let mut found = ask(key.as_deref(), &path, None).await;
    if key.is_some() && matches!(found, Ok((401, _))) {
        found = ask(None, &path, None).await;
    }
    let (status, answer) = found.map_err(|_| fault("PixAI can’t be reached. Check your connection."))?;
    if status != 200 {
        return fail(format!("PixAI didn’t answer the search ({status}). Try again."));
    }
    let files: Vec<Value> = answer["data"].items().iter().filter_map(|m| {
        let kind = m["type"].str();
        let id = m["latestAvailableVersionId"].opt_text()?;
        if !is_match(re!(r"^\d{1,24}$"), &id) || (!lora && (!kind.ends_with("_MODEL") || kind == "VIDEO_MODEL")) {
            return None;
        }
        let of = if lora { m["loraBaseModelTypes"].items().iter().map(|t| family(t.str())).find(|f| base_family.is_empty() || f == base_family).or_else(|| m["loraBaseModelTypes"][0].opt_text().map(|t| family(&t))).unwrap_or_else(|| "Unknown".into()) } else { family(kind) };
        // Une image que PixAI cacherait à cette personne reste cachée ici.
        let thumb = m["media"]["thumbnailUrl"].str().rsplit('/').next().filter(|n| m["flag"]["shouldBlur"] != true && is_uuid(n)).map(|n| format!("jcs://pixai/{n}"));
        Some(json!({ "name": id, "title": m["title"].text().trim(), "family": of, "thumb": thumb }))
    }).collect();
    Ok(json!({ "files": files, "more": answer["hasMore"] == true }))
}
fn is_uuid(name: &str) -> bool {
    is_match(re!(r"^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$"), name)
}
/// La miniature d'un modèle, gardée une fois vue. Appelée hors des fils de l'interface.
pub fn thumb(name: &str) -> Option<PathBuf> {
    if !is_uuid(name) {
        return None;
    }
    let path = cache_dir().join(hash(&format!("pixai|{name}")));
    if !path.is_file() {
        let bytes = tauri::async_runtime::block_on(download(&format!("{}/images/thumb/{name}", pictures()))).ok()?;
        std::fs::create_dir_all(cache_dir()).ok()?;
        let part = path.with_extension(new_id());
        std::fs::write(&part, bytes).ok()?;
        std::fs::rename(&part, &path).ok()?;
    }
    Some(path)
}
// ───────────── Envoyer ─────────────
/// Combien d'images par tâche : PixAI en fait 1 ou 4 à la fois.
pub fn batches(count: i64) -> Vec<i64> {
    (0..count / 4).map(|_| 4).chain((0..count % 4).map(|_| 1)).collect()
}
fn ratio_of(own: &Value) -> &'static str {
    nearest(own, FORMATS.iter().map(|f| (f.0, f.2)))
}
fn body(own: &Value, count: usize) -> Value {
    let model = own["model"].text();
    let mut out = json!({
        "modelVersionId": model, "prompt": words_of(own), "aspectRatio": ratio_of(own), "size": if own["more"]["size"] == "1.5k" { "1.5k" } else { "1k" },
        "batchSize": if count == 4 { 4 } else { 1 },
        // Mon prompt part tel quel ; l'aide de PixAI le réécrit, et se paie.
        "promptHelper": "disable"
    });
    let negative = own["negative"].str().trim();
    if !negative.is_empty() && known(&model).is_none_or(|k| k.negative) {
        out["negativePrompt"] = json!(negative);
    }
    if let Some(seed) = own["seed"].as_i64().filter(|s| *s >= 0) {
        out["seed"] = json!(seed);
    }
    let loras: Vec<Value> = own["loras"].items().iter().filter(|l| l["on"] != false).map(|l| json!({ "modelId": l["name"], "weight": (l["strength"].num().unwrap_or(1.0).clamp(0.0, 1.0) * 100.0).round() / 100.0 })).collect();
    if !loras.is_empty() {
        out["loras"] = json!(loras);
    }
    // Seuls les modèles Tsubaki ont des modes.
    if known(&model).is_some_and(|k| k.modes.iter().any(|m| own["more"]["mode"] == *m)) {
        out["mode"] = own["more"]["mode"].clone();
    }
    out
}
pub async fn send(key: &str, own: &Value, count: usize) -> Sent {
    match ask(Some(key), "image/create", Some(&body(own, count))).await {
        Ok((200..=299, task)) if task["id"].opt_text().is_some() => Sent::Made(task["id"].text(), None),
        Ok((401, _)) => Sent::BadKey,
        Ok((403, answer)) if answer["code"] == "WAITING_NUM_EXCEEDED" => Sent::Full("PixAI already has 10 images waiting. This one goes next.".into()),
        // Un relais en panne ne dit pas si PixAI a reçu la demande ; PixAI lui-même, si.
        Ok((status, answer)) if (300..500).contains(&status) && status != 408 || status >= 500 && !answer["code"].is_null() => Sent::Refused(refusal(status, &answer)),
        Err(Lost::Before) => Sent::Refused("PixAI can’t be reached. Nothing was sent. Check your connection, then retry.".into()),
        // Une réponse illisible, ou aucune.
        Ok(_) | Err(Lost::After) => Sent::Unsure,
    }
}
pub async fn look(key: &str, task: &str) -> Now {
    let Ok((status, answer)) = ask(Some(key), &format!("task/{}", encode(task)), None).await else { return Now::Silent };
    match (status, answer["status"].str()) {
        (401, _) => Now::BadKey,
        (404, _) => Now::Missing,
        (200, "completed") => {
            let time = |k: &str| answer[k].str().parse::<jiff::Timestamp>().ok().map(|t| t.as_millisecond());
            let urls: Vec<Option<String>> = answer["outputs"]["mediaUrls"].items().iter().map(Js::opt_text).collect();
            Now::Done {
                seconds: time("startedAt").zip(time("endAt")).map(|(a, b)| (b - a) as f64 / 1000.0).filter(|s| *s > 0.0),
                credits: answer["paidQuota"].num().map(|n| (n / answer["outputs"]["mediaIds"].items().len().max(1) as f64).round()),
                // Au-delà de 2^53, JavaScript perdrait des chiffres : mieux vaut ne rien dire.
                seed: answer["outputs"]["seed"].text().parse::<i64>().ok().filter(|s| (0..1 << 53).contains(s)),
                urls,
            }
        }
        (200, "failed" | "cancelled") => {
            let why = answer["taskStatusMsgI18n"]["defaultMessage"].opt_text().unwrap_or_else(|| "it gave no reason".into());
            Now::Failed(format!("PixAI couldn’t make this image: {why}. A failed image is refunded."))
        }
        (200, "running") => Now::Running,
        (200, _) => Now::Waiting,
        _ => Now::Silent,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn asks_for_one_or_four() {
        assert_eq!(batches(1), [1]);
        assert_eq!(batches(3), [1, 1, 1]);
        assert_eq!(batches(4), [4]);
        assert_eq!(batches(9), [4, 4, 1]);
    }
    #[test]
    fn writes_only_what_the_model_takes() {
        let own = json!({ "model": "2024383379556065549", "prompt": " a lighthouse ", "tags": "best quality", "negative": "blurry", "format": "16:9", "seed": 7, "more": { "size": "1.5k", "mode": "ultra" },
            "loras": [{ "name": "11", "strength": 1.4, "on": true }, { "name": "12", "strength": 0.5, "on": false }] });
        assert_eq!(body(&own, 4), json!({ "modelVersionId": "2024383379556065549", "prompt": "best quality,\na lighthouse", "aspectRatio": "16:9", "size": "1.5k", "batchSize": 4, "promptHelper": "disable", "negativePrompt": "blurry", "seed": 7, "loras": [{ "modelId": "11", "weight": 1.0 }], "mode": "ultra" }));
        // Haruka est un SDXL : pas de mode. Les Flash : pas de negative. Sans seed : PixAI la tire.
        let other = body(&merge(own.clone(), json!({ "model": "1861558740588989558", "seed": null })), 1);
        assert!(other["mode"].is_null() && other["seed"].is_null() && other["negativePrompt"] == "blurry" && other["batchSize"] == 1);
        assert!(body(&merge(own, json!({ "model": "2050048243034896798" })), 1)["negativePrompt"].is_null());
    }
    #[test]
    fn picks_the_nearest_format() {
        assert_eq!(ratio_of(&json!({ "format": "custom", "width": 968, "height": 1296 })), "3:4");
        assert_eq!(ratio_of(&json!({ "format": "custom", "width": 1456, "height": 816 })), "16:9");
        assert_eq!(ratio_of(&json!({ "format": "3:1" })), "3:1");
    }
    #[test]
    fn knows_what_the_page_takes() {
        let c = page_catalog();
        assert_eq!(c["formats"].items().len() + c["otherFormats"].items().len(), PAGE_FORMATS.len());
        assert!(c["only"]["1861558740588989558"]["accepts"]["steps"] == true && c["accepts"]["steps"] == false && c["only"].as_object().is_some_and(|o| o.len() == 2));
        assert_eq!(page_ratio(&json!({ "format": "3:1" })), "3:4");
        let own = json!({ "format": "3:4" });
        assert!(is_page_ratio(&own, (768, 1024)) && !is_page_ratio(&own, (768, 1280)));
    }
    #[test]
    fn explains_refusals() {
        assert_eq!(refusal(403, &json!({ "code": "LORA_NUM_EXCEEDED" })), "Too many LoRA for your PixAI plan");
        assert!(refusal(400, &json!({ "code": "BAD_REQUEST", "message": "Input validation failed", "data": { "issues": [{ "path": ["loras"], "message": "Too big" }] } })).ends_with("Too big (loras)"));
        assert!(refusal(401, &json!({ "code": 40100001, "message": "invalid token" })).contains("invalid token"));
    }
}
