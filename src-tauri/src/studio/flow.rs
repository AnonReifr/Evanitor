//! Un workflow et sa correspondance avec l'interface (`resources/workflows/*.json`, ou les miens dans le dossier de l'app).
//! `map` dit quel nœud et quelle entrée reçoivent chaque réglage. En ajouter un ne demande aucun code.
use std::path::PathBuf;

use serde_json::{Map, Value, json};

use crate::core::data_dir;
use crate::error::{Res, app, fail};
use crate::re;
use crate::rules::images::has;
use crate::util::{Js, is_match, number};

const BUILT_IN: [&str; 2] = [include_str!("../../../resources/workflows/bleh.json"), include_str!("../../../resources/workflows/bleh-image.json")];
pub const DEFAULT: &str = "bleh";

// ───────────── Liste ─────────────
/// Ajoute à une base ce qu'une variante change. « null » retire.
fn overlay(base: &mut Value, more: &Value) {
    match (base.as_object_mut(), more.as_object()) {
        (Some(a), Some(b)) => for (key, value) in b {
            if value.is_null() {
                a.shift_remove(key);
            } else {
                overlay(a.entry(key).or_insert(Value::Null), value);
            }
        },
        _ => *base = more.clone(),
    }
}
pub fn folder() -> PathBuf {
    data_dir().join("workflows")
}
fn read_all() -> Vec<Value> {
    let mut found: Vec<Value> = BUILT_IN.iter().map(|t| serde_json::from_str(t).expect("built-in workflow")).collect();
    let mut files: Vec<PathBuf> = std::fs::read_dir(folder()).into_iter().flatten().flatten().map(|f| f.path()).filter(|p| p.extension().is_some_and(|e| e == "json")).collect();
    files.sort();
    for path in files {
        let own = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok());
        if let Some(mut flow) = own.filter(|f| f["id"].is_string() && f["map"].is_object()) {
            flow["mine"] = json!(true);
            found.push(flow);
        }
    }
    let bases = found.clone();
    found.into_iter().filter_map(|flow| {
        let Some(name) = flow["extends"].as_str() else { return Some(flow) };
        let mut whole = bases.iter().find(|b| b["id"] == name)?.clone();
        overlay(&mut whole, &flow);
        Some(whole)
    }).filter(|f| f["graph"].is_object()).collect()
}
pub fn all() -> Vec<Value> {
    read_all()
}
pub fn get(id: &str) -> Res<Value> {
    all().into_iter().find(|f| f["id"] == id).ok_or_else(|| app("This workflow is no longer in the app. Pick another preset."))
}
/// Le texte de « Bleh » pour les retouches, avec mon style autour du prompt.
pub fn built_in() -> String {
    let flow: Value = serde_json::from_str(BUILT_IN[0]).expect("built-in workflow");
    let mut graph = flow["graph"].clone();
    put(&mut graph, &flow["map"]["prompt"], &json!(format!("{},\n1girl", flow["qualityTags"].str())));
    graph.to_string()
}

