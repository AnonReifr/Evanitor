//! Les liens qui ouvrent l'app sur un bot partagé. Ils arrivent d'un navigateur (`evanitor://join/CODE`), d'une page
//! d'invitation collée, ou du bouton « Rejoindre » de Discord. L'interface vient chercher le code et entre aussitôt.
use parking_lot::Mutex;
use serde_json::{Value, json};
use tauri_plugin_deep_link::DeepLinkExt;

use crate::core::{app, emit};
use crate::team;

/// La page d'invitation (join/index.html, mise en ligne par scripts/publish.mjs). Discord et les messageries ne rendent
/// cliquables que les adresses https. Le code est après le « # » : le navigateur ne l'envoie à aucun serveur.
const PAGE: &str = "https://anonreifr.github.io/Evanitor/join/";

/// Un clic reçu avant que l'interface existe attend ici.
static WAITING: Mutex<Option<String>> = Mutex::new(None);

pub fn link(code: &str) -> String {
    format!("{PAGE}#{code}")
}
/// Un texte venu d'ailleurs : seul un code valide compte, le reste est ignoré.
pub fn heard(text: &str) {
    if let Some(code) = team::read_code(text) {
        *WAITING.lock() = Some(code);
        emit("invited", Value::Null);
    }
    show();
}
/// Ramène la fenêtre devant : je viens de cliquer ailleurs.
fn show() {
    #[cfg(all(desktop, not(feature = "e2e")))]
    if let Some(main) = crate::core::main_window() {
        let _ = main.unminimize();
        let _ = main.set_focus();
    }
}
/// L'invitation qui attend, une seule fois.
pub fn take() -> Value {
    json!(WAITING.lock().take())
}
pub fn start() {
    let links = app().deep_link();
    for url in links.get_current().ok().flatten().unwrap_or_default() {
        heard(url.as_str());
    }
    links.on_open_url(|event| event.urls().iter().for_each(|url| heard(url.as_str())));
    // L'app portable n'a pas d'installateur : elle dit elle-même au système qu'elle ouvre ces liens. Pas pendant les essais.
    #[cfg(any(windows, target_os = "linux"))]
    if !cfg!(feature = "e2e") || std::env::var_os("JCS_E2E_LINKS").is_some() {
        std::thread::spawn(|| if let Err(error) = register() {
            eprintln!("Invitation links: {error}");
        });
    }
}
#[cfg(windows)]
fn register() -> crate::error::Res<()> {
    app().deep_link().register_all().map_err(|e| crate::error::app(e.to_string()))
}
/// Le module de Tauri lance les outils du système avec les bibliothèques de l'AppImage, et ils plantent. Ici, ils partent propres.
#[cfg(target_os = "linux")]
fn register() -> crate::error::Res<()> {
    use std::process::Command;
    use tauri::Manager;
    const FILE: &str = "janitor-creator-studio-handler.desktop";
    let env = app().env();
    let exe = match &env.appimage {
        Some(file) => file.into(),
        None => tauri::process::current_binary(&env)?,
    };
    let dir = app().path().data_dir()?.join("applications");
    std::fs::create_dir_all(&dir)?;
    // xdg-mime y écrit son choix, et ne crée pas le dossier.
    std::fs::create_dir_all(app().path().config_dir()?)?;
    let file = dir.join(FILE);
    let text = entry(&exe.to_string_lossy(), &schemes());
    if std::fs::read_to_string(&file).ok().as_deref() != Some(&text) {
        std::fs::write(&file, text)?;
    }
    let tool = |name: &str| {
        let mut command = Command::new(name);
        command.env_clear();
        for key in ["HOME", "LANG", "PATH", "DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CURRENT_DESKTOP", "DESKTOP_SESSION", "DBUS_SESSION_BUS_ADDRESS"] {
            if let Some(value) = std::env::var_os(key) {
                command.env(key, value);
            }
        }
        command
    };
    // Ce premier outil n'existe pas partout : il ne fait qu'accélérer la recherche.
    let _ = tool("update-desktop-database").arg(&dir).status();
    let mut choose = tool("xdg-mime");
    choose.args(["default", FILE]).args(schemes().iter().map(|s| format!("x-scheme-handler/{s}")));
    if choose.status()?.success() { Ok(()) } else { crate::error::fail("xdg-mime refused.") }
}
/// Les mêmes que pour Windows, dans tauri.conf.json : evanitor, et celui que Discord ouvre.
#[cfg(target_os = "linux")]
fn schemes() -> Vec<String> {
    let of = &app().config().plugins.0;
    of.get("deep-link").map(|c| crate::util::to_list(&c["desktop"]["schemes"])).unwrap_or_default()
}
/// xdg-open, que Chrome et Discord appellent sous niri ou sway, ne comprend pas un chemin entre guillemets : ils ne viennent
/// que s'il en faut.
#[cfg(target_os = "linux")]
fn entry(exe: &str, schemes: &[String]) -> String {
    let plain = exe.chars().all(|c| c.is_alphanumeric() || matches!(c, '/' | '.' | '_' | '-' | '+' | '@' | ':' | ','));
    let quoted = exe.chars().flat_map(|c| if matches!(c, '"' | '`' | '$' | '\\') { vec!['\\', c] } else { vec![c] }).collect::<String>();
    let exec = if plain { exe.to_owned() } else { format!("\"{quoted}\"") };
    let kinds: String = schemes.iter().map(|s| format!("x-scheme-handler/{s};")).collect();
    format!("[Desktop Entry]\nType=Application\nName=Evanitor\nExec={exec} %u\nTerminal=false\nNoDisplay=true\nMimeType={kinds}\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn every_way_in_gives_the_code() {
        let code = "ABCD-EFGH-JKMN-PQRS";
        for text in [link(code), format!("evanitor://join/{code}"), format!("evanitor://join/{}", code.to_lowercase()), format!("Come help! {}", link(code)), format!("<{}>", link(code)), code.to_owned()] {
            assert_eq!(team::read_code(&text).as_deref(), Some(code), "{text}");
        }
        for text in ["evanitor://join/", "evanitor://join/../../etc", PAGE, "discord-123456789012345678://"] {
            assert_eq!(team::read_code(text), None, "{text}");
        }
    }
    #[cfg(target_os = "linux")]
    #[test]
    fn quotes_only_when_needed() {
        let exec = |path| entry(path, &["evanitor".into()]).lines().find_map(|l| l.strip_prefix("Exec=").map(str::to_owned)).unwrap();
        assert_eq!(exec("/home/a/Téléchargements/Evanitor.AppImage"), "/home/a/Téléchargements/Evanitor.AppImage %u");
        assert_eq!(exec("/home/a/My $apps/Evanitor.AppImage"), "\"/home/a/My \\$apps/Evanitor.AppImage\" %u");
    }
}
