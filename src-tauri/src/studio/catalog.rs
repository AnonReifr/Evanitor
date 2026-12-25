//! Ce que ComfyUI sait faire, demandé à lui : modèles, LoRA, samplers, formats, nœuds. Rien n'est écrit d'avance.
use std::collections::HashMap;
use std::path::{Path, PathBuf};

use futures_util::future::join_all;
use parking_lot::Mutex;
use serde_json::{Value, json};

use super::{flow, meta};
use crate::comfy;
use crate::error::Res;
use crate::files::hash;
use crate::re;
use crate::settings;
use crate::util::{IMAGE_EXTENSIONS, Js, encode, extension, heavy, is_match, stem};

/// Les familles que j'ai choisies moi-même, par nom de fichier.
const FAMILIES: &str = "studioFamilies";
pub const KNOWN: [&str; 11] = ["Anima", "Illustrious", "NoobAI", "Pony", "SDXL", "SD 1.5", "Flux", "Qwen-Image", "Z-Image", "Wan", "Unknown"];

/// Les valeurs permises d'une entrée : « [["a", "b"], {}] », ou « ["COMBO", { "options": [...] }] ».
fn choices(info: &Value, input: &str) -> Vec<String> {
    let spec = ["required", "optional"].into_iter().map(|k| &info["input"][k][input]).find(|v| !v.is_null()).unwrap_or(&Value::Null);
    let list = if spec[0].is_array() { &spec[0] } else { &spec[1]["options"] };
    list.items().iter().filter_map(Js::opt_text).collect()
}
/// Le dossier où ComfyUI range ce que cette entrée propose.
fn kind_of(input: &str) -> &'static [&'static str] {
    match input {
        "unet_name" => &["diffusion_models", "unet"],
        "ckpt_name" => &["checkpoints"],
        "lora_name" => &["loras"],
        _ => &[],
    }
}
pub async fn read(id: &str) -> Res<Value> {
    let flow = flow::get(id)?;
    let map = &flow["map"];
    let mut classes = flow::classes(&flow["graph"]);
    if let Some(class) = map["loras"]["class"].opt_text().filter(|c| !classes.contains(c)) {
        classes.push(class);
    }
    // La première réponse dit si ComfyUI est là ; les autres partent ensemble.
    comfy::version().await?;
    let answers = join_all(classes.iter().map(|c| async move { comfy::read(&format!("/object_info/{}", encode(c)), 20).await.map(|v| v[c.as_str()].clone()) })).await;
    let mut infos: HashMap<&str, Value> = HashMap::new();
    for (class, info) in classes.iter().zip(answers) {
        infos.insert(class, info?);
    }
    let missing: Vec<&String> = classes.iter().filter(|c| !infos[c.as_str()].is_object()).collect();
    let list = |place: &Value| -> (Vec<String>, String) {
        let Some((class, input)) = flow::field(&flow, place) else { return (Vec::new(), String::new()) };
        (infos.get(class.as_str()).map(|i| choices(i, &input)).unwrap_or_default(), input)
    };
    let dirs = comfy::read("/internal/folder_paths", 10).await.unwrap_or(Value::Null);
    let (models, model_input) = list(&map["model"]);
    let loras = map["loras"]["class"].as_str().and_then(|c| infos.get(c)).map(|i| choices(i, "lora_name")).unwrap_or_default();
    let formats = list(&map["format"]).0;
    let area = (flow::at(&flow, &map["megapixels"]).num().unwrap_or(1.0), flow::at(&flow, &map["multiple"]).num().unwrap_or(8.0));
    let shape = |value: &str, label: &str| {
        let size = flow::size_of(value, area.0, area.1);
        json!({ "value": value, "label": label, "ratio": value.split_whitespace().next(), "width": size.map(|s| s.0), "height": size.map(|s| s.1) })
    };
    // Les tuiles du fichier, seulement si ComfyUI connaît toujours ces valeurs.
    let tiles: Vec<Value> = flow["formats"].items().iter().filter(|f| f["width"].is_number() || formats.iter().any(|v| f["value"] == **v)).map(|f| {
        if f["width"].is_number() { json!({ "value": f["value"], "label": f["label"], "ratio": f["value"], "width": f["width"], "height": f["height"] }) } else { shape(f["value"].str(), f["label"].str()) }
    }).collect();
    let others: Vec<Value> = formats.iter().filter(|v| tiles.iter().all(|t| t["value"] != ***v)).map(|v| shape(v, v)).collect();
    let mut more = Vec::new();
    for field in map["more"].items() {
        let options = list(&field["at"]).0;
        if !options.is_empty() {
            more.push(json!({ "key": field["key"], "label": field["label"], "value": flow::at(&flow, &field["at"]), "options": options }));
        }
    }
    let embeddings = comfy::read("/embeddings", 10).await.map(|v| v.items().to_vec()).unwrap_or_default();

    // Le preset garde les noms du fichier : ici, chacun retrouve le vrai fichier, ou est dit absent.
    let mut preset = flow["preset"].clone();
    let mut absent: Vec<String> = Vec::new();
    if let Some(name) = preset["model"].opt_text() {
        match meta::resolve(&name, &models) {
            Some(found) => preset["model"] = json!(found),
            None => absent.push(name),
        }
    }
    for lora in preset["loras"].as_array_mut().into_iter().flatten() {
        match meta::resolve(lora["name"].str(), &loras) {
            Some(found) => lora["name"] = json!(found),
            None => absent.push(lora["name"].text()),
        }
    }
    let has = |key: &str| !map[key].is_null();
    Ok(json!({
        "flow": flow["id"], "name": flow["name"], "mode": flow["mode"], "missing": missing, "absent": absent,
        "models": describe(&model_input, models, &dirs).await, "loras": describe("lora_name", loras, &dirs).await,
        "samplers": list(&map["sampler"]).0, "schedulers": list(&map["scheduler"]).0, "formats": tiles, "otherFormats": others, "more": more, "embeddings": embeddings,
        "accepts": { "loras": map["loras"].is_object(), "negative": has("negative"), "steps": has("steps"), "cfg": has("cfg"), "seed": has("seed"), "size": has("width"), "image": has("image"), "denoise": has("denoise") },
        "preset": preset, "qualityTags": flow["qualityTags"].str(), "warnings": if flow["warnings"].is_object() { flow["warnings"].clone() } else { json!({}) }
    }))
}
/// Chaque fichier avec sa famille et l'image posée à côté de lui, quand son dossier est sur cet ordinateur.
async fn describe(input: &str, names: Vec<String>, dirs: &Value) -> Vec<Value> {
    let folders: Vec<PathBuf> = kind_of(input).iter().flat_map(|k| dirs[*k].items()).map(|d| PathBuf::from(d.str())).filter(|d| d.is_dir()).collect();
    let mine = settings::flag(FAMILIES);
    let mut remote = HashMap::new();
    if folders.is_empty() {
        // Depuis le téléphone : ComfyUI lit l'en-tête à notre place.
        for kind in kind_of(input) {
            let found = join_all(names.iter().map(|n| async move { comfy::read(&format!("/view_metadata/{kind}?filename={}", encode(n)), 10).await.ok().filter(Value::is_object).map(|m| (n.clone(), family_of_header(&json!({ "__metadata__": m })))) })).await;
            remote.extend(found.into_iter().flatten());
        }
    }
    heavy(move || names.into_iter().map(|name| {
        let path = folders.iter().map(|d| d.join(&name)).find(|p| p.is_file());
        let family = mine[&name].opt_text()
            .or_else(|| path.as_deref().and_then(family_of).or_else(|| remote.get(&name).cloned().flatten()).map(str::to_owned))
            .or_else(|| family_of_name(&name).map(str::to_owned)).unwrap_or_else(|| "Unknown".into());
        json!({ "name": name, "title": title(&name), "family": family, "thumb": path.as_deref().and_then(picture_beside) })
    }).collect()).await
}
/// « S1_Dramatic Lighting Anima_V2.safetensors » → « S1 Dramatic Lighting Anima V2 ».
fn title(name: &str) -> String {
    stem(name.rsplit(['/', '\\']).next().unwrap_or(name)).replace('_', " ")
}
pub fn choose_family(name: &str, family: &str) -> Res<()> {
    let mut mine = settings::flag(FAMILIES).object();
    if KNOWN.contains(&family) && family != "Unknown" {
        mine.insert(name.to_owned(), json!(family));
    } else {
        mine.shift_remove(name);
    }
    settings::set_flag(FAMILIES, Value::Object(mine))
}

