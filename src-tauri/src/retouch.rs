//! Retouche avec le ComfyUI de ce PC : détourage, agrandissement, et visages, yeux ou mains refaits en détail (ADetailer).
//! Ses modèles se téléchargent une fois, à la première utilisation, et sont vérifiés par leur empreinte.
use std::path::{Path, PathBuf};
use std::sync::Arc;

use futures_util::StreamExt;
use image::imageops::FilterType;
use image::{DynamicImage, GrayImage, Luma, RgbImage, imageops};
use parking_lot::Mutex;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tract_onnx::prelude::*;

use crate::comfy::{self, comfy_error};
use crate::core::{data_dir, emit, notify};
use crate::craft;
use crate::error::{Res, app as fault, fail};
use crate::net;
use crate::picture::{decode, png};
use crate::rules::SHARED;
use crate::rules::images::{detail_workflow, keep_style};
use crate::settings;
use crate::util::{Js, heavy, now_ms};

struct Model {
    file: &'static str,
    url: &'static str,
    sha256: &'static str,
    megabytes: u64,
}
/// Les deux se complètent : le premier tient les cheveux et ce qui flotte, le second les formes sombres et les objets tenus.
const CUTTERS: [Model; 2] = [
    Model { file: "lucida.safetensors", url: "https://huggingface.co/Comfy-Org/BiRefNet/resolve/884af709e9b795d89dafbf97f29c8d6a2386f5c6/background_removal/lucida.safetensors", sha256: "a43e3dd84cbe84db76bd2015ef8f7034c9503c50d9b56fa2155803b69bd2f408", megabytes: 885 },
    Model { file: "birefnet_v2_dis5k_bf16.safetensors", url: "https://huggingface.co/Comfy-Org/BiRefNet-v2/resolve/cdde562a53680d340ea4ce19dd645c9b4d5079ea/background_removal/birefnet_v2_dis5k_bf16.safetensors", sha256: "173c6334faa6e6622a08fbc7ecc69187ccf797323006be9cd51aae31d85a18e1", megabytes: 625 },
];
/// Grandit 4×, traits nets. Comparé sur mes images à la vraie taille : un modèle plus « fidèle » ne se distinguait pas d'un simple étirement.
const GROWER: Model = Model { file: "RealESRGAN_x4plus_anime_6B.pth", url: "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.2.4/RealESRGAN_x4plus_anime_6B.pth", sha256: "f872d837d3c90ed2e05227bed711af5671a6fd1c9f7d7e91c911a61f155e99da", megabytes: 18 };
const FINDERS: [(&str, Model); 3] = [
    ("face", Model { file: "anime-face.onnx", url: "https://huggingface.co/deepghs/anime_face_detection/resolve/784dc4c0bb692351ddcdbe6131a050b17d3025d5/face_detect_v1.4_s/model.onnx", sha256: "403b5bc93b6ff789b7d183418df4a1364049bac00c24acd927604a7ff6891483", megabytes: 45 }),
    ("hands", Model { file: "anime-hand.onnx", url: "https://huggingface.co/deepghs/anime_hand_detection/resolve/dba2c5bec15fcee9ac4909b244a84e8783cf46a2/hand_detect_v1.0_s/model.onnx", sha256: "408750ad39645fcdc0c5e774aa45a73941b2e785fc5611fb7d3d9790a41899c0", megabytes: 45 }),
    ("eyes", Model { file: "anime-eye.onnx", url: "https://huggingface.co/deepghs/anime_eye_detection/resolve/ba69e3ee3b0b23e7c948994e182f06cd46e534f1/eye_detect_v1.0_s/model.onnx", sha256: "7c5f0259103cc407e2a0f0b047a51271246b9525d27920315295a54367c5c583", megabytes: 45 }),
];

