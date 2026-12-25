//! Les réglages écrits dans une image ou un texte : ceux de ComfyUI (le graphe) et le format « parameters » d'A1111.
use std::io::Read;

use serde_json::{Value, json};

use crate::re;
use crate::util::{Js, number, stem};

/// Largeur, hauteur, puis chaque texte et son nom.
pub type Chunks = (u32, u32, Vec<(String, String)>);
/// Les textes d'un PNG placés avant ses pixels. Les pixels ne sont pas lus.
pub fn chunks(mut file: impl Read) -> Option<Chunks> {
    let mut head = [0u8; 8];
    file.read_exact(&mut head).ok()?;
    if &head != b"\x89PNG\r\n\x1a\n" {
        return None;
    }
    let (mut size, mut found) = ((0, 0), Vec::new());
    loop {
        let mut top = [0u8; 8];
        if file.read_exact(&mut top).is_err() {
            break;
        }
        let length = u32::from_be_bytes(top[..4].try_into().ok()?) as usize;
        let kind = &top[4..];
        // Un texte de plus de 8 Mo n'est pas un réglage.
        if kind == b"IDAT" || kind == b"IEND" || length > 8 << 20 {
            break;
        }
        let mut body = vec![0; length + 4];
        file.read_exact(&mut body).ok()?;
        body.truncate(length);
        match kind {
            b"IHDR" if length >= 8 => size = (u32::from_be_bytes(body[..4].try_into().ok()?), u32::from_be_bytes(body[4..8].try_into().ok()?)),
            b"tEXt" => if let Some(cut) = body.iter().position(|b| *b == 0) {
                let raw = &body[cut + 1..];
                // Le format dit latin-1 ; ComfyUI et A1111 y mettent souvent de l'UTF-8.
                let text = std::str::from_utf8(raw).map_or_else(|_| raw.iter().map(|b| *b as char).collect(), str::to_owned);
                found.push((String::from_utf8_lossy(&body[..cut]).into_owned(), text));
            },
            b"iTXt" => {
                // clé, 0, compressé, méthode, langue, 0, clé traduite, 0, texte
                let mut parts = body.splitn(2, |b| *b == 0);
                if let (Some(key), Some(rest)) = (parts.next(), parts.next()) && rest.first() == Some(&0) && let Some(text) = rest.get(2..).and_then(|r| r.splitn(3, |b| *b == 0).nth(2)) {
                    found.push((String::from_utf8_lossy(key).into_owned(), String::from_utf8_lossy(text).into_owned()));
                }
            }
            _ => {}
        }
    }
    Some((size.0, size.1, found))
}
/// Le graphe d'abord : il dit tout. Sinon le texte.
pub fn from_chunks(found: &[(String, String)]) -> Option<(Value, Vec<String>)> {
    let get = |key: &str| found.iter().find(|(k, _)| k == key).map(|(_, v)| v);
    if let Some(graph) = get("prompt").and_then(|t| serde_json::from_str::<Value>(t).ok()).filter(Value::is_object) {
        let read = from_graph(&graph);
        if read["prompt"].is_string() || read["seed"].is_number() {
            return Some((read, Vec::new()));
        }
    }
    get("parameters").map(|t| from_text(t))
}
fn link(value: &Value) -> Option<String> {
    value.as_array().filter(|l| l.len() == 2 && l[1].is_number())?.first()?.opt_text()
}
fn words(graph: &Value, from: &Value, depth: u8) -> Option<String> {
    let inputs = &graph[link(from).filter(|_| depth < 7)?]["inputs"];
    ["populated_text", "wildcard_text", "text", "prompt", "text_g"].into_iter().find_map(|k| inputs[k].as_str().map(str::to_owned))
        .or_else(|| inputs.as_object()?.values().find_map(|l| words(graph, l, depth + 1)))
}
/// Une valeur peut venir d'un autre nœud : une constante, un choix de seed.
fn value_of(graph: &Value, value: &Value, depth: u8) -> Value {
    match link(value).filter(|_| depth < 4) {
        Some(id) => graph[id]["inputs"].as_object().into_iter().flat_map(|i| i.values()).find(|v| v.is_number() || v.is_string()).cloned().unwrap_or(Value::Null),
        None if value.is_array() || value.is_object() => Value::Null,
        None => value.clone(),
    }
}
pub fn from_graph(graph: &Value) -> Value {
    let mut out = json!({ "loras": [] });
    let nodes: Vec<&Value> = graph.as_object().into_iter().flat_map(|g| g.values()).collect();
    let sampler = nodes.iter().find(|n| !n["inputs"]["positive"].is_null() && !n["inputs"]["steps"].is_null()).or_else(|| nodes.iter().find(|n| !n["inputs"]["positive"].is_null()));
    if let Some(node) = sampler {
        let i = &node["inputs"];
        for (key, text) in [("prompt", words(graph, &i["positive"], 0)), ("negative", words(graph, &i["negative"], 0))] {
            if let Some(text) = text {
                out[key] = json!(text);
            }
        }
        for (key, value) in [("seed", if i["seed"].is_null() { &i["noise_seed"] } else { &i["seed"] }), ("steps", &i["steps"]), ("cfg", &i["cfg"]), ("sampler", &i["sampler_name"]), ("scheduler", &i["scheduler"]), ("denoise", &i["denoise"])] {
            let value = value_of(graph, value, 0);
            if !value.is_null() {
                out[key] = value;
            }
        }
        if out["denoise"] == 1 || out["denoise"] == 1.0 {
            out.as_object_mut().expect("object").shift_remove("denoise");
        }
    }
    let mut loras = Vec::new();
    // Dans l'ordre de la chaîne : celui des nœuds du fichier peut être tout autre.
    let is_lora = |n: &Value| n["inputs"]["lora_name"].is_string();
    let mut chain: Vec<(&String, &Value)> = graph.as_object().into_iter().flatten().filter(|(_, n)| is_lora(n)).collect();
    let depth = |n: &Value| { let (mut n, mut d) = (n, 0); while let Some(id) = link(&n["inputs"]["model"]).filter(|id| d < 60 && is_lora(&graph[id])) { n = &graph[id]; d += 1; } d };
    chain.sort_by_key(|(_, n)| depth(n));
    for (_, n) in chain {
        let i = &n["inputs"];
        let strength = i["strength_model"].num().or_else(|| i["strength"].num()).unwrap_or(1.0);
        loras.push(json!({ "name": i["lora_name"], "strength": number(strength), "on": true }));
    }
    for node in &nodes {
        let i = &node["inputs"];
        for name in ["unet_name", "ckpt_name"] {
            if out["model"].is_null() && i[name].is_string() {
                out["model"] = i[name].clone();
            }
        }
        if out["format"].is_null() && i["aspect_ratio"].is_string() {
            out["format"] = i["aspect_ratio"].clone();
        }
        if node["class_type"].str().contains("Latent") && i["width"].is_number() && i["height"].is_number() && out["width"].is_null() {
            out["width"] = i["width"].clone();
            out["height"] = i["height"].clone();
        }
        // Power Lora Loader (rgthree) : « lora_1: { on, lora, strength } ».
        for one in i.as_object().into_iter().flat_map(|o| o.values()).filter(|v| v["lora"].is_string() && v["on"] == true) {
            loras.push(json!({ "name": one["lora"], "strength": one["strength"], "on": true }));
        }
    }
    out["loras"] = json!(loras);
    out
}