// ───────────── Remplir ─────────────
/// Une place « ["12", "seed"] », ou plusieurs.
fn spots(place: &Value) -> Vec<(String, String)> {
    let one = |p: &Value| Some((p[0].opt_text()?, p[1].as_str()?.to_owned()));
    if place[0].is_array() { place.items().iter().filter_map(one).collect() } else { one(place).into_iter().collect() }
}
fn put(graph: &mut Value, place: &Value, value: &Value) {
    for (node, input) in spots(place) {
        if graph[&node]["inputs"].is_object() {
            graph[&node]["inputs"][&input] = value.clone();
        }
    }
}
/// Ce que porte le premier nœud de cette place.
pub fn at<'a>(flow: &'a Value, place: &Value) -> &'a Value {
    static NONE: Value = Value::Null;
    spots(place).first().map_or(&NONE, |(node, input)| &flow["graph"][node]["inputs"][input])
}
/// Le type du nœud et le nom de son entrée : de quoi demander la liste des choix à ComfyUI.
pub fn field(flow: &Value, place: &Value) -> Option<(String, String)> {
    let (node, input) = spots(place).into_iter().next()?;
    Some((flow["graph"][&node]["class_type"].opt_text()?, input))
}
/// Chaîne les LoRA allumées entre leur source et ce qui s'en sert. Aucune : la source y va tout droit.
fn link_loras(graph: &mut Value, map: &Value, loras: &[Value]) {
    if !map.is_object() {
        return;
    }
    let nodes = graph.as_object_mut().expect("graph");
    for old in map["nodes"].items() {
        nodes.shift_remove(old.str());
    }
    let class = map["class"].str();
    let (mut model, mut clip) = (map["from"]["model"].clone(), map["from"]["clip"].clone());
    for (i, lora) in loras.iter().filter(|l| l["on"] != false && !l["name"].str().is_empty()).enumerate() {
        let id = format!("jcs-lora-{}", i + 1);
        let strength = lora["strength"].num().map_or(json!(1), number);
        let mut inputs = json!({ "lora_name": lora["name"], "strength_model": strength, "model": model });
        if class == "LoraLoader" {
            inputs["strength_clip"] = strength;
            inputs["clip"] = clip.clone();
            clip = json!([id, 1]);
        }
        nodes.insert(id.clone(), json!({ "class_type": class, "inputs": inputs }));
        model = json!([id, 0]);
    }
    put(graph, &map["to"]["model"], &model);
    put(graph, &map["to"]["clip"], &clip);
}
/// Le graphe prêt à partir. settings : les réglages de l'interface ; image : le nom rendu par ComfyUI ; save : le début du nom du fichier.
pub fn build(flow: &Value, settings: &Value, image: Option<&str>, save: &str) -> Res<Value> {
    let map = &flow["map"];
    let mut graph = flow["graph"].clone();
    let mut set = |key: &str, value: &Value| {
        if !value.is_null() && value != "" {
            put(&mut graph, &map[key], value);
        }
    };
    set("prompt", &json!(settings["prompt"].str()));
    for key in ["model", "steps", "cfg", "sampler", "scheduler", "seed", "denoise"] {
        set(key, &settings[key]);
    }
    let format = settings["format"].str();
    let own = flow["formats"].items().iter().find(|f| f["value"] == format && f["width"].is_number());
    let side = |v: &Value| v.num().filter(|n| *n > 0.0).map(|n| ((n / 8.0).round() as i64 * 8).clamp(64, 4096));
    if format == "custom" || own.is_some() || map["format"].is_null() {
        let from = own.unwrap_or(settings);
        if let (Some(w), Some(h)) = (side(&from["width"]), side(&from["height"])) {
            set("width", &json!(w));
            set("height", &json!(h));
        }
    } else {
        set("format", &settings["format"]);
    }
    put(&mut graph, &map["negative"], &json!(settings["negative"].str()));
    if !map["image"].is_null() {
        let Some(name) = image else { return fail("Choose the image to start from.") };
        put(&mut graph, &map["image"], &json!(name));
    }
    if !save.is_empty() {
        put(&mut graph, &map["save"], &json!(save));
    }
    for field in map["more"].items() {
        let value = &settings["more"][field["key"].str()];
        if value.truthy() {
            put(&mut graph, &field["at"], value);
        }
    }
    link_loras(&mut graph, &map["loras"], settings["loras"].items());
    Ok(graph)
}
pub fn classes(graph: &Value) -> Vec<String> {
    let mut found: Vec<String> = graph.as_object().into_iter().flat_map(|g| g.values()).filter_map(|n| n["class_type"].opt_text()).collect();
    found.sort();
    found.dedup();
    found
}
/// Taille que donnera le sélecteur de format de ComfyUI : « 3:4 (Portrait Standard) », des mégapixels, un multiple.
pub fn size_of(format: &str, megapixels: f64, multiple: f64) -> Option<(i64, i64)> {
    let (w, h) = format.split_whitespace().next()?.split_once(':')?;
    let ratio = w.parse::<f64>().ok()? / h.parse::<f64>().ok()?;
    let area = megapixels * 1024.0 * 1024.0;
    let near = |v: f64| ((v / multiple).round() * multiple) as i64;
    Some((near((area * ratio).sqrt()), near((area / ratio).sqrt())))
}