fn say(message: impl Into<String>) {
    emit("retouch", json!({ "message": message.into() }));
}
/// Ce qui est déjà arrivé d'un fichier : son empreinte en cours et sa taille.
fn begun(part: &Path) -> (Sha256, u64) {
    let (mut sum, mut size, mut chunk) = (Sha256::new(), 0, vec![0; 1 << 20]);
    if let Ok(mut file) = std::fs::File::open(part) {
        while let Ok(read @ 1..) = std::io::Read::read(&mut file, &mut chunk) {
            sum.update(&chunk[..read]);
            size += read as u64;
        }
    }
    (sum, size)
}
/// Le modèle, sur le disque et intact. Une coupure laisse un fichier « .part », continué la fois d'après.
/// quiet : en arrière-plan, sans rien afficher et sans suivre le bouton Stop.
async fn fetch(model: &Model, dir: &Path, quiet: bool) -> Res<PathBuf> {
    static ONE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _one = ONE.lock().await;
    let path = dir.join(model.file);
    if path.exists() {
        return Ok(path);
    }
    std::fs::create_dir_all(dir)?;
    let lost = || comfy_error("The download stopped. Check your connection, then try again.");
    let part = dir.join(format!("{}.part", model.file));
    let kept = part.clone();
    let (mut sum, mut done) = heavy(move || begun(&kept)).await;
    let ask = async {
        let mut req = net::IMAGES.get(model.url);
        if done > 0 {
            req = req.header("range", format!("bytes={done}-"));
        }
        req.send().await.map_err(|_| lost())
    };
    let res = if quiet { ask.await } else { comfy::until_stop(ask).await }?;
    if res.status().as_u16() == 416 {
        let _ = std::fs::remove_file(&part);
        return Err(lost());
    }
    if !res.status().is_success() {
        return Err(comfy_error(format!("The model can’t be downloaded ({}).", res.status().as_u16())));
    }
    // Sans réponse partielle, le fichier entier revient : on recommence.
    if res.status().as_u16() != 206 {
        (sum, done) = (Sha256::new(), 0);
    }
    let mut file = std::fs::OpenOptions::new().create(true).write(true).append(done > 0).truncate(done == 0).open(&part)?;
    let (mut stream, mut told) = (res.bytes_stream(), 0i64);
    loop {
        let next = async { stream.next().await.transpose().map_err(|_| lost()) };
        let Some(chunk) = (if quiet { next.await } else { comfy::until_stop(next).await })? else { break };
        std::io::Write::write_all(&mut file, &chunk)?;
        sum.update(&chunk);
        done += chunk.len() as u64;
        if !quiet && now_ms() - told > 400 {
            told = now_ms();
            say(format!("First time only: downloading {} of {} MB…", done / 1_000_000, model.megabytes));
        }
    }
    drop(file);
    if sum.finalize().iter().map(|b| format!("{b:02x}")).collect::<String>() != model.sha256 {
        let _ = std::fs::remove_file(&part);
        return Err(comfy_error("The downloaded model is damaged. Try again."));
    }
    std::fs::rename(part, &path)?;
    Ok(path)
}
/// Les dossiers où ComfyUI cherche ce genre de modèle ; toujours au moins un.
async fn folders(kind: &str) -> Res<Vec<PathBuf>> {
    let all = comfy::json("/internal/folder_paths").await?;
    let dirs: Vec<PathBuf> = all[kind].items().iter().map(|p| PathBuf::from(p.str())).filter(|p| p.is_dir()).collect();
    if dirs.is_empty() { Err(comfy_error("The app can’t reach ComfyUI’s model folder. ComfyUI must run on this computer.")) } else { Ok(dirs) }
}
async fn open(src: &str) -> Res<DynamicImage> {
    let bytes = craft::read(src).await?;
    heavy(move || decode(&bytes)).await.ok_or_else(|| fault("This image can’t be read."))
}
async fn store(image: DynamicImage) -> Res<Value> {
    let bytes = heavy(move || png(&image)).await.ok_or_else(|| fault("This image can’t be saved."))?;
    craft::keep(bytes).await
}