/// « Euler a », « DPM++ 2M Karras » : les noms d'A1111 et ceux de ComfyUI.
const SAMPLERS: [(&str, &str); 14] = [
    ("euler a", "euler_ancestral"), ("euler", "euler"), ("dpm++ 2m sde", "dpmpp_2m_sde"), ("dpm++ 2m", "dpmpp_2m"), ("dpm++ 3m sde", "dpmpp_3m_sde"), ("dpm++ sde", "dpmpp_sde"),
    ("dpm++ 2s a", "dpmpp_2s_ancestral"), ("dpm2 a", "dpm_2_ancestral"), ("dpm2", "dpm_2"), ("heun", "heun"), ("lms", "lms"), ("ddim", "ddim"), ("unipc", "uni_pc"), ("lcm", "lcm"),
];
const SCHEDULERS: [&str; 7] = ["karras", "exponential", "sgm_uniform", "simple", "normal", "beta", "ddim_uniform"];
/// Texte de génération : prompt, « Negative prompt: … », puis « Steps: …, Sampler: …, Seed: … ». Rend aussi ce qui n'a pas été reconnu.
pub fn from_text(text: &str) -> (Value, Vec<String>) {
    let text = text.replace("\r\n", "\n");
    let mut out = json!({ "loras": [] });
    let mut unknown = Vec::new();
    let settings_at = re!(r"(?m)^\s*Steps:\s*\d").find(&text).ok().flatten().map(|m| m.start());
    let (above, below) = settings_at.map_or((text.as_str(), ""), |at| text.split_at(at));
    let (prompt, negative) = above.split_once("Negative prompt:").unwrap_or((above, ""));
    let mut loras = Vec::new();
    let prompt = crate::util::replace_all(re!(r"\s*<lora:([^:>]+)(?::([-\d.]+))?[^>]*>"), prompt, |c| {
        let strength = c.get(2).and_then(|m| m.as_str().parse::<f64>().ok()).unwrap_or(1.0);
        loras.push(json!({ "name": c.get(1).map_or("", |m| m.as_str()), "strength": number(strength), "on": true }));
        String::new()
    });
    if !prompt.trim().is_empty() {
        out["prompt"] = json!(prompt.trim());
    }
    if !negative.trim().is_empty() {
        out["negative"] = json!(negative.trim());
    }
    // Une valeur entre guillemets ou accolades peut contenir des virgules.
    for found in re!(r#"([A-Za-z][\w .+/-]*?):\s*("(?:[^"\\]|\\.)*"|\{[^}]*\}|[^,\n]*)(?:,|\n|$)"#).captures_iter(below).flatten() {
        let (key, value) = (found.get(1).map_or("", |m| m.as_str()).trim(), found.get(2).map_or("", |m| m.as_str()).trim().trim_matches('"'));
        if value.is_empty() || value.starts_with('{') {
            continue;
        }
        let num = || value.parse::<f64>().ok().map(number);
        let mut keep = |name: &str, v: Option<Value>| match v {
            Some(v) => out[name] = v,
            None => unknown.push(format!("{key}: {value}")),
        };
        match key.to_lowercase().as_str() {
            "steps" => keep("steps", num()),
            "cfg scale" | "cfg" => keep("cfg", num()),
            "seed" => keep("seed", num()),
            "denoising strength" => keep("denoise", num()),
            "model" => keep("model", Some(json!(value))),
            "size" => match value.split_once('x').and_then(|(w, h)| Some((w.trim().parse::<i64>().ok()?, h.trim().parse::<i64>().ok()?))) {
                Some((w, h)) => { out["width"] = json!(w); out["height"] = json!(h); }
                None => unknown.push(format!("Size: {value}")),
            },
            "schedule type" | "scheduler" => { let v = value.to_lowercase().replace(' ', "_"); if v != "automatic" { keep("scheduler", Some(json!(v))) } }
            // Le nœud Image Saver écrit cette valeur sur toutes ses images, quels que soient les vrais réglages.
            "sampler" if value == "euler_a_simple" => unknown.push("Sampler: the file always says “euler_a_simple”, whatever was used".into()),
            "sampler" => {
                let lower = value.to_lowercase().replace("  ", " ");
                let schedule = SCHEDULERS.iter().find(|s| lower.ends_with(&format!(" {}", s.replace('_', " "))) || lower.ends_with(&format!("_{s}")));
                let plain = schedule.map_or(lower.as_str(), |s| lower[..lower.len() - s.len()].trim_end_matches([' ', '_']));
                if let Some(s) = schedule {
                    out["scheduler"] = json!(s);
                }
                out["sampler"] = json!(SAMPLERS.iter().find(|(a, _)| *a == plain).map_or(plain, |(_, b)| b));
            }
            "version" | "model hash" | "vae hash" | "lora hashes" | "ti hashes" | "hashes" | "rng" => {}
            _ => unknown.push(format!("{key}: {value}")),
        }
    }
    out["loras"] = json!(loras);
    (out, unknown)
}
/// Le même fichier sous un autre nom : « Nyantatat2 », « loras/Nyantatat2.safetensors », ou une version de plus.
pub fn resolve(name: &str, known: &[String]) -> Option<String> {
    let plain = |t: &str| stem(t.rsplit(['/', '\\']).next().unwrap_or(t)).chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase();
    if let Some(same) = known.iter().find(|k| *k == name) {
        return Some(same.clone());
    }
    let wanted = plain(name);
    if wanted.is_empty() {
        return None;
    }
    known.iter().find(|k| plain(k) == wanted).or_else(|| {
        // Un seul candidat proche, sinon mieux vaut le dire absent.
        let near: Vec<&String> = known.iter().filter(|k| { let p = plain(k); wanted.len() >= 5 && (p.starts_with(&wanted) || (p.len() >= 5 && wanted.starts_with(&p))) }).collect();
        (near.len() == 1).then(|| near[0])
    }).cloned()
}

