//! Tensor.Art par son API officielle « openworks », celle de son Agent Skill : https://github.com/Tensor-Art/tensorart-skills
//! Chaque outil attend ses entrées dans un ordre fixe. Cet ordre est écrit ici, et leur liste publique le confirme à chaque lecture :
//! un outil qu'ils changent disparaît, au lieu de partir de travers.
//! Rien n'est payé sans que son prix ait été vu : plus cher que prévu, la demande revient me le dire (`Sent::Asks`).
use std::sync::Arc;

use parking_lot::Mutex;
use serde_json::{Map, Value, json};

use super::online::{Lost, Now, Sent, answer_of, nearest, words_of};
use crate::error::{Res, app as fault, fail};
use crate::files::hash;
use crate::net;
use crate::re;
use crate::secrets;
use crate::util::{Js, heavy, is_match, js_slice, merge, new_id, now_ms, squash};

pub const KEY: &str = "tensorAccessKey";
/// Le jeton et la session des deux anciennes façons : ils partent dès qu'une clé d'aujourd'hui marche.
pub const OLD: [&str; 2] = ["tensorKey", "tensorSession"];
/// Les seeds tiennent sur 32 bits, comme sur leur site.
const SEEDS: u64 = 1 << 32;
const GONE: &str = "Tensor.Art can’t be reached. Nothing was sent. Check your connection, then retry.";