// ───────────── Détourage ─────────────
/// Moyenne sur un carré, en temps constant quel que soit le rayon.
fn blur(plane: &[f32], w: usize, h: usize, r: usize) -> Vec<f32> {
    let pass = |src: &[f32], len: usize, lines: usize, at: &dyn Fn(usize, usize) -> usize| {
        let mut out = vec![0f32; src.len()];
        for line in 0..lines {
            let mut sum = 0f64;
            for i in 0..=r.min(len - 1) {
                sum += f64::from(src[at(line, i)]);
            }
            for i in 0..len {
                let (from, to) = (i.saturating_sub(r), (i + r).min(len - 1));
                out[at(line, i)] = (sum / (to - from + 1) as f64) as f32;
                if i + r + 1 < len {
                    sum += f64::from(src[at(line, i + r + 1)]);
                }
                if i >= r {
                    sum -= f64::from(src[at(line, i - r)]);
                }
            }
        }
        out
    };
    let rows = pass(plane, w, h, &|y, x| y * w + x);
    pass(&rows, h, w, &|x, y| y * w + x)
}
/// Les deux masques en un : le plus sûr des deux, sans voile ni miettes loin du sujet.
fn merge_masks(masks: &[GrayImage]) -> GrayImage {
    let (w, h) = masks[0].dimensions();
    let mut out = GrayImage::from_fn(w, h, |x, y| {
        let top = masks.iter().map(|m| m.get_pixel(x, y)[0]).max().unwrap_or(0);
        Luma([(((f32::from(top) / 255.0 - 0.08) / 0.84).clamp(0.0, 1.0) * 255.0).round() as u8])
    });
    const SEEN: u8 = 31;
    let (width, smallest) = (w as usize, (w as usize * h as usize) / 830);
    let mut done = vec![false; width * h as usize];
    for start in 0..done.len() {
        if done[start] || out.as_raw()[start] < SEEN {
            continue;
        }
        let (mut piece, mut next, mut sum) = (vec![start], 0, 0u64);
        done[start] = true;
        while next < piece.len() {
            let at = piece[next];
            next += 1;
            sum += u64::from(out.as_raw()[at]);
            let (x, y) = (at % width, at / width);
            for (nx, ny) in [(x.wrapping_sub(1), y), (x + 1, y), (x, y.wrapping_sub(1)), (x, y + 1)] {
                if nx < width && ny < h as usize {
                    let n = ny * width + nx;
                    if !done[n] && out.as_raw()[n] >= SEEN {
                        done[n] = true;
                        piece.push(n);
                    }
                }
            }
        }
        if piece.len() < smallest || sum / (piece.len() as u64) < 115 {
            for at in piece {
                out.put_pixel((at % width) as u32, (at / width) as u32, Luma([0]));
            }
        }
    }
    for p in out.pixels_mut() {
        if p[0] < SEEN {
            p[0] = 0;
        }
    }
    out
}
/// Au bord du sujet, chaque pixel mêle deux couleurs : celle du décor est retirée, sinon un liseré reste autour des cheveux.
/// « Blur-Fusion Foreground Estimation », Forte 2021, en deux passes.
fn clean_edges(image: &RgbImage, mask: &GrayImage) -> RgbImage {
    let (w, h) = (image.width() as usize, image.height() as usize);
    let alpha: Vec<f32> = mask.as_raw().iter().map(|a| f32::from(*a) / 255.0).collect();
    let mut out = image.as_raw().clone();
    let reach = (w.max(h) / 24).max(8);
    std::thread::scope(|scope| {
        let planes: Vec<_> = (0..3usize).map(|c| {
            let alpha = &alpha;
            scope.spawn(move || {
                let source: Vec<f32> = image.as_raw().iter().skip(c).step_by(3).map(|v| f32::from(*v) / 255.0).collect();
                let (mut front, mut back) = (source.clone(), source.clone());
                for r in [reach, 6] {
                    let weigh = |plane: &[f32], keep: &dyn Fn(f32) -> f32| -> Vec<f32> {
                        let top: Vec<f32> = plane.iter().zip(alpha).map(|(v, a)| v * keep(*a)).collect();
                        let low: Vec<f32> = alpha.iter().map(|a| keep(*a)).collect();
                        blur(&top, w, h, r).iter().zip(blur(&low, w, h, r)).map(|(t, l)| t / (l + 1e-5)).collect()
                    };
                    let (f, b) = (weigh(&front, &|a| a), weigh(&back, &|a| 1.0 - a));
                    front = (0..source.len()).map(|i| (f[i] + alpha[i] * (source[i] - alpha[i] * f[i] - (1.0 - alpha[i]) * b[i])).clamp(0.0, 1.0)).collect();
                    back = b;
                }
                front
            })
        }).collect();
        for (c, plane) in planes.into_iter().enumerate() {
            let plane = plane.join().expect("edge colours");
            for (i, a) in alpha.iter().enumerate() {
                if *a > 0.0 && *a < 0.995 {
                    out[i * 3 + c] = (plane[i] * 255.0).round() as u8;
                }
            }
        }
    });
    RgbImage::from_raw(image.width(), image.height(), out).expect("same size")
}
/// Va chercher le second modèle sans faire attendre. Coupé, il reprend au prochain détourage.
fn complete(models: Vec<&'static Model>, dir: PathBuf) {
    static GOING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    use std::sync::atomic::Ordering::SeqCst;
    if GOING.swap(true, SeqCst) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let mut done = true;
        for model in models {
            done &= fetch(model, &dir, true).await.is_ok();
        }
        GOING.store(false, SeqCst);
        if done {
            notify("success", "The second cutout model is ready: edges are cleaner from now on.");
        }
    });
}
/// Rend l'image aux bords nettoyés et son masque : le sujet reste modifiable au pinceau.
pub async fn cutout(src: &str) -> Res<Value> {
    let _turn = comfy::take_turn()?;
    say("Waking ComfyUI…");
    let image = open(src).await?.to_rgb8();
    comfy::ping().await?;
    let nodes = comfy::json("/object_info/RemoveBackground").await?;
    if !nodes["RemoveBackground"].is_object() {
        return Err(comfy_error("Your ComfyUI is too old to remove backgrounds. Update it, then try again."));
    }
    let dirs = folders("background_removal").await?;
    let dir = &dirs[0];
    // Un seul modèle suffit pour commencer. L'autre affine le résultat : il arrive en arrière-plan.
    let here = |m: &&Model| dirs.iter().any(|d| d.join(m.file).is_file());
    if !CUTTERS.iter().any(|m| here(&m)) {
        fetch(&CUTTERS[0], dir, false).await?;
    }
    let (ready, missing): (Vec<&Model>, Vec<&Model>) = CUTTERS.iter().partition(here);
    let later = dir.clone();
    say("Removing the background…");
    let source = DynamicImage::ImageRgb8(image.clone());
    let sent = comfy::upload(png(&source).ok_or_else(|| fault("This image can’t be read."))?).await?;
    let mut graph = json!({ "1": { "class_type": "LoadImage", "inputs": { "image": sent } } });
    for (i, model) in ready.iter().enumerate() {
        let id = |n: usize| format!("{}{n}", i + 2);
        graph[id(0)] = json!({ "class_type": "LoadBackgroundRemovalModel", "inputs": { "bg_removal_name": model.file } });
        graph[id(1)] = json!({ "class_type": "RemoveBackground", "inputs": { "bg_removal_model": [id(0), 0], "image": ["1", 0], "resolution": 1024 } });
        graph[id(2)] = json!({ "class_type": "MaskToImage", "inputs": { "mask": [id(1), 0] } });
        graph[id(3)] = json!({ "class_type": "PreviewImage", "inputs": { "images": [id(2), 0] } });
    }
    let masks: Vec<GrayImage> = comfy::run(graph).await?.iter().filter_map(|b| decode(b)).map(|m| m.to_luma8()).filter(|m| m.dimensions() == image.dimensions()).collect();
    if masks.is_empty() {
        return Err(comfy_error("ComfyUI returned no cutout."));
    }
    let (mask, clean) = heavy(move || {
        let mask = merge_masks(&masks);
        let clean = clean_edges(&image, &mask);
        (mask, clean)
    }).await;
    if !missing.is_empty() {
        complete(missing, later);
    }
    if mask.pixels().all(|p| p[0] == 0) {
        return fail("No subject found in this image.");
    }
    // Le masque voyage dans l'opacité : la vue web le pose d'un seul geste.
    let stencil = image::RgbaImage::from_fn(mask.width(), mask.height(), |x, y| image::Rgba([255, 255, 255, mask.get_pixel(x, y)[0]]));
    Ok(json!({ "image": store(DynamicImage::ImageRgb8(clean)).await?, "mask": store(DynamicImage::ImageRgba8(stencil)).await? }))
}

