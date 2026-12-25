//! Le ComfyUI installé sur ce PC par ComfyUI Desktop : l'app le trouve, le démarre quand elle en a besoin, et l'arrête en se fermant.
//! Rien n'y est modifié : mêmes modèles, mêmes dossiers, mêmes options que quand je l'ouvre moi-même.
use std::fs::{File, read_to_string};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};

use parking_lot::Mutex;
use serde_json::Value;
use tauri::Manager;

use crate::core::{app, data_dir};
use crate::util::Js;

/// Celui que l'app a démarré elle-même. Un ComfyUI que j'ai ouvert n'est jamais arrêté.
static OWN: Mutex<Option<Child>> = Mutex::new(None);

struct Install {
    root: PathBuf,
    args: Vec<String>,
}
fn read(path: &Path) -> Value {
    read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null)
}
/// L'installation que ComfyUI Desktop note dans mes dossiers.
fn find() -> Option<Install> {
    let desk = app().path().data_dir().ok()?.join("comfyui-desktop-2");
    let options = read(&app().path().config_dir().ok()?.join("comfyui-desktop-2/settings.json"));
    let list = read(&desk.join("installations.json"));
    let one = list.items().iter().find(|i| i["status"] == "installed" && python(Path::new(i["installPath"].str())).is_file())?;
    let mut args: Vec<String> = one["launchArgs"].str().split_whitespace().map(str::to_owned).collect();
    let mut add = |name: &str, path: PathBuf| {
        if path.exists() {
            args.extend([name.to_owned(), path.to_string_lossy().into_owned()]);
        }
    };
    add("--extra-model-paths-config", desk.join("instance-model-paths").join(format!("{}.yaml", one["id"].str())));
    for (name, key) in [("--input-directory", "inputDir"), ("--output-directory", "outputDir")] {
        if let Some(dir) = options[key].opt_text() {
            add(name, dir.into());
        }
    }
    Some(Install { root: one["installPath"].str().into(), args })
}
/// Le dossier où ComfyUI range ses images.
pub fn output_dir() -> Option<PathBuf> {
    let options = read(&app().path().config_dir().ok()?.join("comfyui-desktop-2/settings.json"));
    options["outputDir"].opt_text().map(PathBuf::from).or_else(|| find().map(|i| i.root.join("ComfyUI/output")))
}
fn python(root: &Path) -> PathBuf {
    root.join("ComfyUI/.venv/bin/python3")
}
fn log_file() -> PathBuf {
    data_dir().join("comfyui.log")
}

/// Toujours cet ordinateur ; mon réseau local en plus, seulement si je l'ai demandé. Jamais 0.0.0.0.
fn listen() -> String {
    match crate::comfy::lan_ip().filter(|_| crate::settings::get()["comfyLan"] == true) {
        Some(ip) => format!("127.0.0.1,{ip}"),
        None => "127.0.0.1".into(),
    }
}
/// L'app a démarré celui qui tourne.
pub fn is_own() -> bool {
    OWN.lock().as_mut().is_some_and(|c| matches!(c.try_wait(), Ok(None)))
}
/// Démarre le serveur, sans fenêtre. Faux si aucun ComfyUI n'est installé ici.
pub fn start(port: u16) -> std::io::Result<bool> {
    use std::os::unix::process::CommandExt;
    let mut own = OWN.lock();
    if own.as_mut().is_some_and(|c| matches!(c.try_wait(), Ok(None))) {
        return Ok(true);
    }
    let Some(found) = find() else { return Ok(false) };
    let log = File::create(log_file())?;
    let mut command = Command::new(python(&found.root));
    command.current_dir(&found.root).args(["-s", "ComfyUI/main.py"]).args(&found.args)
        .args(["--listen", &listen(), "--port", &port.to_string(), "--disable-auto-launch"])
        .stdin(Stdio::null()).stdout(log.try_clone()?).stderr(log)
        // Un groupe à part : l'arrêt emporte aussi ce que ComfyUI a lancé.
        .process_group(0);
    // Ce que l'AppImage règle pour l'app ne vaut pas pour le Python de ComfyUI.
    for name in ["LD_LIBRARY_PATH", "LD_PRELOAD", "PYTHONHOME", "PYTHONPATH", "PYTHONDONTWRITEBYTECODE", "APPDIR", "APPIMAGE", "GST_PLUGIN_SYSTEM_PATH_1_0", "GST_REGISTRY_1_0", "GST_PLUGIN_PATH"] {
        command.env_remove(name);
    }
    *own = Some(command.spawn()?);
    Ok(true)
}
/// Ce qu'il a dit en dernier, s'il s'est arrêté tout seul.
pub fn failure() -> Option<String> {
    let ended = OWN.lock().as_mut().is_some_and(|c| !matches!(c.try_wait(), Ok(None)));
    ended.then(|| read_to_string(log_file()).unwrap_or_default().lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("It closed right away.").trim().to_owned())
}
/// L'app se ferme : son ComfyUI aussi, et la carte graphique est libérée.
pub fn stop() {
    let Some(mut child) = OWN.lock().take() else { return };
    if matches!(child.try_wait(), Ok(None)) {
        let _ = Command::new("kill").args(["-TERM", "--", &format!("-{}", child.id())]).status();
    }
}
