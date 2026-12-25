//! Workflow ComfyUI : lu et rempli, jamais inventé.
use serde_json::{Value, json};

use crate::re;
use crate::util::{Js, is_match};

fn graph_of(text: &str) -> Result<Value, &'static str> {
    let graph: Value = serde_json::from_str(text).map_err(|_| "The ComfyUI workflow isn’t valid JSON.")?;
    if graph["nodes"].is_array() {
        return Err("This workflow is in UI format. Export it with “Export (API)” in ComfyUI.");
    }
    let nodes = graph.as_object().filter(|o| !o.is_empty() && o.values().all(|n| n["class_type"].truthy() && n["inputs"].is_object()));
    if nodes.is_none() {
        return Err("ComfyUI workflow not recognised: use “Export (API)”.");
    }
    Ok(graph)
}
pub fn has(node: &Value, key: &str) -> bool {
    node["inputs"].as_object().is_some_and(|i| i.contains_key(key))
}
/// Suit les liens jusqu'au nœud qui porte le texte.
fn set_text(graph: &mut Value, link: &Value, text: &str, depth: u8) -> bool {
    let Some(id) = link.as_array().and_then(|l| l.first()).map(Js::text).filter(|_| depth <= 6) else { return false };
    if !graph[&id].is_object() {
        return false;
    }
    if graph[&id]["inputs"]["text"].is_string() {
        graph[&id]["inputs"]["text"] = json!(text);
        return true;
    }
    // Impact Pack : le texte tapé, et sa version aux jokers remplacés.
    if graph[&id]["inputs"]["wildcard_text"].is_string() {
        graph[&id]["inputs"]["wildcard_text"] = json!(text);
        graph[&id]["inputs"]["populated_text"] = json!(text);
        return true;
    }
    let next: Vec<Value> = graph[&id]["inputs"].as_object().map(|i| i.values().cloned().collect()).unwrap_or_default();
    next.iter().any(|l| set_text(graph, l, text, depth + 1))
}