// ───────────── Agrandir ─────────────
/// La même règle que canUpscale (src/rules/craft.ts) : au-delà, l'éditeur ne suivrait plus.
fn fits(width: u32, height: u32) -> bool {
    width.max(height) <= 8192 && u64::from(width) * u64::from(height) <= 26_000_000
}
async fn grow(plane: RgbImage, factor: u32) -> Res<RgbImage> {
    let (w, h) = (plane.width() * factor, plane.height() * factor);
    let sent = comfy::upload(heavy(move || png(&DynamicImage::ImageRgb8(plane))).await.ok_or_else(|| fault("This image can’t be read."))?).await?;
    let mut graph = json!({
        "1": { "class_type": "LoadImage", "inputs": { "image": sent } },
        "2": { "class_type": "UpscaleModelLoader", "inputs": { "model_name": GROWER.file } },
        "3": { "class_type": "ImageUpscaleWithModel", "inputs": { "upscale_model": ["2", 0], "image": ["1", 0] } },
        "9": { "class_type": "PreviewImage", "inputs": { "images": ["3", 0] } },
    });
    // Le modèle grandit toujours 4× ; pour 2×, ComfyUI réduit avant de rendre l'image.
    if factor != 4 {
        graph["4"] = json!({ "class_type": "ImageScaleBy", "inputs": { "image": ["3", 0], "upscale_method": "lanczos", "scale_by": f64::from(factor) / 4.0 } });
        graph["9"]["inputs"]["images"] = json!(["4", 0]);
    }
    let made = comfy::run(graph).await?.pop().ok_or_else(|| comfy_error("ComfyUI returned no image."))?;
    heavy(move || decode(&made)).await.map(|i| if i.width() == w && i.height() == h { i.to_rgb8() } else { i.resize_exact(w, h, FilterType::Lanczos3).to_rgb8() }).ok_or_else(|| comfy_error("ComfyUI returned no image."))
}
/// srcs : l'image, et ce qui va avec (découpe, original). Chacune revient factor fois plus grande, dans le même ordre.
pub async fn upscale(srcs: &Value, factor: i64) -> Res<Value> {
    if factor != 2 && factor != 4 {
        return fail("Choose 2× or 4×.");
    }
    let _turn = comfy::take_turn()?;
    say("Waking ComfyUI…");
    let mut images = Vec::new();
    for src in srcs.items() {
        let image = open(src.str()).await?;
        if !fits(image.width() * factor as u32, image.height() * factor as u32) {
            return fail("This image is already very large: it can’t grow that much.");
        }
        images.push(image);
    }
    comfy::ping().await?;
    let dirs = folders("upscale_models").await?;
    if !dirs.iter().any(|d| d.join(GROWER.file).is_file()) {
        fetch(&GROWER, &dirs[0], false).await?;
    }
    let (mut made, total) = (Vec::new(), images.len());
    for (i, image) in images.into_iter().enumerate() {
        say(if total > 1 { format!("Upscaling {} of {total}…", i + 1) } else { "Upscaling…".to_owned() });
        let (w, h) = (image.width() * factor as u32, image.height() * factor as u32);
        let (colours, alpha) = heavy(move || {
            let rgba = image.to_rgba8();
            let alpha = rgba.pixels().any(|p| p[3] != 255).then(|| RgbImage::from_fn(rgba.width(), rgba.height(), |x, y| image::Rgb([rgba.get_pixel(x, y)[3]; 3])));
            (image.to_rgb8(), alpha)
        }).await;
        // Une découpe est d'une seule couleur : rien à refaire, seul son contour compte.
        let flat = colours.pixels().all(|p| p == colours.get_pixel(0, 0));
        let colours = if flat { RgbImage::from_pixel(w, h, *colours.get_pixel(0, 0)) } else { grow(colours, factor as u32).await? };
        let alpha = match alpha { Some(plane) => Some(grow(plane, factor as u32).await?), None => None };
        let whole = heavy(move || {
            let Some(alpha) = alpha else { return DynamicImage::ImageRgb8(colours) };
            DynamicImage::ImageRgba8(image::RgbaImage::from_fn(w, h, |x, y| {
                let p = colours.get_pixel(x, y);
                image::Rgba([p[0], p[1], p[2], alpha.get_pixel(x, y)[0]])
            }))
        }).await;
        made.push(store(whole).await?);
    }
    Ok(json!(made))
}