// ───────────── Les outils ─────────────
/// Une entrée d'un outil. Pixels : « 16:9-921600 » ; Shape : 1, 2 ou 3.
#[derive(Clone, Copy, PartialEq, Debug)]
enum In { Prompt, Checkpoint, Width, Height, Count, Ratio, Size, Pixels, Shape, Seconds, File, Image, Images, Frames, Options }
use In::{Checkpoint, Count, File, Frames, Height, Image, Images, Options, Pixels, Prompt, Ratio, Seconds, Shape, Size, Width};
impl In {
    fn kind(self) -> &'static str {
        match self {
            Prompt | Checkpoint | Ratio | Size | Pixels | Shape | Seconds => "STRING",
            Width | Height | Count => "INTEGER",
            File => "FILE",
            Images => "ARRAY",
            Image | Frames | Options => "OBJECT",
        }
    }
    fn is_image(self) -> bool {
        matches!(self, File | Image | Images | Frames)
    }
}
/// Un choix de plus : réglage, nom, valeur de départ, valeurs.
type More = (&'static str, &'static str, &'static str, &'static [&'static str]);
struct Tool {
    /// Son nom chez eux.
    id: &'static str,
    /// Son nom dans mes réglages : une vidéo a deux outils, avec et sans image de départ, pour un seul modèle.
    model: &'static str,
    title: &'static str,
    mode: &'static str,
    takes: &'static [In],
    ratios: &'static [&'static str],
    more: &'static [More],
    /// Leur accord sur le prix doit partir avec la demande. Aux autres outils, il se demande quand même, s'ils savent répondre.
    quote: bool,
    /// L'image à garder, quand il en rend plusieurs.
    pick: usize,
}
const fn tool(mode: &'static str, id: &'static str, title: &'static str, takes: &'static [In]) -> Tool {
    Tool { id, model: id, title, mode, takes, ratios: &[], more: &[], quote: false, pick: 0 }
}
const SECONDS_H3: More = ("seconds", "Seconds", "8", &["4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15"]);
const SECONDS_LTX: More = ("seconds", "Seconds", "5", &["3", "4", "5", "6", "7", "8", "9", "10"]);
const SECONDS_WAN: More = ("seconds", "Seconds", "5", &["2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15"]);
const H3: &[More] = &[("resolution", "Resolution", "480p", &["480p", "768p", "1080p"]), SECONDS_H3, ("mode", "Speed", "NORMAL", &["NORMAL", "FAST", "PIKA_FLEX"])];
const LTX: &[More] = &[("resolution", "Resolution", "480P", &["480P", "720P"]), SECONDS_LTX];
const WAN27: &[More] = &[("resolution", "Resolution", "720P", &["720P", "1080P"]), SECONDS_WAN];
const WAN22: &[More] = &[("seconds", "Seconds", "5", &["3", "4", "5"])];
const K2: &[More] = &[("size", "Resolution", "1K", &["1K", "2K"])];
const K4: &[More] = &[("size", "Resolution", "1K", &["1K", "2K", "4K"])];
const MP: &[More] = &[("resolution", "Resolution", "1MP", &["1MP", "2MP", "4MP"])];
const THREE: &[&str] = &["9:16", "16:9", "1:1"];
const FIVE: &[&str] = &["16:9", "4:3", "1:1", "9:16", "3:4"];
const TOOLS: [Tool; 32] = [
    tool("text", "text2image_krea_2", "Krea 2 Quick", &[Prompt, Width, Height, Options]),
    tool("text", "photoreal_studio_z_image", "Z-Image Quick", &[Prompt, Width, Height, Count, Options]),
    tool("text", "text2image_qwen_image_21_turbo", "Qwen Image 2.1 Turbo", &[Prompt, Width, Height, Options]),
    tool("text", "oc_character_illustration", "OC Illustration", &[Prompt, Width, Height, Count, Options]),
    tool("text", "text2image_qwen_image_21", "Qwen Image 2.1", &[Prompt, Width, Height, Options]),
    tool("text", "text2image_moss_image_sft", "MOSS Image", &[Prompt, Width, Height, Options]),
    tool("text", "text2image_minimax_h3_image", "MiniMax H3 Image", &[Prompt, Width, Height]),
    Tool { more: K2, ..tool("text", "strong_text2image_wan27", "Wan 2.7", &[Prompt, Size, Ratio]) },
    Tool { more: K4, ..tool("text", "strong_text2image_nano_banana2", "Nano Banana 2", &[Prompt, Size, Ratio]) },
    Tool { quote: true, model: "", ..tool("text", "community_text2image", "", &[Prompt, Checkpoint, Options]) },
    Tool { quote: true, model: "", ..tool("image", "community_img2img", "", &[Prompt, Checkpoint, Image, Options]) },
    Tool { quote: true, more: MP, ..tool("edit", "image_edit_qwen_image_21_turbo", "Qwen Edit Turbo", &[Prompt, Images, Options]) },
    Tool { quote: true, more: MP, ..tool("edit", "image_edit_qwen_image_21", "Qwen Edit", &[Prompt, Images, Options]) },
    Tool { more: K2, ..tool("edit", "smart_edit_wan27", "Wan 2.7 Edit", &[Prompt, Ratio, Size, Images]) },
    Tool { more: K2, ..tool("edit", "smart_edit_wan27_pro", "Wan 2.7 Pro Edit", &[Prompt, Ratio, Size, Images]) },
    Tool { more: K4, ..tool("edit", "smart_edit_nano_banana2", "Nano Banana 2 Edit", &[Prompt, Ratio, Size, Images]) },
    // D'abord le masque, puis la découpe.
    Tool { pick: 1, ..tool("edit", "background_remover", "Remove background", &[File]) },
    tool("edit", "image_upscaler", "Upscale", &[File]),
    tool("edit", "three_view_flux_kontext", "Three views", &[File]),
    tool("edit", "old_photo_restore", "Restore a photo", &[File]),
    // D'abord une comparaison, puis l'image.
    Tool { pick: 1, ..tool("edit", "watermark_remove", "Remove watermark", &[File]) },
    Tool { model: "minimax_h3", quote: true, more: H3, ..tool("video", "text2video_minimax_h3", "MiniMax H3", &[Prompt, Options]) },
    Tool { model: "minimax_h3", quote: true, more: H3, ..tool("video", "image2video_minimax_h3", "MiniMax H3", &[Prompt, Frames, Options]) },
    Tool { model: "ltx23", ratios: THREE, more: LTX, ..tool("video", "text2video_ltx23", "LTX 2.3", &[Prompt, Pixels, Seconds]) },
    Tool { model: "ltx23", ratios: THREE, more: LTX, ..tool("video", "image2video_ltx23", "LTX 2.3", &[Prompt, File, Pixels, Seconds]) },
    Tool { model: "wan22", ratios: THREE, more: WAN22, ..tool("video", "text2video_wan22", "Wan 2.2", &[Prompt, Seconds, Pixels]) },
    Tool { model: "wan22", ratios: THREE, more: WAN22, ..tool("video", "image2video_wan22", "Wan 2.2", &[Prompt, File, Seconds]) },
    Tool { ratios: THREE, ..tool("video", "live_wallpaper", "Live wallpaper", &[File, Shape]) },
    Tool { model: "wan27", ratios: FIVE, more: WAN27, ..tool("video", "text2video_wan27", "Wan 2.7", &[Prompt, Ratio, Size, Seconds]) },
    Tool { model: "wan27", ratios: FIVE, more: WAN27, ..tool("video", "image2video_wan27", "Wan 2.7", &[Prompt, Size, Seconds, Images]) },
    Tool { more: &[("seconds", "Seconds", "5", &["5", "10"])], ..tool("video", "image2video_wan25", "Wan 2.5", &[Prompt, File, Seconds]) },
    // Le même outil que « text », pour le prix d'une image de départ : il ne demande pas de l'envoyer.
    Tool { quote: true, model: "", ..tool("price", "community_text2image", "", &[Prompt, Checkpoint, Options]) },
];
/// Des modèles de leur communauté déjà dans la liste, avec les réglages que dit leur page : numéro, nom, famille, étapes, CFG, sampler.
/// Eux seuls prennent des LoRA, des étapes et un CFG ; leurs outils tout prêts, non.
const STARTERS: [(&str, &str, &str, i64, f64, &str); 9] = [
    (WAI, "WAI Illustrious", "Illustrious", 25, 6.0, "default"),
    ("1003360262834670526", "WAI Anima", "Anima", 25, 4.5, "default"),
    ("998619401697644790", "Anima", "Anima", 30, 5.0, "default"),
    ("1015578945501842388", "Krea 2 Turbo", "Krea 2", 8, 1.0, "default"),
    ("905201927053161174", "Hoseki LustrousMix", "Illustrious", 25, 6.0, "default"),
    ("920175806544639931", "Nova Anime XL", "Illustrious", 25, 5.0, "default"),
    ("809953668913885914", "NoobAI-XL V-Pred", "NoobAI", 28, 4.5, "euler"),
    ("714585990280309972", "Pony Diffusion V6 XL", "Pony", 25, 7.0, "default"),
    ("936101665537308499", "Z-Image Turbo", "Z-Image", 9, 1.0, "default"),
];
const WAI: &str = "990778216270553015";
/// Format, nom, taille en SDXL et proches, en SD 1.5, et celle de leurs outils : multiples de 32, jamais sous un million de pixels.
type Sides = [i64; 2];
const FORMATS: [(&str, &str, Sides, Sides, Sides); 7] = [
    ("3:4", "Portrait", [896, 1152], [768, 1024], [896, 1184]), ("1:1", "Square", [1024, 1024], [768, 768], [1024, 1024]), ("16:9", "Wide", [1344, 768], [1024, 576], [1376, 768]),
    ("2:3", "Photo portrait", [832, 1216], [640, 960], [832, 1280]), ("3:2", "Photo", [1216, 832], [960, 640], [1280, 832]), ("4:3", "Standard", [1152, 896], [1024, 768], [1184, 896]), ("9:16", "Phone", [768, 1344], [576, 1024], [768, 1376]),
];
/// Workflow, nom et mode : un mode de Create chacun.
pub const FLOWS: [(&str, &str, &str); 4] = [("tensor", "Tensor.Art", "text"), ("tensor-image", "Tensor.Art Img2Img", "image"), ("tensor-edit", "Tensor.Art Edit", "edit"), ("tensor-video", "Tensor.Art Video", "video")];
fn mode_of(flow: &str) -> &'static str {
    FLOWS.iter().find(|f| f.0 == flow).map_or("text", |f| f.2)
}
fn is_number(name: &str) -> bool {
    is_match(re!(r"^\d{6,24}$"), name)
}
/// L'outil que veulent ces réglages. Un numéro est un modèle de leur communauté.
fn tool_for(own: &Value) -> Option<&'static Tool> {
    let (mode, model, image) = (mode_of(own["flow"].str()), own["model"].str(), !own["image"].str().is_empty());
    let mut fits = TOOLS.iter().filter(|t| t.mode == mode && (if t.model.is_empty() { is_number(model) } else { t.model == model }));
    let first = fits.next()?;
    let from_image = |t: &Tool| t.takes.iter().any(|i| i.is_image());
    if from_image(first) == image { Some(first) } else { fits.find(|t| from_image(t) == image).or(Some(first)) }
}

// ───────────── Leur API ─────────────
fn base() -> String {
    #[cfg(feature = "e2e")]
    if let Ok(url) = std::env::var("JCS_TENSOR") {
        return url;
    }
    "https://openapi.tensor.art/openworks/v1".into()
}
async fn post(path: &str, key: Option<&str>, body: &Value) -> Result<(u16, Value), Lost> {
    let mut request = net::STRICT.post(format!("{}/{path}", base())).header("content-type", "application/json").header("accept", "application/json").body(body.to_string());
    if let Some(key) = key {
        request = request.header("Echo-Access-Key", key);
    }
    answer_of(request).await
}
fn is_ok(status: u16, answer: &Value) -> bool {
    status == 200 && answer["code"].text() == "0"
}
/// Leur vraie réponse à une mauvaise clé : 401, avec le code 16.
fn bad_key(status: u16, answer: &Value) -> bool {
    status == 401 || answer["code"].text() == "16"
}
/// Leur liste d'outils, publique : ni clé ni crédits.
static LIST: Mutex<Option<(i64, Arc<Value>)>> = Mutex::new(None);
async fn list() -> Res<Arc<Value>> {
    let known = LIST.lock().clone();
    if let Some((_, tools)) = known.as_ref().filter(|(at, _)| now_ms() - at < 10 * 60_000) {
        return Ok(tools.clone());
    }
    match post("tool/list", None, &json!({})).await {
        Ok((status, mut answer)) if is_ok(status, &answer) && !answer["data"]["tools"].items().is_empty() => {
            let tools = Arc::new(answer["data"]["tools"].take());
            *LIST.lock() = Some((now_ms(), tools.clone()));
            Ok(tools)
        }
        _ => known.map(|(_, tools)| tools).ok_or_else(|| fault("Tensor.Art can’t be reached. Check your connection.")),
    }
}
/// Cet outil dans leur liste, seulement s'il attend toujours les mêmes entrées.
fn live<'a>(list: &'a Value, tool: &Tool) -> Option<&'a Value> {
    list.items().iter().find(|t| t["name"] == tool.id).filter(|t| t["inputs"].items().iter().map(|i| i["type"].str()).eq(tool.takes.iter().map(|i| i.kind())))
}
/// Les réglages qu'accepte son dernier champ, « options ».
fn options(live: &Value) -> &Value {
    static NONE: Value = Value::Null;
    live["inputs"].items().last().filter(|i| i["type"] == "OBJECT").map_or(&NONE, |i| &i["schema"]["properties"])
}