/// Les marqueurs %PROMPT%, %NEGATIVE%, %SEED%, %WIDTH% et %HEIGHT% sont prioritaires ; sinon on suit les liens du premier sampler.
pub fn prepare_workflow(text: &str, input: &Value) -> Result<Value, &'static str> {
    let mut graph = graph_of(text)?;
    let (prompt, negative) = (input["prompt"].str(), input["negative"].str());
    let mut found = false;
    for node in graph.as_object_mut().expect("checked").values_mut() {
        for value in node["inputs"].as_object_mut().expect("checked").values_mut() {
            let Some(old) = value.as_str() else { continue };
            let next = match old {
                "%PROMPT%" => input["prompt"].clone(),
                "%NEGATIVE%" => input["negative"].clone(),
                "%SEED%" => input["seed"].clone(),
                "%WIDTH%" => input["width"].clone(),
                "%HEIGHT%" => input["height"].clone(),
                _ if old.contains("%PROMPT%") || old.contains("%NEGATIVE%") => json!(old.replacen("%PROMPT%", prompt, 1).replacen("%NEGATIVE%", negative, 1)),
                _ => continue,
            };
            *value = next;
            found = true;
        }
    }
    let keys: Vec<String> = graph.as_object().expect("checked").keys().cloned().collect();
    if !found {
        let sampler = keys.iter().find(|k| has(&graph[*k], "positive") && has(&graph[*k], "negative") && (has(&graph[*k], "seed") || has(&graph[*k], "noise_seed")))
            .ok_or("No sampler found. Add the %PROMPT%, %NEGATIVE% and %SEED% markers to the workflow.")?;
        let (positive, other) = (graph[sampler]["inputs"]["positive"].clone(), graph[sampler]["inputs"]["negative"].clone());
        if !set_text(&mut graph, &positive, prompt, 0) {
            return Err("Prompt positif introuvable. Ajoute le marqueur %PROMPT%.");
        }
        set_text(&mut graph, &other, negative, 0);
        let seed = if has(&graph[sampler], "seed") { "seed" } else { "noise_seed" };
        graph[sampler]["inputs"][seed] = input["seed"].clone();
        if let Some(latent) = keys.iter().find(|k| is_latent(&graph[*k]) && has(&graph[*k], "width")) {
            // Même reliée à un sélecteur de format, la taille demandée ici l'emporte.
            graph[latent]["inputs"]["width"] = input["width"].clone();
            graph[latent]["inputs"]["height"] = input["height"].clone();
        }
    }
    // Steps, sampler et scheduler, seulement là où ce sont des valeurs et non des liens.
    if let Some(k) = keys.iter().find(|k| has(&graph[*k], "sampler_name") || has(&graph[*k], "scheduler")) {
        for (name, wanted) in [("steps", "steps"), ("sampler_name", "sampler"), ("scheduler", "scheduler")] {
            let value = &input[wanted];
            if !value.is_null() && value != "" && has(&graph[k], name) && !graph[k]["inputs"][name].is_array() {
                graph[k]["inputs"][name] = value.clone();
            }
        }
    }
    Ok(graph)
}
/// Le workflow de mes images, appliqué à une zone d'une image : même modèle, mêmes LoRA, même sampler. Rien d'autre n'est lancé.
/// input : prompt, negative, seed, width, height, image et mask (noms rendus par ComfyUI), strength.
#[cfg(desktop)]
pub fn detail_workflow(text: &str, input: &Value) -> Result<Value, &'static str> {
    let mut graph = prepare_workflow(text, input)?;
    let nodes = graph.as_object().expect("checked");
    let sampler = nodes.iter().find(|(_, n)| has(n, "latent_image") && has(n, "denoise")).map(|(k, _)| k.clone()).ok_or("Your workflow’s sampler can’t redo part of an image: it needs a KSampler with “denoise”.")?;
    let decoder = nodes.values().find(|n| has(n, "samples") && has(n, "vae")).ok_or("Your workflow has no VAE Decode.")?;
    let (kind, vae) = (decoder["class_type"].clone(), decoder["inputs"]["vae"].clone());
    let mut add = |id: &str, class: Value, inputs: Value| graph[id] = json!({ "class_type": class, "inputs": inputs });
    add("jcs-image", json!("LoadImage"), json!({ "image": input["image"] }));
    add("jcs-mask-file", json!("LoadImage"), json!({ "image": input["mask"] }));
    add("jcs-mask", json!("ImageToMask"), json!({ "image": ["jcs-mask-file", 0], "channel": "red" }));
    add("jcs-encode", json!("VAEEncode"), json!({ "pixels": ["jcs-image", 0], "vae": vae }));
    add("jcs-latent", json!("SetLatentNoiseMask"), json!({ "samples": ["jcs-encode", 0], "mask": ["jcs-mask", 0] }));
    add("jcs-decode", kind, json!({ "samples": [sampler, 0], "vae": vae }));
    add("jcs-out", json!("PreviewImage"), json!({ "images": ["jcs-decode", 0] }));
    graph[&sampler]["inputs"]["latent_image"] = json!(["jcs-latent", 0]);
    graph[&sampler]["inputs"]["denoise"] = input["strength"].clone();
    // Seulement ce qui mène au résultat : ni les enregistrements du workflow, ni ses autres sorties.
    let (mut kept, mut todo) = (serde_json::Map::new(), vec!["jcs-out".to_owned()]);
    while let Some(id) = todo.pop() {
        if kept.contains_key(&id) || !graph[&id].is_object() {
            continue;
        }
        let node = graph[&id].clone();
        todo.extend(node["inputs"].as_object().into_iter().flat_map(|i| i.values()).filter_map(|v| v.as_array().filter(|l| l.len() == 2 && l[1].is_number()).map(|l| l[0].text())));
        kept.insert(id, node);
    }
    Ok(Value::Object(kept))
}
/// Texte positif d'un workflow que j'ai lancé dans ComfyUI.
#[cfg(desktop)]
fn positive_text(graph: &Value, link: &Value, depth: u8) -> Option<String> {
    let id = link.as_array()?.first().map(Js::text).filter(|_| depth <= 6)?;
    let inputs = &graph[&id]["inputs"];
    [&inputs["text"], &inputs["wildcard_text"]].into_iter().find_map(|t| t.as_str().map(str::to_owned))
        .or_else(|| inputs.as_object()?.values().find_map(|l| positive_text(graph, l, depth + 1)))
}
/// Remplacer tout le texte d'un workflow perdrait mon style : ce que j'écris avant « 1girl » (score_9, masterpiece…) et mes LoRA
/// en « <lora:…> » restent autour du nouveau prompt. Les mentions NSFW, non : ces images vont sur Janitor.
#[cfg(desktop)]
pub fn keep_style(workflow: &str, prompt: &str) -> String {
    let Ok(graph) = graph_of(workflow) else { return prompt.to_owned() };
    let old = graph.as_object().into_iter().flat_map(|g| g.values()).find(|n| has(n, "positive")).and_then(|n| positive_text(&graph, &n["inputs"]["positive"], 0)).unwrap_or_default();
    let subject = re!(r"(?i)\(*\b(?:\d\+?(?:girl|boy)s?|solo)\b").find(&old).ok().flatten().map_or(0, |m| m.start());
    let tags: Vec<&str> = old[..subject].split(',').map(str::trim).filter(|t| !t.is_empty() && !t.contains("<lora:") && !is_match(re!(r"(?i)^\W*(?:nsfw|explicit|questionable|uncensored|nude)\b"), t)).collect();
    // Déjà dans mon prompt : je l'ai collé en entier.
    let has_style = tags.first().is_none_or(|first| prompt.contains(first));
    let loras: Vec<&str> = re!(r"<lora:[^>]+>").find_iter(&old).flatten().map(|m| m.as_str()).filter(|l| !prompt.contains(l)).collect();
    let mut parts = vec![prompt.trim().to_owned()];
    if !has_style {
        parts.insert(0, format!("{},\n", tags.join(", ")));
    }
    parts.extend(loras.iter().map(|l| (*l).to_owned()));
    parts.join(" ").replace("\n ", "\n")
}
/// Le dernier workflow que j'ai lancé moi-même dans ComfyUI et qui a donné une image.
pub fn last_workflow(history: &Value, own: &str) -> Option<String> {
    let mut runs: Vec<&Value> = history.as_object()?.values().filter(|r| r["prompt"][3]["client_id"] != own && r["status"]["status_str"] != "error").collect();
    runs.sort_by_key(|r| std::cmp::Reverse(r["prompt"][0].as_i64().unwrap_or(0)));
    let sample = json!({ "prompt": "x", "negative": "x", "width": 512, "height": 512, "seed": 1 });
    runs.into_iter().filter(|r| r["outputs"].as_object().is_some_and(|o| o.values().any(|n| !n["images"].items().is_empty())))
        .map(|r| r["prompt"][2].to_string()).find(|text| prepare_workflow(text, &sample).is_ok())
}
fn is_latent(node: &Value) -> bool {
    is_match(re!("(?i)Empty.*Latent"), node["class_type"].str())
}