// ───────────── Famille d'un fichier ─────────────
/// Fichier et taille → sa famille, si elle est connue.
type Seen = HashMap<(PathBuf, u64), Option<&'static str>>;
fn family_of(path: &Path) -> Option<&'static str> {
    static SEEN: Mutex<Option<Seen>> = Mutex::new(None);
    let size = std::fs::metadata(path).ok()?.len();
    let key = (path.to_owned(), size);
    if let Some(known) = SEEN.lock().get_or_insert_default().get(&key) {
        return *known;
    }
    let found = header(path).and_then(|h| family_of_header(&h));
    SEEN.lock().get_or_insert_default().insert(key, found);
    found
}
/// L'en-tête d'un .safetensors : les noms de ses couches et ce que son auteur a noté. Les poids ne sont pas lus.
fn header(path: &Path) -> Option<Value> {
    use std::io::Read;
    let mut file = std::fs::File::open(path).ok().filter(|_| extension(&path.to_string_lossy()) == "safetensors")?;
    let mut size = [0u8; 8];
    file.read_exact(&mut size).ok()?;
    let size = u64::from_le_bytes(size);
    if size > 64 << 20 {
        return None;
    }
    let mut text = vec![0; size as usize];
    file.read_exact(&mut text).ok()?;
    serde_json::from_slice(&text).ok()
}
fn family_of_header(header: &Value) -> Option<&'static str> {
    let meta = &header["__metadata__"];
    let said = ["ss_base_model_version", "modelspec.architecture", "ss_sd_model_name", "modelspec.title"].map(|k| meta[k].text()).join(" ");
    if let Some(family) = family_of_name(&said) {
        return Some(family);
    }
    let keys: Vec<&String> = header.as_object()?.keys().take(4000).collect();
    let any = |pattern: &fancy_regex::Regex| keys.iter().any(|k| is_match(pattern, k));
    // Anima garde l'architecture de Cosmos : des « blocks » avec attention croisée et modulation, que Wan n'a pas sous ces noms.
    if any(re!(r"blocks[._]\d+[._](?:cross_attn[._](?:q_proj|output_proj)|adaln_modulation|mlp[._]layer1)")) {
        Some("Anima")
    } else if any(re!(r"double_blocks[._]\d+|single_transformer_blocks[._]\d+[._]attn")) {
        Some("Flux")
    } else if any(re!(r"transformer_blocks[._]\d+[._](?:img_mlp|txt_mlp|attn[._]add_q_proj)")) {
        Some("Qwen-Image")
    } else if any(re!(r"blocks[._]\d+[._](?:self_attn[._]q\b|ffn[._]0)")) {
        Some("Wan")
    } else if any(re!(r"lora_te2_|conditioner\.embedders|label_emb|input_blocks[._][78][._]1[._]transformer_blocks[._][1-9]|down_blocks[._]2[._]attentions[._]\d[._]transformer_blocks[._][1-9]")) {
        Some("SDXL")
    } else if any(re!(r"lora_te_text_model|cond_stage_model|input_blocks[._]\d+[._]1[._]transformer_blocks[._]0")) {
        Some("SD 1.5")
    } else {
        None
    }
}
fn family_of_name(text: &str) -> Option<&'static str> {
    let text = text.to_lowercase().replace(['_', '-', ' '], "");
    [("anima", "Anima"), ("illustrious", "Illustrious"), ("noob", "NoobAI"), ("pony", "Pony"), ("qwenimage", "Qwen-Image"), ("zimage", "Z-Image"), ("flux", "Flux"), ("sdxl", "SDXL"), ("wan2", "Wan"), ("wanvideo", "Wan"), ("sdv1", "SD 1.5"), ("sd15", "SD 1.5")]
        // « Animagine » est un SDXL, « animation » n'est rien.
        .into_iter().find(|(word, _)| text.contains(word) && !(*word == "anima" && (text.contains("animagine") || text.contains("animat")))).map(|(_, f)| f)
}