// ───────────── Clé ─────────────
/// Une clé telle que leur page la montre, entière.
pub fn is_key(text: &str) -> bool {
    is_match(re!(r"^ak_tensor[A-Za-z0-9_-]{12,200}$"), text)
}
/// Vérifie une clé en demandant une tâche qui n'existe pas : rien n'est généré ni payé.
pub async fn check_key(pasted: &str) -> Res<String> {
    let key = pasted.trim();
    if !is_key(key) {
        return fail("That isn’t a Tensor.Art access key: it starts with “ak_tensor”. Copy it on Tensor.Art, then click Paste key.");
    }
    match post("task/query", Some(key), &json!({ "taskIds": ["1"] })).await {
        Ok((status, answer)) if bad_key(status, &answer) => fail("Tensor.Art refused this key. Copy it again, or create a new one."),
        Ok((200 | 400 | 404, answer)) if !answer.is_null() => Ok(key.to_owned()),
        Ok((403, answer)) => fail(format!("Tensor.Art doesn’t let this account use its API: {}", said(403, &answer))),
        _ => fail("Tensor.Art can’t be reached, so the key wasn’t checked. Try again."),
    }
}

// ───────────── Ce qu'ils proposent ─────────────
fn credits(n: f64) -> String {
    let n = (n * 100.0).round() / 100.0;
    format!("{n} credit{}", if n == 1.0 { "" } else { "s" })
}
/// « default » d'abord : le réglage que l'auteur du modèle recommande.
fn choices(list: &Value) -> Vec<Value> {
    if list.items().is_empty() { Vec::new() } else { std::iter::once(json!("default")).chain(list.items().iter().cloned()).collect() }
}
/// La famille des LoRA que prend un outil tout prêt.
fn lora_family(model: &str) -> Value {
    if model.starts_with("image_edit_qwen") { json!("Qwen-Image") } else if model == "minimax_h3" { json!("MiniMax H3") } else { Value::Null }
}
/// Ce qu'accepte un outil, dans les mots de l'interface.
fn abilities(tool: &Tool, live: &Value) -> Value {
    let (has, own) = (|i: In| tool.takes.contains(&i), options(live));
    let can = |key: &str| !own[key].is_null();
    // La plus haute valeur qu'il prend.
    let most = |key: &str, other: f64| json!([1, own[key]["maximum"].num().unwrap_or(other)]);
    json!({
        "accepts": {
            "loras": can("loras"), "steps": can("steps"), "cfg": can("cfgScale"), "negative": can("negativePrompt"), "seed": can("seed"), "prompt": has(Prompt),
            // Une retouche garde les proportions de l'image.
            "size": tool.mode != "edit" && (has(Width) || has(Ratio) || has(Pixels) || has(Shape) || can("width") || can("aspectRatio")),
            "image": tool.mode != "text", "denoise": tool.mode == "image"
        },
        "samplers": choices(&own["sampler"]["enum"]), "schedulers": choices(&own["scheduler"]["enum"]), "ratios": tool.ratios, "family": lora_family(tool.model),
        "limits": { "steps": most("steps", 60.0), "cfg": most("cfgScale", 30.0) },
        "more": tool.more.iter().map(|m| json!({ "key": m.0, "label": m.1, "value": m.2, "options": m.3 })).collect::<Vec<_>>()
    })
}
/// La même forme que ce que rend ComfyUI ; `only` dit ce qui change pour un modèle précis.
fn catalog_of(flow: &str, list: &Value) -> Value {
    let (id, name, mode) = *FLOWS.iter().find(|f| f.0 == flow).unwrap_or(&FLOWS[0]);
    let formats: Vec<Value> = FORMATS.iter().map(|(ratio, label, size, ..)| json!({ "value": ratio, "label": label, "ratio": ratio, "width": size[0], "height": size[1] })).collect();
    let (mut models, mut only) = (Vec::<Value>::new(), Map::new());
    let mut any = Value::Null;
    for (tool, live) in TOOLS.iter().filter(|t| t.mode == mode).filter_map(|t| live(list, t).map(|l| (t, l))) {
        if tool.model.is_empty() {
            any = abilities(tool, live);
            // Leur communauté réunit plusieurs familles : la liste la plus longue, et eux disent si l'une ne va pas.
            for (key, name) in [("samplers", "sampler"), ("schedulers", "scheduler")] {
                let longest = list.items().iter().map(|t| &options(t)[name]["enum"]).max_by_key(|e| e.items().len());
                any[key] = json!(longest.map(choices).unwrap_or_default());
            }
            let starters = STARTERS.iter().map(|(id, title, family, steps, cfg, sampler)| json!({ "name": id, "title": title, "family": family, "thumb": null, "best": { "steps": steps, "cfg": cfg, "sampler": sampler, "scheduler": "default" } }));
            models.splice(0..0, starters);
        } else if !only.contains_key(tool.model) {
            let mut file = json!({ "name": tool.model, "title": tool.title, "family": live["estimatedCost"].num().map_or_else(String::new, credits), "thumb": null });
            if let Some(steps) = options(live)["steps"]["default"].num() {
                // Ses réglages de départ : ceux d'un autre modèle coûteraient plus, pour rien.
                file["best"] = json!({ "steps": steps as i64, "cfg": options(live)["cfgScale"]["default"].num().unwrap_or(1.0), "sampler": "default", "scheduler": "default" });
            }
            models.push(file);
            only.insert(tool.model.to_owned(), abilities(tool, live));
        }
    }
    let first = models.first().map(|m| m["name"].text()).unwrap_or_default();
    let best = models.first().map(|m| m["best"].clone()).unwrap_or_default();
    // Sans modèle de la communauté dans ce mode, celui de départ donne le ton.
    let any = if any.is_null() { only.get(&first).cloned().unwrap_or_else(|| json!({ "accepts": { "loras": false, "negative": false, "steps": false, "cfg": false, "seed": false, "size": false, "image": false, "denoise": false }, "samplers": [], "schedulers": [], "more": [] })) } else { any };
    json!({
        "flow": id, "name": name, "engine": "tensor", "mode": mode, "missing": [], "absent": [], "models": models, "loras": [], "embeddings": [], "qualityTags": "", "warnings": {},
        "samplers": any["samplers"], "schedulers": any["schedulers"], "accepts": any["accepts"], "more": any["more"], "only": only,
        "limits": any["limits"], "formats": formats[..3], "otherFormats": formats[3..],
        "preset": merge(json!({ "model": first, "format": if mode == "video" { "16:9" } else { "3:4" }, "loras": [], "steps": 25, "cfg": 7, "sampler": "default", "scheduler": "default", "denoise": 0.75 }), best)
    })
}
pub async fn catalog(flow: &str) -> Res<Value> {
    Ok(catalog_of(flow, &*list().await?))
}
fn family(base: &str) -> String {
    let low = base.to_lowercase().replace(['_', '-'], " ");
    let found = [("illustrious", "Illustrious"), ("noob", "NoobAI"), ("pony", "Pony"), ("anima", "Anima"), ("krea", "Krea 2"), ("flux", "Flux"), ("qwen", "Qwen-Image"), ("z image", "Z-Image"), ("moss", "MOSS"), ("sdxl", "SDXL"), ("sd 1", "SD 1.5"), ("sd1", "SD 1.5")].into_iter().find(|(k, _)| low.contains(k));
    found.map_or_else(|| if base.is_empty() { "Unknown".into() } else { base.to_owned() }, |f| f.1.to_owned())
}
/// Le numéro d'un modèle dans son lien, ou seul, et le nom que porte ce lien.
fn read_link(words: &str) -> Option<(String, String)> {
    let found = re!(r"(?:models/|^)(\d{6,24})(?:/([^/?#\s]+))?(?:[/?#\s]|$)").captures(words.trim()).ok().flatten()?;
    let slug = found.get(2).map(|s| crate::util::decode(s.as_str()).replace(['-', '_'], " ")).unwrap_or_default();
    Some((found[1].to_owned(), squash(&slug)))
}
/// Le modèle ou la LoRA dont j'ai collé le lien. Leur API n'a pas de recherche : demander son prix, sans rien dépenser, dit si elle le prend.
/// base : pour une LoRA, le modèle avec lequel elle doit aller.
pub async fn search(what: &str, words: &str, base: &str) -> Res<Value> {
    let nothing = || Ok(json!({ "files": [], "more": false }));
    let Some((id, slug)) = read_link(words) else { return nothing() };
    let Some(key) = secrets::get(KEY).await? else { return fail("Sign in to Tensor.Art first.") };
    let lora = what == "lora";
    let ready = lora && !is_number(base);
    let named = |told: Option<String>| told.or_else(|| Some(slug.clone()).filter(|s| !s.is_empty())).unwrap_or_else(|| format!("{} {id}", if lora { "LoRA" } else { "Model" }));
    if ready && lora_family(base).is_null() {
        return nothing();
    }
    if ready && base != "minimax_h3" {
        // Qwen Edit ne donne un prix qu'avec une image : cette LoRA sera vérifiée à l'envoi, avant de payer.
        return Ok(json!({ "files": [{ "name": id, "title": named(None), "family": lora_family(base), "thumb": null }], "more": false }));
    }
    let own = if lora { json!({ "loras": [{ "modelId": id, "weight": 0.8 }] }) } else { json!({}) };
    let tool = if ready { "text2video_minimax_h3" } else { "community_text2image" };
    let mut inputs = vec![json!({ "type": "STRING", "value": "a lighthouse" }), json!({ "type": "OBJECT", "value": own })];
    if !ready {
        inputs.insert(1, json!({ "type": "STRING", "value": if lora { base } else { &id } }));
    }
    let (status, answer) = post("task/quote", Some(&key), &json!({ "toolName": tool, "inputs": inputs })).await.map_err(|_| fault("Tensor.Art can’t be reached. Check your connection."))?;
    if bad_key(status, &answer) {
        return fail("Tensor.Art refused your key. Sign in again.");
    }
    if !is_ok(status, &answer) {
        return fail(format!("Tensor.Art can’t use this {}: {}", if lora { "LoRA with your model" } else { "model" }, said(status, &answer)));
    }
    let detail = &answer["data"][if ready { "detail" } else { "imageDetail" }];
    let told = if lora { &detail["loras"][0] } else { &detail["checkpoint"] };
    let mut file = json!({ "name": id, "title": named(told["name"].opt_text()), "family": if ready { lora_family(base) } else { json!(family(detail["baseModelFamily"].str())) }, "thumb": null });
    if let (false, Some(steps), Some(cfg)) = (lora, detail["steps"].num(), detail["cfgScale"].num()) {
        // Les réglages que son auteur recommande.
        file["best"] = json!({ "steps": steps as i64, "cfg": cfg, "sampler": "default", "scheduler": "default" });
    }
    Ok(json!({ "files": [file], "more": false }))
}