/// Ce que le workflow utilise : modèle, VAE, LoRA, sampler. Lecture seule.
pub fn workflow_info(text: &str) -> Value {
    let mut info = json!({ "checkpoint": null, "vae": null, "loras": [], "sampler": null, "scheduler": null, "steps": null, "width": null, "height": null });
    let Ok(graph) = serde_json::from_str::<Value>(text) else { return info };
    if graph["nodes"].is_array() {
        return info;
    }
    let mut fill = |key: &str, value: &Value| {
        if info[key].is_null() && ((value.is_string() && value != "") || value.is_number()) {
            info[key] = value.clone();
        }
    };
    let mut loras = Vec::new();
    for node in graph.as_object().into_iter().flat_map(|g| g.values()) {
        let i = &node["inputs"];
        let text = |key: &str| if i[key].is_string() { &i[key] } else { &Value::Null };
        let num = |key: &str| if i[key].is_number() { &i[key] } else { &Value::Null };
        fill("checkpoint", text("ckpt_name"));
        fill("checkpoint", text("unet_name"));
        fill("vae", text("vae_name"));
        if text("lora_name").truthy() {
            let strength = [num("strength_model"), num("strength")].into_iter().find(|v| !v.is_null()).cloned().unwrap_or(json!(1));
            loras.push(json!({ "name": i["lora_name"], "strength": strength }));
        }
        fill("sampler", text("sampler_name"));
        fill("scheduler", text("scheduler"));
        if has(node, "sampler_name") {
            fill("steps", num("steps"));
        }
        if is_latent(node) {
            fill("width", num("width"));
            fill("height", num("height"));
        }
    }
    info["loras"] = json!(loras);
    info
}