// ───────────── Visages, yeux, mains ─────────────
type Finder = Arc<TypedRunnableModel>;
static LOADED: Mutex<Vec<(&'static str, Finder)>> = Mutex::new(Vec::new());
/// Une zone à refaire, en pixels de l'image.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Zone { x: f32, y: f32, w: f32, h: f32, score: f32 }
impl Zone {
    fn overlap(&self, o: &Zone) -> f32 {
        let w = (self.x + self.w).min(o.x + o.w) - self.x.max(o.x);
        let h = (self.y + self.h).min(o.y + o.h) - self.y.max(o.y);
        if w <= 0.0 || h <= 0.0 { 0.0 } else { w * h / (self.w * self.h).min(o.w * o.h) }
    }
}
fn find(name: &'static str, path: &Path, image: &RgbImage) -> Res<Vec<Zone>> {
    const SIDE: usize = 640;
    let broken = |_| comfy_error("The detector can’t read this image.");
    let known = LOADED.lock().iter().find(|(n, _)| *n == name).map(|(_, m)| m.clone());
    let model = match known {
        Some(model) => model,
        None => {
            let model = tract_onnx::onnx().with_ignore_output_shapes(true).with_ignore_value_info(true).model_for_path(path)
                .and_then(|m| m.with_input_fact(0, f32::fact([1, 3, SIDE, SIDE]).into())).and_then(|m| m.into_optimized()).and_then(|m| m.into_runnable()).map_err(broken)?;
            LOADED.lock().push((name, model.clone()));
            model
        }
    };
    let scale = SIDE as f32 / image.width().max(image.height()) as f32;
    let small = imageops::resize(image, ((image.width() as f32 * scale) as u32).max(1), ((image.height() as f32 * scale) as u32).max(1), FilterType::Triangle);
    let input: Tensor = tract_ndarray::Array4::from_shape_fn((1, 3, SIDE, SIDE), |(_, c, y, x)| small.get_pixel_checked(x as u32, y as u32).map_or(0.447, |p| f32::from(p[c]) / 255.0)).into();
    let out = model.run(tvec!(input.into())).map_err(broken)?;
    let view = out[0].to_plain_array_view::<f32>().map_err(broken)?;
    let mut all: Vec<Zone> = (0..view.shape()[2]).map(|i| {
        let at = |n: usize| view[[0, n, i]] / scale;
        Zone { x: at(0) - at(2) / 2.0, y: at(1) - at(3) / 2.0, w: at(2), h: at(3), score: view[[0, 4, i]] }
    }).filter(|z| z.score > 0.3).collect();
    all.sort_by(|a, b| b.score.total_cmp(&a.score));
    let mut kept: Vec<Zone> = Vec::new();
    for zone in all {
        if kept.len() < 8 && kept.iter().all(|k| k.overlap(&zone) < 0.5) {
            kept.push(zone);
        }
    }
    Ok(kept)
}
/// Le rectangle peint au pinceau ; None si rien n'est peint.
fn painted(mask: &GrayImage) -> Option<Zone> {
    let (mut l, mut t, mut r, mut b) = (u32::MAX, u32::MAX, 0, 0);
    for (x, y, p) in mask.enumerate_pixels() {
        if p[0] > 40 {
            (l, t, r, b) = (l.min(x), t.min(y), r.max(x), b.max(y));
        }
    }
    (l <= r).then(|| Zone { x: l as f32, y: t as f32, w: (r - l + 1) as f32, h: (b - t + 1) as f32, score: 1.0 })
}
/// Ce que ComfyUI verra : la zone avec de l'air autour, et la taille à laquelle il la redessine.
fn frame(zone: &Zone, width: u32, height: u32) -> ([u32; 4], [u32; 2]) {
    let side = (zone.w.max(zone.h) * 1.9).max(192.0);
    let (w, h) = (side.min(width as f32), side.min(height as f32));
    let x = (zone.x + zone.w / 2.0 - w / 2.0).clamp(0.0, width as f32 - w);
    let y = (zone.y + zone.h / 2.0 - h / 2.0).clamp(0.0, height as f32 - h);
    let ratio = 1024.0 / w.max(h);
    let round = |v: f32| (((v * ratio) / 16.0).round() as u32 * 16).clamp(256, 1024);
    ([x as u32, y as u32, w as u32, h as u32], [round(w), round(h)])
}
/// options : { parts: ["face"…], mask, strength, prompt }. mask : la zone peinte, à la place de la détection.
pub async fn detail(src: &str, options: &Value) -> Res<Value> {
    let _turn = comfy::take_turn()?;
    say("Waking ComfyUI…");
    let mut image = open(src).await?.to_rgba8();
    let (width, height) = image.dimensions();
    let flat = DynamicImage::ImageRgba8(image.clone()).to_rgb8();
    let mut zones: Vec<(Zone, &str, Option<GrayImage>)> = Vec::new();
    if let Some(mask) = options["mask"].opt_text() {
        let mask = open(&mask).await?.to_rgba8();
        let mask = GrayImage::from_fn(mask.width(), mask.height(), |x, y| Luma([mask.get_pixel(x, y)[3]]));
        let mask = if mask.dimensions() == (width, height) { mask } else { imageops::resize(&mask, width, height, FilterType::Triangle) };
        let Some(zone) = painted(&mask) else { return fail("Paint the area to redo first.") };
        zones.push((zone, "", Some(mask)));
    } else {
        let wanted = options["parts"].items();
        for (name, model) in FINDERS.iter().filter(|(n, _)| wanted.iter().any(|w| w == n)) {
            let path = fetch(model, &data_dir().join("models"), false).await?;
            say(format!("Looking for the {name}…"));
            let (flat, name) = (flat.clone(), *name);
            zones.extend(heavy(move || find(name, &path, &flat)).await?.into_iter().map(|z| (z, name, None)));
        }
        if zones.is_empty() {
            return fail("Nothing found to redo. Paint the area yourself with the brush.");
        }
    }
    comfy::ping().await?;
    let (workflow, source) = comfy::workflow().await;
    let strength = options["strength"].num().unwrap_or(0.25).clamp(0.05, 0.95);
    let typed = options["prompt"].str().trim().to_owned();
    let negative = settings::text("comfyNegative");
    let negative = if negative.is_empty() { SHARED["defaultNegative"].text() } else { negative };
    let total = zones.len();
    for (i, (zone, name, mask)) in zones.into_iter().enumerate() {
        say(if total > 1 { format!("Redrawing {} of {total}…", i + 1) } else { "Redrawing…".to_owned() });
        let ([x, y, w, h], [tw, th]) = frame(&zone, width, height);
        let base = match (typed.is_empty(), name) {
            (false, _) => typed.clone(),
            (_, "face") => "1girl, solo, close-up, beautiful detailed face, detailed eyes, clean lineart".into(),
            (_, "eyes") => "1girl, solo, close-up, beautiful detailed eyes, sharp iris, eyelashes".into(),
            (_, "hands") => "1girl, solo, close-up, perfect hand, five fingers, detailed fingers".into(),
            _ => "1girl, solo, highly detailed, clean lineart".into(),
        };
        let words = if source == "file" { base } else { keep_style(&workflow, &base) };
        let piece = DynamicImage::ImageRgba8(imageops::crop_imm(&image, x, y, w, h).to_image());
        // La zone elle-même, aux bords adoucis : le reste sert de contexte et ne change pas.
        let soft = zone.w.max(zone.h) * 0.12;
        let shape = GrayImage::from_fn(w, h, |px, py| Luma([match &mask {
            Some(m) => m.get_pixel(x + px, y + py)[0],
            None => {
                let (dx, dy) = ((x + px) as f32 - zone.x - zone.w / 2.0, (y + py) as f32 - zone.y - zone.h / 2.0);
                let (rx, ry) = (zone.w * 0.58, zone.h * 0.58);
                if (dx / rx).powi(4) + (dy / ry).powi(4) <= 1.0 { 255 } else { 0 }
            }
        }]));
        let shape = {
            let plane: Vec<f32> = shape.as_raw().iter().map(|v| f32::from(*v)).collect();
            let r = (soft as usize).clamp(2, 60);
            let plane = blur(&blur(&plane, w as usize, h as usize, r), w as usize, h as usize, r);
            GrayImage::from_raw(w, h, plane.iter().map(|v| v.round() as u8).collect()).expect("same size")
        };
        let sent = comfy::upload(png(&DynamicImage::ImageRgb8(piece.resize_exact(tw, th, FilterType::Lanczos3).to_rgb8())).ok_or_else(|| fault("This image can’t be read."))?).await?;
        let area = comfy::upload(png(&DynamicImage::ImageLuma8(imageops::resize(&shape, tw, th, FilterType::Triangle)).to_rgb8().into()).ok_or_else(|| fault("This image can’t be read."))?).await?;
        let seed = (uuid::Uuid::new_v4().as_u128() % (1 << 47)) as i64;
        let graph = detail_workflow(&workflow, &json!({ "prompt": words, "negative": negative, "width": tw, "height": th, "seed": seed, "image": sent, "mask": area, "strength": strength })).map_err(comfy_error)?;
        let made = comfy::run(graph).await?;
        let Some(new) = made.last().and_then(|b| decode(b)) else { return Err(comfy_error("ComfyUI returned no image.")) };
        let new = new.resize_exact(w, h, FilterType::Lanczos3).to_rgb8();
        for (px, py, p) in new.enumerate_pixels() {
            let a = f32::from(shape.get_pixel(px, py)[0]) / 255.0;
            if a > 0.0 {
                let old = image.get_pixel_mut(x + px, y + py);
                for c in 0..3 {
                    old[c] = (f32::from(old[c]) * (1.0 - a) + f32::from(p[c]) * a).round() as u8;
                }
            }
        }
    }
    let opaque = image.pixels().all(|p| p[3] == 255);
    let result = DynamicImage::ImageRgba8(image);
    let kept = store(if opaque { DynamicImage::ImageRgb8(result.to_rgb8()) } else { result }).await?;
    Ok(json!({ "image": kept, "count": total }))
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Un petit serveur qui sait reprendre au milieu, et qui note ce qu'on lui demande.
    async fn serve(body: &'static [u8], asked: Arc<Mutex<Vec<String>>>) -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/m", listener.local_addr().unwrap());
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let mut head = vec![0; 4096];
                let read = socket.read(&mut head).await.unwrap();
                let head = String::from_utf8_lossy(&head[..read]).to_lowercase();
                let from = head.lines().find_map(|l| l.strip_prefix("range: bytes=")).map_or(0, |r| r.trim().trim_end_matches('-').parse::<usize>().unwrap());
                asked.lock().push(from.to_string());
                let status = if from > 0 { "206 Partial Content" } else { "200 OK" };
                let _ = socket.write_all(format!("HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", body.len() - from).as_bytes()).await;
                let _ = socket.write_all(&body[from..]).await;
            }
        });
        url
    }
    #[tokio::test]
    async fn a_cut_download_goes_on_where_it_stopped() {
        let body: &[u8] = b"a model, whole and checked";
        let asked = Arc::new(Mutex::new(Vec::new()));
        let url: &'static str = Box::leak(serve(body, asked.clone()).await.into_boxed_str());
        let sha256: &'static str = Box::leak(Sha256::digest(body).iter().map(|b| format!("{b:02x}")).collect::<String>().into_boxed_str());
        let dir = std::env::temp_dir().join(format!("jcs-model-{}", crate::util::new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("m.part"), &body[..9]).unwrap();
        let path = fetch(&Model { file: "m", url, sha256, megabytes: 1 }, &dir, true).await.unwrap();
        assert_eq!(std::fs::read(path).unwrap(), body);
        // Un début abîmé n'est jamais gardé : la fois d'après repart de zéro.
        std::fs::write(dir.join("n.part"), b"wrong").unwrap();
        let other = Model { file: "n", url, sha256, megabytes: 1 };
        assert!(fetch(&other, &dir, true).await.is_err() && !dir.join("n").exists());
        assert_eq!(std::fs::read(fetch(&other, &dir, true).await.unwrap()).unwrap(), body);
        assert_eq!(*asked.lock(), ["9", "5", "0"]);
        let _ = std::fs::remove_dir_all(dir);
    }
    /// Le vrai fichier, chez son auteur : `cargo test -- --ignored`. Les autres essais n'ont pas besoin d'Internet.
    #[tokio::test]
    #[ignore]
    async fn the_upscale_model_downloads() {
        let dir = std::env::temp_dir().join(format!("jcs-model-{}", crate::util::new_id()));
        let path = fetch(&GROWER, &dir, true).await.unwrap();
        assert_eq!(std::fs::metadata(path).unwrap().len(), 17_938_799);
        let _ = std::fs::remove_dir_all(dir);
    }
    #[test]
    fn masks_join_without_crumbs() {
        let block = |on: &dyn Fn(u32, u32) -> u8| GrayImage::from_fn(200, 200, |x, y| Luma([on(x, y)]));
        let a = block(&|x, y| if (50..150).contains(&x) && y > 60 { 255 } else if x < 3 && y < 3 { 255 } else { 10 });
        let b = block(&|x, y| if (150..190).contains(&x) && (100..160).contains(&y) { 230 } else { 0 });
        let m = merge_masks(&[a, b]);
        assert_eq!([m.get_pixel(100, 100)[0], m.get_pixel(1, 1)[0], m.get_pixel(20, 20)[0]], [255, 0, 0]);
        assert!(m.get_pixel(170, 120)[0] > 240);
    }
    #[test]
    fn the_backdrop_leaves_the_edges() {
        // Sujet rouge sur fond vert : au bord, moitié-moitié.
        let alpha = |x: u32| if x < 48 { 255u8 } else if x > 52 { 0 } else { (255 - (x - 48) * 51) as u8 };
        let mask = GrayImage::from_fn(100, 100, |x, _| Luma([alpha(x)]));
        let image = RgbImage::from_fn(100, 100, |x, _| image::Rgb([alpha(x), 255 - alpha(x), 0]));
        let clean = clean_edges(&image, &mask);
        let p = clean.get_pixel(50, 50);
        assert!(p[0] > 200 && p[1] < 55, "{p:?}");
        assert_eq!(clean.get_pixel(20, 50), image.get_pixel(20, 50));
    }
    #[test]
    fn frames_stay_in_the_image() {
        for z in [Zone { x: 0.0, y: 0.0, w: 40.0, h: 50.0, score: 1.0 }, Zone { x: 700.0, y: 1100.0, w: 130.0, h: 110.0, score: 1.0 }, Zone { x: 0.0, y: 0.0, w: 832.0, h: 1216.0, score: 1.0 }] {
            let ([x, y, w, h], [tw, th]) = frame(&z, 832, 1216);
            assert!(x + w <= 832 && y + h <= 1216 && tw % 16 == 0 && th % 16 == 0 && tw <= 1024 && th <= 1024, "{z:?}");
        }
        assert_eq!(painted(&GrayImage::new(5, 5)), None);
    }
    #[test]
    fn upscaling_knows_its_limits() {
        assert!(fits(832 * 4, 1216 * 4) && fits(1024 * 4, 1536 * 4) && fits(1920 * 2, 1080 * 2));
        assert!(!fits(1536 * 4, 2048 * 4) && !fits(300 * 4, 2100 * 4));
    }
}