#[cfg(test)]
mod tests {
    use super::*;
    const MINE: &str = "score_9, (masterpiece),\n1girl, solo\nNegative prompt: NegPip\nSteps: 14, Sampler: euler_a_simple, CFG scale: 1.0, Seed: 884692999775126, Size: 968x1296, Model: , Hashes: {\"model\":\"\"}, Version: ComfyUI";
    #[test]
    fn reads_my_images() {
        let (s, unknown) = from_text(MINE);
        assert_eq!(s, json!({ "loras": [], "prompt": "score_9, (masterpiece),\n1girl, solo", "negative": "NegPip", "steps": 14, "cfg": 1, "seed": 884692999775126i64, "width": 968, "height": 1296 }));
        assert_eq!(unknown.len(), 1);
    }
    #[test]
    fn reads_a1111_text() {
        let (s, unknown) = from_text("a cat <lora:Nyantatat2:0.25>, sitting\nNegative prompt: bad, ugly\nSteps: 28, Sampler: DPM++ 2M Karras, CFG scale: 6.5, Seed: 12, Size: 832x1216, Model hash: abc, Model: waiIllustrious_v140, Clip skip: 2, Lora hashes: \"a: b, c: d\", Version: v1.10");
        assert_eq!(s["prompt"], "a cat, sitting");
        assert_eq!(s["loras"], json!([{ "name": "Nyantatat2", "strength": 0.25, "on": true }]));
        assert_eq!([&s["sampler"], &s["scheduler"], &s["model"]], ["dpmpp_2m", "karras", "waiIllustrious_v140"]);
        assert_eq!(s["cfg"], 6.5);
        assert_eq!(unknown, ["Clip skip: 2"]);
        assert_eq!(from_text("just a prompt").0["prompt"], "just a prompt");
        assert_eq!(from_text("x\nSteps: 20, Sampler: Euler a, Schedule type: Automatic, Seed: 1").0["sampler"], "euler_ancestral");
    }
    #[test]
    fn reads_a_graph_and_a_file() {
        let flow: Value = serde_json::from_str(include_str!("../../../resources/workflows/bleh.json")).unwrap();
        let g = crate::studio::flow::build(&flow, &json!({ "prompt": "1girl", "seed": 9, "format": "16:9 (Widescreen)", "loras": flow["preset"]["loras"] }), None, "").unwrap();
        let s = from_graph(&g);
        assert_eq!([&s["prompt"], &s["seed"], &s["format"], &s["model"]], [&json!("1girl"), &json!(9), &json!("16:9 (Widescreen)"), &flow["preset"]["model"]]);
        assert_eq!(s["loras"], flow["preset"]["loras"]);
        assert!(s["denoise"].is_null());
        // Un PNG : en-tête, un texte, puis les pixels.
        let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
        for (kind, body) in [(b"IHDR", [968u32.to_be_bytes(), 1296u32.to_be_bytes(), [8, 2, 0, 0]].concat()), (b"tEXt", [b"parameters\0", MINE.as_bytes()].concat()), (b"IDAT", vec![0; 9])] {
            png.extend((body.len() as u32).to_be_bytes());
            png.extend(kind);
            png.extend(body);
            png.extend([0; 4]);
        }
        let (w, h, found) = chunks(&png[..]).unwrap();
        assert_eq!((w, h), (968, 1296));
        assert_eq!(from_chunks(&found).unwrap().0["steps"], 14);
        assert!(chunks(&b"GIF89a.."[..]).is_none());
    }
    #[test]
    fn finds_the_file_i_mean() {
        let known = ["anima-turbo-lora-v0.2(1).safetensors", "Nyantatat2.safetensors", "sub/MoriiMee_Anima_epoch_10.safetensors"].map(str::to_owned);
        assert_eq!(resolve("Nyantatat2", &known).unwrap(), known[1]);
        assert_eq!(resolve("MoriiMee", &known).unwrap(), known[2]);
        assert_eq!(resolve("anima-turbo-lora-v0.2", &known).unwrap(), known[0]);
        assert_eq!(resolve("other", &known), None);
    }
}