// ───────────── Miniatures ─────────────
static PICTURES: Mutex<Option<HashMap<String, PathBuf>>> = Mutex::new(None);
/// L'image qui porte le même nom que le fichier : « x.png », ou « x.preview.png ».
fn picture_beside(path: &Path) -> Option<String> {
    let name = path.file_stem()?.to_string_lossy().into_owned();
    let found = IMAGE_EXTENSIONS.iter().flat_map(|e| [format!("{name}.{e}"), format!("{name}.preview.{e}")]).map(|n| path.with_file_name(n)).find(|p| p.is_file())?;
    let id = hash(&found.to_string_lossy());
    PICTURES.lock().get_or_insert_default().insert(id.clone(), found);
    Some(format!("jcs://model/{id}"))
}
pub fn picture(id: &str) -> Option<PathBuf> {
    PICTURES.lock().as_ref()?.get(id).cloned()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_both_kinds_of_lists() {
        let info = json!({ "input": { "required": { "a": [["x", "y"], {}], "b": ["COMBO", { "options": ["z"] }], "c": ["INT", {}] } } });
        assert_eq!(choices(&info, "a"), ["x", "y"]);
        assert_eq!(choices(&info, "b"), ["z"]);
        assert!(choices(&info, "c").is_empty() && choices(&Value::Null, "a").is_empty());
    }
    #[test]
    fn recognises_families() {
        let keys = |list: &[&str]| family_of_header(&Value::Object(list.iter().map(|k| ((*k).to_owned(), json!({}))).collect()));
        assert_eq!(keys(&["blocks.0.cross_attn.q_proj.lora_A.weight"]), Some("Anima"));
        assert_eq!(keys(&["lora_unet_blocks_3_adaln_modulation_cross_attn_1.lora_down.weight"]), Some("Anima"));
        assert_eq!(keys(&["blocks.0.self_attn.q.lora_down.weight"]), Some("Wan"));
        assert_eq!(keys(&["lora_unet_double_blocks_0_img_attn_proj.lora_down.weight"]), Some("Flux"));
        assert_eq!(keys(&["lora_te2_text_model_encoder_layers_0.lora_down.weight"]), Some("SDXL"));
        assert_eq!(keys(&["other"]), None);
        assert_eq!(family_of_header(&json!({ "__metadata__": { "ss_base_model_version": "anima" } })), Some("Anima"));
        assert_eq!(family_of_name("waiIllustrious_v140"), Some("Illustrious"));
        assert_eq!([family_of_name("animagineXL"), family_of_name("AnimateDiff")], [None, None]);
    }
}