#[cfg(test)]
mod tests {
    use super::*;
    fn mine(text: &str) -> Value {
        json!({
            "12": { "class_type": "KSampler", "inputs": { "seed": 1, "steps": 14, "positive": ["18", 2], "negative": ["11", 0], "latent_image": ["17", 0] } },
            "18": { "class_type": "ImpactWildcardEncode", "inputs": { "model": ["9", 0], "clip": ["9", 1], "wildcard_text": text, "populated_text": "old", "mode": "populate" } },
            "9": { "class_type": "LoraLoader", "inputs": { "lora_name": "a.safetensors", "strength_model": 0.25 } },
            "11": { "class_type": "CLIPTextEncode", "inputs": { "text": "NegPip" } },
            "17": { "class_type": "EmptyLatentImage", "inputs": { "width": ["13", 0], "height": ["13", 1], "batch_size": 1 } },
            "13": { "class_type": "ResolutionSelector", "inputs": { "aspect_ratio": "3:4 (Portrait Standard)", "megapixels": 1.2 } }
        })
    }
    #[test]
    fn fills_my_nodes() {
        let input = json!({ "prompt": "P", "negative": "N", "width": 832, "height": 1216, "seed": 7 });
        let g = prepare_workflow(&mine("a").to_string(), &input).unwrap();
        assert_eq!([&g["18"]["inputs"]["wildcard_text"], &g["18"]["inputs"]["populated_text"], &g["11"]["inputs"]["text"]], ["P", "P", "N"]);
        assert_eq!([&g["17"]["inputs"]["width"], &g["17"]["inputs"]["height"], &g["12"]["inputs"]["seed"]], [832, 1216, 7]);
    }
    #[test]
    fn my_style_stays_around_the_prompt() {
        let flow = mine("score_9, nsfw, explicit, (masterpiece),\n\n1girl, solo, red hair <lora:b:0.5>").to_string();
        assert_eq!(keep_style(&flow, "1girl, blue hair"), "score_9, (masterpiece),\n1girl, blue hair <lora:b:0.5>");
        assert_eq!(keep_style(&flow, "score_9, 1girl <lora:b:0.5>"), "score_9, 1girl <lora:b:0.5>");
        assert_eq!(keep_style(&mine("red hair, a cat").to_string(), "1girl"), "1girl");
    }
    #[test]
    fn finds_my_last_run() {
        let run = |n: i64, id: &str, graph: Value, images: Value| json!({ "prompt": [n, "x", graph, { "client_id": id }, []], "outputs": { "9": { "images": images } }, "status": { "status_str": "success" } });
        let image = json!([{ "filename": "a.png" }]);
        let history = json!({
            "a": run(1, "tab", mine("first"), image.clone()), "b": run(5, "tab", mine("mine"), image.clone()),
            "c": run(8, "app", mine("from the app"), image.clone()), "d": run(9, "tab", mine("no image"), json!([])), "e": run(10, "tab", json!({ "1": { "class_type": "Upscale", "inputs": {} } }), image)
        });
        assert!(last_workflow(&history, "app").unwrap().contains("\"mine\""));
        assert_eq!(last_workflow(&json!({}), "app"), None);
    }
    #[test]
    fn the_built_in_workflow_works() {
        let text = &*crate::studio::flow::built_in();
        let g = prepare_workflow(text, &json!({ "prompt": "1girl", "negative": "N", "width": 832, "height": 1216, "seed": 7 })).unwrap();
        assert!(g["18"]["inputs"]["populated_text"].str().ends_with("1girl") && g["12"]["inputs"]["seed"] == 7);
        assert_eq!(workflow_info(text)["loras"].items().len(), 5);
    }
    #[test]
    fn redraws_an_area_with_my_workflow() {
        let input = json!({ "prompt": "a face", "negative": "N", "width": 1024, "height": 1024, "seed": 7, "image": "a.png [temp]", "mask": "b.png [temp]", "strength": 0.4 });
        let g = detail_workflow(&crate::studio::flow::built_in(), &input).unwrap();
        assert_eq!(g["12"]["inputs"]["denoise"], 0.4);
        assert_eq!(g["12"]["inputs"]["latent_image"], json!(["jcs-latent", 0]));
        assert_eq!([&g["jcs-encode"]["inputs"]["vae"], &g["jcs-decode"]["inputs"]["vae"]], [&json!(["3", 0]), &json!(["3", 0])]);
        assert!(g["9"].is_object() && g["17"].is_null() && g["14"].is_null(), "{g}");
        assert!(!g.to_string().contains("SaveImage"));
    }
}