// ───────────── Demander ─────────────
pub fn random_seed() -> i64 {
    seed_near((uuid::Uuid::new_v4().as_u128() % u128::from(SEEDS)) as i64)
}
pub fn seed_near(seed: i64) -> i64 {
    seed.rem_euclid(SEEDS as i64).max(1)
}
/// Une valeur de `more`, seulement si cet outil la connaît.
fn more(tool: &Tool, own: &Value, key: &str) -> String {
    tool.more.iter().find(|m| m.0 == key).map_or_else(String::new, |m| m.3.iter().find(|o| own["more"][key] == **o).unwrap_or(&m.2).to_string())
}
fn ratio_of(tool: &Tool, own: &Value) -> &'static str {
    nearest(own, FORMATS.iter().filter(|f| tool.ratios.is_empty() || tool.ratios.contains(&f.0)).map(|f| (f.0, f.2)))
}
fn size_of(tool: &Tool, own: &Value) -> Sides {
    let ratio = ratio_of(tool, own);
    let old = own["files"].items().iter().any(|f| f["name"] == own["model"] && f["family"] == "SD 1.5");
    FORMATS.iter().find(|f| f.0 == ratio).map_or([1024, 1024], |f| if !tool.takes.contains(&Checkpoint) { f.4 } else if old { f.3 } else { f.2 })
}
/// Vérifie mes réglages avant qu'ils entrent dans la file, et n'en garde que ce que l'outil règle : l'image dira vrai.
/// Rend aussi s'il prend une seed.
pub async fn prepare(settings: &Value) -> Res<(Value, bool)> {
    let Some(tool) = tool_for(settings) else { return fail("Choose a Tensor.Art model.") };
    let list = list().await?;
    let Some(live) = live(&list, tool) else { return fail("Tensor.Art doesn’t offer this one anymore. Choose another.") };
    let can = abilities(tool, live)["accepts"].take();
    if can["prompt"] == true && settings["prompt"].str().trim().is_empty() {
        return fail("Write a prompt.");
    }
    if tool.takes.iter().any(|i| i.is_image()) && settings["image"].str().is_empty() {
        return fail("Choose the image to start from.");
    }
    let mut kept = settings.clone();
    let mut drop = |keys: &[&str]| for key in keys {
        kept.as_object_mut().map(|o| o.shift_remove(*key));
    };
    for (key, gone) in [("loras", "loras"), ("steps", "steps"), ("cfg", "cfg"), ("negative", "negative"), ("denoise", "denoise"), ("prompt", "tags")] {
        if can[key] != true {
            drop(&[gone]);
        }
    }
    if !tool.takes.iter().any(|i| i.is_image()) {
        drop(&["image"]);
    }
    for key in ["sampler", "scheduler"] {
        if settings[key] == "default" || options(live)[key].is_null() {
            drop(&[key]);
        }
    }
    if can["prompt"] != true {
        kept["prompt"] = json!("");
    }
    if can["size"] == true {
        let size = size_of(tool, settings);
        kept = merge(kept, json!({ "format": ratio_of(tool, settings), "width": size[0], "height": size[1] }));
    } else {
        kept = merge(kept, json!({ "format": "", "width": 0, "height": 0 }));
    }
    kept["more"] = Value::Object(tool.more.iter().map(|m| (m.0.to_owned(), json!(more(tool, settings, m.0)))).collect());
    let loras = kept["loras"].items().iter().filter(|l| l["on"] != false).count();
    if kept["loras"].items().iter().any(|l| l["on"] != false && !is_number(l["name"].str())) {
        return fail("One of these LoRAs isn’t from Tensor.Art. Remove it.");
    }
    let most = options(live)["loras"]["maxItems"].num().unwrap_or(6.0) as usize;
    if loras > most {
        return fail(format!("Tensor.Art takes {most} LoRAs at most here. Turn some off."));
    }
    if fixed_steps(tool, settings) {
        kept.as_object_mut().map(|o| o.shift_remove("steps"));
    }
    Ok((kept, can["seed"] == true))
}
/// MiniMax H3 choisit lui-même ses étapes en 1080p et dans ses modes rapides.
fn fixed_steps(tool: &Tool, own: &Value) -> bool {
    tool.model == "minimax_h3" && (more(tool, own, "mode") != "NORMAL" || more(tool, own, "resolution") == "1080p")
}
/// Les entrées, dans l'ordre de l'outil. image : l'adresse chez eux de mon image de départ.
fn inputs(tool: &Tool, live: &Value, own: &Value, image: Option<&str>) -> Value {
    let picture = || json!({ "url": image, "mimeType": "image/png" });
    let ratio = ratio_of(tool, own);
    let size = size_of(tool, own);
    let resolution = more(tool, own, "resolution");
    let all: Vec<Value> = tool.takes.iter().map(|i| {
        let value = match i {
            Prompt => json!(words_of(own)),
            Checkpoint => json!(own["model"].str()),
            Width => json!(size[0]),
            Height => json!(size[1]),
            Count => json!(1),
            // Une retouche garde la forme de l'image ; leurs deux familles ne le disent pas pareil.
            Ratio if tool.mode == "edit" => json!(if tool.id.contains("nano") { "auto" } else { "Keep" }),
            Ratio => json!(ratio),
            Size => json!(if resolution.is_empty() { more(tool, own, "size") } else { resolution.clone() }),
            Pixels => json!(format!("{}-{}", if image.is_some() { "keep" } else { ratio }, if resolution == "480P" { 399_360 } else { 921_600 })),
            Shape => json!(match ratio { "16:9" => "2", "1:1" => "3", _ => "1" }),
            Seconds => json!(more(tool, own, "seconds")),
            File => json!(image),
            Image => picture(),
            Images => json!([picture()]),
            Frames => json!({ "firstFrame": picture() }),
            Options => settle(tool, options(live), own),
        };
        json!({ "type": i.kind(), "value": value })
    }).collect();
    json!(all)
}
/// Le dernier champ : seulement des réglages que cet outil annonce.
fn settle(tool: &Tool, known: &Value, own: &Value) -> Value {
    let mut out = Map::new();
    let mut put = |key: &str, value: Value| if !known[key].is_null() && !value.is_null() {
        out.insert(key.to_owned(), value);
    };
    let text = |v: &Value| Some(v.str().trim().to_owned()).filter(|t| !t.is_empty() && t != "default").map_or(Value::Null, |t| json!(t));
    put("negativePrompt", text(&own["negative"]));
    put("sampler", text(&own["sampler"]));
    put("scheduler", text(&own["scheduler"]));
    put("seed", own["seed"].as_i64().map_or(Value::Null, |s| json!(s)));
    if tool.takes.contains(&Checkpoint) {
        let size = size_of(tool, own);
        put("width", json!(size[0]));
        put("height", json!(size[1]));
        put("denoisingStrength", own["denoise"].num().map_or(Value::Null, |n| json!((n.clamp(0.1, 1.0) * 100.0).round() / 100.0)));
    }
    let most = |key: &str, other: f64| known[key]["maximum"].num().unwrap_or(other);
    if !fixed_steps(tool, own) {
        put("steps", own["steps"].num().map_or(Value::Null, |n| json!(n.clamp(1.0, most("steps", 60.0)) as i64)));
    }
    put("cfgScale", own["cfg"].num().map_or(Value::Null, |n| json!(n.clamp(1.0, most("cfgScale", 30.0)))));
    {
        let loras: Vec<Value> = own["loras"].items().iter().filter(|l| l["on"] != false).map(|l| json!({ "modelId": l["name"], "weight": (l["strength"].num().unwrap_or(0.8).clamp(-2.0, 2.0) * 100.0).round() / 100.0 })).collect();
        put("loras", if loras.is_empty() { Value::Null } else { json!(loras) });
    }
    put("resolution", text(&json!(more(tool, own, "resolution"))));
    if tool.mode == "video" {
        put("aspectRatio", json!(ratio_of(tool, own)));
        put("mode", text(&json!(more(tool, own, "mode"))));
        put("duration", more(tool, own, "seconds").parse::<i64>().map_or(Value::Null, |n| json!(n)));
    }
    Value::Object(out)
}
/// Leurs mots, courts et sans retour à la ligne.
fn said(status: u16, answer: &Value) -> String {
    let text = squash(answer["message"].str());
    if text.is_empty() { format!("error {status}") } else { js_slice(&text, 300).trim_end_matches('.').to_owned() }
}
/// Pourquoi ils refusent. Rien n'a été créé, donc rien n'est payé.
fn refusal(status: u16, answer: &Value) -> String {
    let said = said(status, answer);
    let low = said.to_lowercase();
    if ["credit", "balance", "insufficient"].iter().any(|w| low.contains(w)) {
        return format!("Tensor.Art says: {said}. Nothing was made. Check your credits on Tensor.Art.");
    }
    format!("Tensor.Art refused this: {said}. Nothing was made.")
}
/// Une réponse négative à une question qui ne crée rien.
fn declined(answer: Result<(u16, Value), Lost>) -> Sent {
    match answer {
        Ok((status, a)) if bad_key(status, &a) => Sent::BadKey,
        Ok((status, a)) if status == 429 || a["code"].text() == "8" => busy(status, &a),
        Ok((status, a)) => Sent::Refused(refusal(status, &a)),
        Err(_) => Sent::Refused(GONE.into()),
    }
}
/// Trop vite, ou plus de crédits : le même code dit les deux.
fn busy(status: u16, answer: &Value) -> Sent {
    let why = refusal(status, answer);
    if why.starts_with("Tensor.Art says") { Sent::Refused(why) } else { Sent::Full("Tensor.Art asks to slow down. This one goes next.".into()) }
}
/// Le prix d'une demande et leur accord, sans rien dépenser.
async fn quote(key: &str, name: &str, inputs: &Value) -> Result<(f64, Value), Sent> {
    match post("task/quote", Some(key), &json!({ "toolName": name, "inputs": inputs })).await {
        Ok((status, a)) if is_ok(status, &a) => match a["data"]["credits"].num() {
            Some(price) if a["data"]["confirmation"].opt_text().is_some() => Ok((price, a["data"]["confirmation"].clone())),
            _ => Err(Sent::Refused("Tensor.Art didn’t say what this costs, so nothing was sent. Retry in a moment.".into())),
        },
        other => Err(declined(other)),
    }
}
/// Le prix d'une image, à montrer avant mon clic. Null s'il ne se connaît qu'à l'envoi : l'app me le dira alors, avant de payer.
pub async fn price(settings: &Value) -> Res<Value> {
    let list = list().await?;
    let Some(tool) = tool_for(settings) else { return Ok(Value::Null) };
    let Some(announced) = live(&list, tool) else { return Ok(Value::Null) };
    // Leur prix annoncé vaut pour les réglages de base : celui de mes réglages se demande, même si l'outil ne l'exige pas.
    let estimate = || json!(announced["estimatedCost"].num());
    let ready = tool.takes.iter().all(|i| !i.is_image());
    // Mon image ne part qu'avec Generate : le prix est celui du même travail sans elle.
    let twin = if ready { Some(tool) } else if tool.takes.contains(&Checkpoint) { TOOLS.iter().find(|t| t.mode == "price") } else { TOOLS.iter().find(|t| t.mode == tool.mode && t.model == tool.model && t.takes.iter().all(|i| !i.is_image())) };
    let Some((twin, schema)) = twin.and_then(|t| live(&list, t).map(|l| (t, l))) else {
        // Leur prix annoncé ne vaut qu'aux réglages de base : autrement, il se demande à l'envoi, avant de payer.
        let basic = more(tool, settings, "resolution") == "1MP" && settings["steps"].num() == options(announced)["steps"]["default"].num() && settings["loras"].items().iter().all(|l| l["on"] == false);
        return Ok(if !tool.quote || basic { estimate() } else { Value::Null });
    };
    let Some(key) = secrets::get(KEY).await? else { return Ok(if tool.quote { Value::Null } else { estimate() }) };
    let mut own = merge(settings.clone(), json!({ "prompt": "a lighthouse", "tags": "", "negative": "", "seed": null }));
    own.as_object_mut().map(|o| o.shift_remove("image"));
    match quote(&key, twin.id, &inputs(twin, schema, &own, None)).await {
        Ok((price, _)) => Ok(json!(price)),
        Err(_) if !tool.quote => Ok(estimate()),
        Err(Sent::Refused(why)) => Err(fault(why)),
        Err(_) => Ok(Value::Null),
    }
}
/// Met mon image chez eux, une fois par série. Redessinée d'abord : un PNG de ComfyUI porte tout son workflow, qui ne regarde personne.
async fn upload(key: &str, src: &str) -> Result<String, Sent> {
    static LAST: Mutex<Option<(String, i64, String)>> = Mutex::new(None);
    let refuse = |why: String| Sent::Refused(why);
    let bytes = crate::craft::read(src).await.map_err(|e| refuse(e.message))?;
    let png = heavy(move || crate::picture::decode(&bytes).and_then(|i| crate::picture::png(&i))).await.ok_or_else(|| refuse("This image can’t be read.".into()))?;
    if png.len() > 20 * 1024 * 1024 {
        return Err(refuse("This image is too big for Tensor.Art: 20 MB at most.".into()));
    }
    let print = hash(&format!("{}{}", crate::files::hash_bytes(&png), key));
    if let Some((_, _, url)) = LAST.lock().as_ref().filter(|(p, at, _)| *p == print && now_ms() - at < 10 * 60_000) {
        return Ok(url.clone());
    }
    let answer = post("file/upload", Some(key), &json!({ "filename": format!("{}.png", new_id()) })).await;
    let place = match answer {
        Ok((status, a)) if is_ok(status, &a) => a["data"].clone(),
        other => return Err(declined(other)),
    };
    let lost = || refuse("Your image didn’t reach Tensor.Art. Nothing was made. Retry in a moment.".into());
    let target = place["uploadUrl"].text();
    let target = if cfg!(feature = "e2e") { target } else { target.replacen("http://", "https://", 1) };
    let url = place["displayUrl"].opt_text().or_else(|| place["accessUrl"].opt_text()).ok_or_else(lost)?;
    if !target.starts_with("https://") && !cfg!(feature = "e2e") {
        return Err(lost());
    }
    // L'adresse est signée : ma clé n'y va pas.
    let sent = net::STRICT.put(target).header("content-type", "image/png").timeout(std::time::Duration::from_secs(180)).body(png).send().await.map_err(|_| lost())?;
    if !sent.status().is_success() {
        return Err(lost());
    }
    *LAST.lock() = Some((print, now_ms(), url.clone()));
    Ok(url)
}
/// Ce que dit la réponse à une création : la seule question qui peut coûter.
fn created(answer: Result<(u16, Value), Lost>, price: f64) -> Sent {
    match answer {
        Ok((status, a)) if is_ok(status, &a) => match a["data"]["task"]["id"].opt_text() {
            Some(id) => Sent::Made(id, Some(price)),
            None => Sent::Unsure,
        },
        Ok((status, a)) if bad_key(status, &a) => Sent::BadKey,
        Ok((status, a)) if status == 429 || a["code"].text() == "8" => busy(status, &a),
        // Trop tard, ou une panne chez eux : la tâche existe peut-être.
        Ok((status, a)) if (200..500).contains(&status) && status != 408 && !a["code"].is_null() && !matches!(a["code"].text().as_str(), "0" | "2" | "4" | "13" | "14") => Sent::Refused(refusal(status, &a)),
        Err(Lost::Before) => Sent::Refused(GONE.into()),
        Ok(_) | Err(Lost::After) => Sent::Unsure,
    }
}
pub async fn send(key: &str, own: &Value) -> Sent {
    let Ok(list) = list().await else { return Sent::Refused(GONE.into()) };
    let Some((tool, live)) = tool_for(own).and_then(|t| live(&list, t).map(|l| (t, l))) else { return Sent::Refused("Tensor.Art doesn’t offer this one anymore. Choose another.".into()) };
    let image = if tool.takes.iter().any(|i| i.is_image()) {
        match upload(key, own["image"].str()).await { Ok(url) => Some(url), Err(sent) => return sent }
    } else { None };
    let inputs = inputs(tool, live, own, image.as_deref());
    let (price, confirmation) = if tool.quote {
        match quote(key, tool.id, &inputs).await { Ok(found) => found, Err(sent) => return sent }
    } else {
        let exact = match quote(key, tool.id, &inputs).await { Ok((price, _)) => Some(price), Err(Sent::BadKey) => return Sent::BadKey, Err(_) => None };
        match exact.or_else(|| live["estimatedCost"].num()) { Some(price) => (price, Value::Null), None => return Sent::Refused("Tensor.Art doesn’t say what this costs, so nothing was sent.".into()) }
    };
    // Le prix que j'ai vu est un plafond.
    if own["price"].num().is_none_or(|seen| price > seen + 0.005) {
        return Sent::Asks(price);
    }
    let mut body = json!({ "toolName": tool.id, "inputs": inputs });
    if !confirmation.is_null() {
        body["confirmedQuote"] = confirmation;
    }
    created(post("task", Some(key), &body).await, price)
}