// ───────────── Un workflow importé ─────────────
fn link(value: &Value) -> Option<(String, i64)> {
    let l = value.as_array().filter(|l| l.len() == 2)?;
    Some((l[0].opt_text()?, l[1].as_i64()?))
}
/// Suit un lien jusqu'au nœud qui porte le texte.
fn text_node(graph: &Value, from: &Value, depth: u8) -> Option<Value> {
    let (id, _) = link(from).filter(|_| depth < 7)?;
    let inputs = graph[&id]["inputs"].as_object()?;
    if inputs.get("wildcard_text").is_some_and(Value::is_string) {
        return Some(json!([[id, "wildcard_text"], [id, "populated_text"]]));
    }
    if let Some(key) = ["text", "prompt", "positive_prompt", "text_g"].into_iter().find(|k| inputs.get(*k).is_some_and(Value::is_string)) {
        return Some(json!([[id, key]]));
    }
    inputs.values().find_map(|l| text_node(graph, l, depth + 1))
}
/// La correspondance déduite d'un workflow exporté avec « Export (API) ». Ce qui n'est pas trouvé reste comme dans le fichier.
pub fn understand(text: &str, name: &str) -> Result<Value, &'static str> {
    let graph: Value = serde_json::from_str(text).map_err(|_| "This file isn’t valid JSON.")?;
    if graph["nodes"].is_array() {
        return Err("This workflow is in UI format. Export it with “Export (API)” in ComfyUI.");
    }
    let nodes = graph.as_object().filter(|o| !o.is_empty() && o.values().all(|n| n["class_type"].truthy() && n["inputs"].is_object())).ok_or("ComfyUI workflow not recognised: use “Export (API)”.")?;
    let (sampler_id, sampler) = nodes.iter().find(|(_, n)| has(n, "positive") && has(n, "negative") && (has(n, "seed") || has(n, "noise_seed")))
        .or_else(|| nodes.iter().find(|(_, n)| has(n, "seed") || has(n, "noise_seed"))).ok_or("No sampler found in this workflow.")?;
    let mut map = Map::new();
    let mut keep = |key: &str, place: Option<Value>| { if let Some(place) = place { map.insert(key.into(), place); } };
    let prompt = text_node(&graph, &sampler["inputs"]["positive"], 0).ok_or("The prompt’s text node wasn’t found in this workflow.")?;
    let negative = text_node(&graph, &sampler["inputs"]["negative"], 0).filter(|n| *n != prompt);
    keep("prompt", Some(prompt));
    keep("negative", negative);
    // Une valeur reliée à un autre nœud se règle là où elle est écrite.
    let value_at = |wanted: &[&str]| -> Option<Value> {
        let seen = |id: &str, n: &Value| wanted.iter().find(|k| has(n, k) && !n["inputs"][**k].is_array()).map(|k| json!([id, k]));
        seen(sampler_id, sampler).or_else(|| nodes.iter().find_map(|(id, n)| seen(id, n)))
    };
    keep("seed", value_at(&["seed", "noise_seed"]));
    keep("steps", value_at(&["steps"]));
    keep("cfg", value_at(&["cfg"]));
    keep("sampler", value_at(&["sampler_name"]));
    keep("scheduler", value_at(&["scheduler"]));
    keep("model", value_at(&["unet_name", "ckpt_name"]));
    keep("format", value_at(&["aspect_ratio"]));
    keep("megapixels", value_at(&["megapixels"]));
    keep("multiple", value_at(&["multiple"]));
    keep("save", value_at(&["filename_prefix"]));
    let latent = nodes.iter().find(|(_, n)| is_match(re!("(?i)Empty.*Latent"), n["class_type"].str()) && has(n, "width"));
    keep("width", latent.map(|(id, _)| json!([id, "width"])));
    keep("height", latent.map(|(id, _)| json!([id, "height"])));
    let source = nodes.iter().find(|(_, n)| n["class_type"] == "LoadImage");
    keep("image", source.map(|(id, _)| json!([id, "image"])));
    keep("denoise", source.and_then(|_| value_at(&["denoise"])));
    let more: Vec<Value> = nodes.iter().flat_map(|(id, n)| [("vae_name", "VAE", "vae"), ("control_net_name", "ControlNet", "controlnet")].into_iter().filter(|(k, ..)| n["inputs"][*k].is_string()).map(move |(k, label, key)| json!({ "key": format!("{key}-{id}"), "label": label, "at": [id, k] }))).collect();
    if !more.is_empty() {
        keep("more", Some(json!(more)));
    }
    let (chain, loras) = lora_chain(&graph, nodes);
    keep("loras", chain);
    let all = classes(&graph).join(" ");
    let mode = if is_match(re!("(?i)video|animat"), &all) { "video" } else if is_match(re!("(?i)kontext|ImageEdit|ReferenceLatent"), &all) { "edit" } else if source.is_some() { "image" } else { "text" };
    let mut flow = json!({ "name": name, "mode": mode, "map": map, "graph": graph });
    let get = |key: &str| at(&flow, &flow["map"][key]).clone();
    let mut preset = json!({ "loras": loras });
    for key in ["model", "steps", "cfg", "sampler", "scheduler", "denoise", "negative", "format"] {
        let value = get(key);
        if !value.is_null() && !value.is_array() {
            preset[key] = value;
        }
    }
    let (w, h) = (get("width"), get("height"));
    let formats = if preset["format"].is_string() {
        json!([])
    } else if let (Some(w), Some(h)) = (w.num(), h.num()) {
        // Les trois formats à la surface que le workflow utilise déjà.
        let megapixels = w * h / 1024.0 / 1024.0;
        let made: Vec<Value> = [("Portrait", "3:4"), ("Landscape", "16:9"), ("Square", "1:1")].into_iter().filter_map(|(label, ratio)| size_of(ratio, megapixels, 16.0).map(|(w, h)| json!({ "label": label, "value": ratio, "width": w, "height": h }))).collect();
        preset["format"] = json!("custom");
        preset["width"] = number(w);
        preset["height"] = number(h);
        json!(made)
    } else {
        json!([])
    };
    flow["formats"] = formats;
    flow["preset"] = preset;
    Ok(flow)
}
/// Les LoRA déjà en place et ce qui les entoure ; sans aucune, l'endroit où en brancher.
fn lora_chain(graph: &Value, nodes: &Map<String, Value>) -> (Option<Value>, Vec<Value>) {
    let is_lora = |id: &str| matches!(graph[id]["class_type"].str(), "LoraLoader" | "LoraLoaderModelOnly");
    let mut chain: Vec<&String> = Vec::new();
    // La première : celle dont le modèle ne vient pas d'une autre.
    let first = nodes.iter().find(|(id, n)| is_lora(id) && link(&n["inputs"]["model"]).is_some_and(|(from, _)| !is_lora(&from))).map(|(id, _)| id);
    let mut next = first;
    while let Some(id) = next.filter(|id| !chain.contains(id)) {
        chain.push(id);
        next = nodes.iter().find(|(o, n)| is_lora(o) && link(&n["inputs"]["model"]).is_some_and(|(from, _)| from == *id)).map(|(o, _)| o);
    }
    let (class, from) = if let Some(id) = first {
        (graph[id]["class_type"].clone(), json!({ "model": graph[id]["inputs"]["model"], "clip": graph[id]["inputs"]["clip"] }))
    } else if let Some((id, _)) = nodes.iter().find(|(_, n)| has(n, "ckpt_name")) {
        (json!("LoraLoader"), json!({ "model": [id, 0], "clip": [id, 1] }))
    } else if let Some((id, _)) = nodes.iter().find(|(_, n)| has(n, "unet_name")) {
        (json!("LoraLoaderModelOnly"), json!({ "model": [id, 0] }))
    } else {
        return (None, Vec::new());
    };
    let users = |output: i64, source: &Value| -> Vec<Value> {
        let source = link(source);
        nodes.iter().filter(|(id, _)| !chain.contains(id)).flat_map(|(id, n)| n["inputs"].as_object().into_iter().flatten().filter(|(_, v)| {
            link(v).is_some_and(|(from, out)| if chain.is_empty() { Some((from, out)) == source } else { out == output && chain.iter().any(|c| **c == from) })
        }).map(move |(input, _)| json!([id, input]))).collect()
    };
    let to = json!({ "model": users(0, &from["model"]), "clip": users(1, &from["clip"]) });
    let loras = chain.iter().map(|id| json!({ "name": graph[id.as_str()]["inputs"]["lora_name"], "strength": graph[id.as_str()]["inputs"]["strength_model"].num().map_or(json!(1), number), "on": true })).collect();
    (Some(json!({ "class": class, "nodes": chain, "from": from, "to": to })), loras)
}
/// Range un workflow importé avec sa correspondance. Un nom déjà pris reçoit un numéro.
pub fn install(text: &str, name: &str) -> Res<Value> {
    let mut flow = understand(text, name).map_err(app)?;
    std::fs::create_dir_all(folder())?;
    let base = crate::util::replace_all(re!("[^a-z0-9]+"), &name.to_lowercase(), |_| "-".into()).trim_matches('-').to_owned();
    let base = if base.is_empty() { "workflow".to_owned() } else { base };
    let taken = all();
    let id = std::iter::once(base.clone()).chain((2..).map(|n| format!("{base}-{n}"))).find(|id| taken.iter().all(|f| f["id"] != **id)).expect("endless");
    flow["id"] = json!(id);
    std::fs::write(folder().join(format!("{id}.json")), serde_json::to_vec_pretty(&flow)?)?;
    Ok(flow)
}
pub fn remove(id: &str) -> Res<()> {
    let flow = get(id)?;
    if flow["mine"] != true || id.contains(['/', '\\', '.']) {
        return fail("This workflow belongs to the app.");
    }
    Ok(std::fs::remove_file(folder().join(format!("{id}.json")))?)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn bleh() -> Value {
        serde_json::from_str(BUILT_IN[0]).unwrap()
    }
    fn image() -> Value {
        let mut whole = bleh();
        overlay(&mut whole, &serde_json::from_str(BUILT_IN[1]).unwrap());
        whole
    }
    /// Tous les liens du graphe mènent à un nœud qui existe.
    fn whole(graph: &Value) {
        for (id, node) in graph.as_object().unwrap() {
            for (key, value) in node["inputs"].as_object().unwrap() {
                if let Some((from, _)) = link(value) {
                    assert!(graph[&from].is_object(), "{id}.{key} → {from}");
                }
            }
        }
    }
    #[test]
    fn fills_both_texts_and_the_format() {
        let flow = bleh();
        let g = build(&flow, &json!({ "prompt": "1girl", "format": "16:9 (Widescreen)", "seed": 7, "steps": 20, "cfg": 2, "sampler": "euler", "scheduler": "normal", "loras": flow["preset"]["loras"] }), None, "JanitorStudio/x").unwrap();
        assert_eq!([&g["18"]["inputs"]["wildcard_text"], &g["18"]["inputs"]["populated_text"]], ["1girl", "1girl"]);
        assert_eq!(g["17"]["inputs"]["aspect_ratio"], "16:9 (Widescreen)");
        assert_eq!([&g["12"]["inputs"]["seed"], &g["12"]["inputs"]["steps"], &g["12"]["inputs"]["cfg"]], [7, 20, 2]);
        assert_eq!(g["16"]["inputs"]["width"], json!(["17", 0]));
        assert_eq!(g["14"]["inputs"]["filename_prefix"], "JanitorStudio/x");
        whole(&g);
        let g = build(&flow, &json!({ "prompt": "a", "format": "custom", "width": 835, "height": 1216 }), None, "").unwrap();
        assert_eq!([&g["16"]["inputs"]["width"], &g["16"]["inputs"]["height"]], [832, 1216]);
    }
    #[test]
    fn the_chain_holds_with_any_number_of_loras() {
        let flow = bleh();
        for count in [0, 1, 5, 8] {
            let loras: Vec<Value> = (0..count).map(|i| json!({ "name": format!("{i}.safetensors"), "strength": 0.25, "on": true })).collect();
            let g = build(&flow, &json!({ "prompt": "a", "loras": loras }), None, "").unwrap();
            whole(&g);
            // Du modèle au sampler, on repasse par toutes, dans l'ordre.
            let (mut at, mut seen) = (g["18"]["inputs"]["model"].clone(), Vec::new());
            while let Some((id, _)) = link(&at) {
                if id == "4" { break }
                seen.push(g[&id]["inputs"]["lora_name"].text());
                assert_eq!(link(&g[&id]["inputs"]["clip"]).unwrap().0, link(&g[&id]["inputs"]["model"]).unwrap().0);
                at = g[&id]["inputs"]["model"].clone();
            }
            seen.reverse();
            assert_eq!(seen, (0..count).map(|i| format!("{i}.safetensors")).collect::<Vec<_>>());
        }
        let g = build(&flow, &json!({ "prompt": "a", "loras": [{ "name": "a", "strength": 1, "on": false }, { "name": "b", "strength": 1.35, "on": true }] }), None, "").unwrap();
        assert_eq!(g.to_string().matches("LoraLoader").count(), 1);
        assert_eq!(g["jcs-lora-1"]["inputs"]["strength_clip"], 1.35);
    }
    #[test]
    fn starts_from_an_image() {
        let flow = image();
        assert!(build(&flow, &json!({ "prompt": "a" }), None, "").is_err());
        let g = build(&flow, &json!({ "prompt": "a", "denoise": 0.4, "format": "1:1 (Square)" }), Some("x.png [temp]"), "").unwrap();
        whole(&g);
        assert_eq!([&g["20"]["inputs"]["image"], &g["12"]["inputs"]["latent_image"][0]], ["x.png [temp]", "22"]);
        assert_eq!(g["12"]["inputs"]["denoise"], 0.4);
        assert!(g["16"].is_null());
    }
    #[test]
    fn knows_the_size_of_a_format() {
        assert_eq!(size_of("3:4 (Portrait Standard)", 1.2, 8.0), Some((968, 1296)));
        assert_eq!(size_of("16:9 (Widescreen)", 1.2, 8.0), Some((1496, 840)));
        assert_eq!(size_of("1:1 (Square)", 1.2, 8.0), Some((1120, 1120)));
    }
    #[test]
    fn understands_an_exported_workflow() {
        // « Bleh » relu comme un fichier inconnu retrouve la même correspondance.
        let flow = bleh();
        let found = understand(&flow["graph"].to_string(), "Mine").unwrap();
        for key in ["prompt", "model", "format", "width", "seed", "steps", "cfg", "sampler", "scheduler", "save", "loras"] {
            assert_eq!(found["map"][key], flow["map"][key], "{key}");
        }
        assert_eq!(found["preset"]["loras"], flow["preset"]["loras"]);
        assert_eq!(found["mode"], "text");
        // Un workflow SDXL tout simple, sans LoRA : elles se branchent quand même.
        let plain = json!({
            "4": { "class_type": "CheckpointLoaderSimple", "inputs": { "ckpt_name": "x.safetensors" } },
            "5": { "class_type": "EmptyLatentImage", "inputs": { "width": 832, "height": 1216, "batch_size": 1 } },
            "6": { "class_type": "CLIPTextEncode", "inputs": { "text": "a", "clip": ["4", 1] } }, "7": { "class_type": "CLIPTextEncode", "inputs": { "text": "bad", "clip": ["4", 1] } },
            "3": { "class_type": "KSampler", "inputs": { "seed": 1, "steps": 20, "cfg": 7, "sampler_name": "euler", "scheduler": "normal", "denoise": 1, "model": ["4", 0], "positive": ["6", 0], "negative": ["7", 0], "latent_image": ["5", 0] } },
            "8": { "class_type": "VAEDecode", "inputs": { "samples": ["3", 0], "vae": ["4", 2] } }, "9": { "class_type": "SaveImage", "inputs": { "filename_prefix": "x", "images": ["8", 0] } }
        });
        let found = understand(&plain.to_string(), "SDXL").unwrap();
        assert_eq!(found["map"]["negative"], json!([["7", "text"]]));
        assert_eq!(found["formats"][0]["width"].as_i64().unwrap() % 16, 0);
        let g = build(&found, &json!({ "prompt": "cat", "negative": "dog", "format": "1:1", "loras": [{ "name": "l", "strength": 0.5, "on": true }] }), None, "").unwrap();
        whole(&g);
        assert_eq!(g["3"]["inputs"]["model"], json!(["jcs-lora-1", 0]));
        assert_eq!([&g["6"]["inputs"]["clip"], &g["7"]["inputs"]["clip"]], [&json!(["jcs-lora-1", 1]), &json!(["jcs-lora-1", 1])]);
        assert_eq!(g["8"]["inputs"]["vae"], json!(["4", 2]));
        assert!(understand("{\"nodes\":[]}", "x").is_err());
    }
}