// ───────────── Suivre ─────────────
/// Toutes les adresses d'une réponse, dans l'ordre.
fn urls_in(value: &Value, out: &mut Vec<String>) {
    match value {
        Value::String(s) if is_match(re!(r"^https?://\S+$"), s) => if !out.contains(s) { out.push(s.clone()) },
        Value::Array(all) => all.iter().for_each(|v| urls_in(v, out)),
        Value::Object(all) => all.values().for_each(|v| urls_in(v, out)),
        _ => {}
    }
}
/// own : mes réglages, pour savoir laquelle de ses images garder.
pub async fn look(key: &str, task: &str, own: &Value) -> Now {
    let Ok((status, answer)) = post("task/query", Some(key), &json!({ "taskIds": [task] })).await else { return Now::Silent };
    if bad_key(status, &answer) {
        return Now::BadKey;
    }
    if !is_ok(status, &answer) {
        return Now::Silent;
    }
    let Some(found) = answer["data"]["tasks"].items().first() else { return Now::Missing };
    match found["status"].str() {
        "FINISH" => {
            let mut urls = Vec::new();
            urls_in(&found["outputs"], &mut urls);
            let at = tool_for(own).map_or(0, |t| t.pick).min(urls.len().saturating_sub(1));
            Now::Done { urls: vec![urls.get(at).cloned()], seed: None, credits: None, seconds: None }
        }
        "EXCEPTION" => {
            let why = ["message", "errorMessage", "error", "reason", "failReason"].iter().find_map(|k| found[*k].opt_text().map(|t| squash(&t)).filter(|t| !t.is_empty()));
            Now::Failed(format!("Tensor.Art couldn’t make this one: {}.", why.as_deref().map_or("it gave no reason", |w| js_slice(w, 300).trim_end_matches('.'))))
        }
        "CANCELED" => Now::Failed("This one was cancelled on Tensor.Art.".into()),
        "PROCESSING" | "START" => Now::Running,
        _ => Now::Waiting,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Leur liste publique, telle que leur serveur la donne (24 décembre 2026).
    fn real() -> Value {
        serde_json::from_str::<Value>(include_str!("tensor.json")).unwrap()["data"]["tools"].take()
    }
    fn wanted(own: Value) -> Value {
        let list = real();
        let tool = tool_for(&own).unwrap();
        let image = own["image"].opt_text().map(|_| "https://files.test/one.png");
        json!([tool.id, inputs(tool, live(&list, tool).unwrap(), &own, image).items().iter().map(|i| i["value"].clone()).collect::<Vec<_>>()])
    }
    #[test]
    fn every_tool_matches_their_list() {
        let list = real();
        for tool in &TOOLS {
            assert!(live(&list, tool).is_some(), "{}", tool.id);
            assert!(tool.quote == live(&list, tool).unwrap()["tags"].items().iter().any(|t| t == "quote-required"), "{}", tool.id);
            for m in tool.more {
                assert!(m.3.contains(&m.2));
            }
        }
        // Un outil qu'ils changent n'est plus proposé.
        let mut other = list.clone();
        other.as_array_mut().unwrap().iter_mut().find(|t| t["name"] == "text2image_krea_2").unwrap()["inputs"].as_array_mut().unwrap().swap(0, 1);
        assert!(!catalog_of("tensor", &other)["models"].to_string().contains("krea"));
    }
    #[test]
    fn sizes_suit_every_tool() {
        let list = real();
        for tool in TOOLS.iter().filter(|t| t.takes.contains(&Width)) {
            for (at, side) in [(1, 0), (2, 1)] {
                let schema = &live(&list, tool).unwrap()["inputs"][at]["schema"];
                for f in FORMATS {
                    let (n, all) = (f.4[side], f.4[0] * f.4[1]);
                    assert!(n % schema["multipleOf"].as_i64().unwrap_or(32) == 0 && n <= schema["maximum"].as_i64().unwrap_or(2048) && (1_048_576..=2_097_152).contains(&all), "{} {}", tool.id, f.0);
                }
            }
        }
    }
    #[test]
    fn writes_the_inputs_in_their_order() {
        let base = json!({ "flow": "tensor", "prompt": "a cat", "tags": "best", "negative": "blurry", "format": "3:4", "seed": 7, "sampler": "default", "scheduler": "karras", "steps": 90, "cfg": 5, "loras": [{ "name": "915468323745963917", "strength": 1.1 }, { "name": "915468323745963918", "on": false }] });
        assert_eq!(wanted(merge(base.clone(), json!({ "model": "text2image_krea_2" }))), json!(["text2image_krea_2", ["best,\na cat", 896, 1184, { "negativePrompt": "blurry", "scheduler": "karras", "seed": 7 }]]));
        // Qwen refuse un prompt négatif : il ne part pas.
        assert_eq!(wanted(merge(base.clone(), json!({ "model": "text2image_qwen_image_21" })))[1][3], json!({ "scheduler": "karras", "seed": 7 }));
        assert_eq!(wanted(merge(base.clone(), json!({ "model": "oc_character_illustration" })))[1][3], 1);
        // Qwen Edit prend mes LoRA, et un CFG de 4 au plus.
        assert_eq!(wanted(merge(base.clone(), json!({ "flow": "tensor-edit", "model": "image_edit_qwen_image_21_turbo", "image": "x", "steps": 12 })))[1][2], json!({ "scheduler": "karras", "seed": 7, "steps": 12, "cfgScale": 4.0, "resolution": "1MP", "loras": [{ "modelId": "915468323745963917", "weight": 1.1 }] }));
        let community = json!({ "negativePrompt": "blurry", "scheduler": "karras", "seed": 7, "width": 896, "height": 1152, "steps": 60, "cfgScale": 5.0, "loras": [{ "modelId": "915468323745963917", "weight": 1.1 }] });
        assert_eq!(wanted(merge(base.clone(), json!({ "model": "880925362073133739" }))), json!(["community_text2image", ["best,\na cat", "880925362073133739", community]]));
        let started = wanted(merge(base.clone(), json!({ "flow": "tensor-image", "model": "880925362073133739", "image": "jcs://craft/a.png", "denoise": 0.5 })));
        assert_eq!((&started[0], &started[1][2], &started[1][3]["denoisingStrength"]), (&json!("community_img2img"), &json!({ "url": "https://files.test/one.png", "mimeType": "image/png" }), &json!(0.5)));
        assert_eq!(wanted(json!({ "flow": "tensor-edit", "model": "smart_edit_nano_banana2", "prompt": "a hat", "image": "x", "more": { "size": "4K" } })), json!(["smart_edit_nano_banana2", ["a hat", "auto", "4K", [{ "url": "https://files.test/one.png", "mimeType": "image/png" }]]]));
        assert_eq!(wanted(json!({ "flow": "tensor-edit", "model": "background_remover", "image": "x" })), json!(["background_remover", ["https://files.test/one.png"]]));
    }
    #[test]
    fn writes_videos_with_and_without_an_image() {
        let own = json!({ "flow": "tensor-video", "model": "ltx23", "prompt": "waves", "format": "16:9", "more": { "resolution": "720P", "seconds": "99" } });
        assert_eq!(wanted(own.clone()), json!(["text2video_ltx23", ["waves", "16:9-921600", "5"]]));
        assert_eq!(wanted(merge(own.clone(), json!({ "image": "x", "more": {} }))), json!(["image2video_ltx23", ["waves", "https://files.test/one.png", "keep-399360", "5"]]));
        assert_eq!(wanted(merge(own.clone(), json!({ "model": "wan27", "format": "3:4" }))), json!(["text2video_wan27", ["waves", "3:4", "720P", "5"]]));
        assert_eq!(wanted(merge(own.clone(), json!({ "model": "live_wallpaper", "image": "x", "format": "1:1" }))), json!(["live_wallpaper", ["https://files.test/one.png", "3"]]));
        // Ses étapes se règlent en mode normal, jamais en rapide.
        assert_eq!(wanted(merge(own.clone(), json!({ "model": "minimax_h3", "steps": 40, "more": {} })))[1][1], json!({ "steps": 25, "resolution": "480p", "aspectRatio": "16:9", "mode": "NORMAL", "duration": 8 }));
        assert_eq!(wanted(merge(own, json!({ "model": "minimax_h3", "image": "x", "steps": 15, "more": { "mode": "FAST", "seconds": "6" } }))), json!(["image2video_minimax_h3", ["waves", { "firstFrame": { "url": "https://files.test/one.png", "mimeType": "image/png" } }, { "resolution": "480p", "aspectRatio": "16:9", "mode": "FAST", "duration": 6 }]]));
    }
    #[test]
    fn says_what_each_model_takes() {
        let c = catalog_of("tensor", &real());
        assert_eq!((c["preset"]["model"].str(), c["accepts"]["loras"].as_bool(), c["samplers"][0].str(), c["samplers"].items().len()), (WAI, Some(true), "default", 25));
        let krea = &c["only"]["text2image_krea_2"];
        assert_eq!((krea["accepts"]["loras"].as_bool(), krea["accepts"]["negative"].as_bool(), krea["accepts"]["seed"].as_bool()), (Some(false), Some(true), Some(true)));
        assert_eq!(c["only"]["text2image_qwen_image_21"]["accepts"]["negative"], false);
        assert_eq!((c["models"].items().len(), c["models"][0]["best"]["steps"].as_i64(), c["preset"]["cfg"].num()), (18, Some(25), Some(6.0)));
        assert_eq!(c["models"][9]["family"], "0.8 credits");
        // Krea est là deux fois : un modèle qui prend des LoRA, et leur outil tout prêt qui n'en prend pas.
        assert_eq!((c["models"][3]["title"].str(), c["models"][3]["family"].str(), c["models"][9]["title"].str()), ("Krea 2 Turbo", "Krea 2", "Krea 2 Quick"));
        assert!(STARTERS.iter().all(|s| is_number(s.0)));
        let edit = catalog_of("tensor-edit", &real());
        assert_eq!((edit["accepts"]["size"].as_bool(), edit["only"]["image_upscaler"]["accepts"]["prompt"].as_bool()), (Some(false), Some(false)));
        let turbo = &edit["only"]["image_edit_qwen_image_21_turbo"];
        assert_eq!((turbo["accepts"]["loras"].as_bool(), turbo["limits"]["cfg"][1].num(), edit["preset"]["steps"].as_i64()), (Some(true), Some(4.0), Some(8)));
        // Une vidéo n'apparaît qu'une fois, avec ou sans image.
        assert_eq!(catalog_of("tensor-video", &real())["models"].items().len(), 6);
    }
    #[test]
    fn knows_a_key_and_a_link() {
        assert!(is_key("ak_tensor_0123456789abcdef") && !is_key("ak_tensor_ab****") && !is_key("ak_tusi_0123456789abcdef") && !is_key("hello"));
        let read = |t| read_link(t).map(|(id, name)| format!("{id}|{name}"));
        assert_eq!(read("https://tensor.art/models/880925362073133739/WAI-Illustrious-v15").as_deref(), Some("880925362073133739|WAI Illustrious v15"));
        assert_eq!(read("https://tensor.art/fr/models/880925362073133739?x=1").as_deref(), Some("880925362073133739|"));
        assert_eq!(read("880925362073133739").as_deref(), Some("880925362073133739|"));
        assert!(read("lighthouse 12").is_none());
    }
    #[test]
    fn knows_what_may_have_been_paid() {
        let sent = |status, a: Value| created(Ok((status, a)), 1.0);
        assert!(matches!(sent(200, json!({ "code": "0", "data": { "task": { "id": "12", "status": "WAITING" } } })), Sent::Made(id, Some(p)) if id == "12" && p == 1.0));
        assert!(matches!(sent(401, json!({ "code": 16, "message": "failed to get user by access key: access key not found" })), Sent::BadKey));
        assert!(matches!(sent(502, Value::Null), Sent::Unsure) && matches!(sent(200, Value::Null), Sent::Unsure) && matches!(sent(200, json!({ "code": 0, "data": {} })), Sent::Unsure) && matches!(sent(200, json!({ "code": 4, "message": "deadline" })), Sent::Unsure));
        assert!(matches!(sent(200, json!({ "code": "10001", "message": "steps must be under 60." })), Sent::Refused(why) if why == "Tensor.Art refused this: steps must be under 60. Nothing was made."));
        assert!(matches!(sent(429, json!({ "code": 8, "message": "insufficient credits" })), Sent::Refused(why) if why.contains("Check your credits")));
        assert!(matches!(sent(429, json!({ "code": 8, "message": "too many tasks" })), Sent::Full(_)));
    }
}
