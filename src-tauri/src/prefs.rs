//! « Compatibility mode » : désactivé par défaut, jamais imposé. À lire avant le premier appel à GTK.
use std::path::PathBuf;

use tauri::{window::Color, AppHandle, Manager};

use crate::error::{AppError, Res};

const FILE: &str = "compatibility-mode";
const LOOK: &str = "window-colour";

fn early_dir() -> Option<PathBuf> {
    #[cfg(target_os = "linux")]
    {
        let base = std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from).filter(|p| p.is_absolute())
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))?;
        return Some(base.join("app.janitorcreator.studio"));
    }
    #[allow(unreachable_code)]
    None
}
pub fn compatibility() -> bool {
    early_dir().is_some_and(|dir| dir.join(FILE).exists())
}
/// À appeler avant tout : les moteurs d'affichage lisent ces réglages en démarrant.
pub fn apply() {
    #[cfg(target_os = "linux")]
    // SAFETY : tout premier appel du programme, aucun autre fil n'existe encore.
    unsafe {
        if compatibility() {
            // Les images passent par la mémoire ordinaire au lieu d'être partagées par la carte graphique : c'est ce partage qui bugue.
            // DISABLE_DMABUF_RENDERER règle le même souci, mais dessine tout sur un seul cœur : deux fois moins fluide.
            std::env::set_var("WEBKIT_DMABUF_RENDERER_FORCE_SHM", "1");
        }
        quiet_audio();
        // Les pages web tournent dans un bac à sable quand le système sait le faire.
        if can_sandbox() {
            std::env::set_var("WEBKIT_FORCE_SANDBOX", "1");
        }
    }
}
/// Le GStreamer d'une AppImage ne connaît que les éléments posés à côté de lui. Sa liste est à part : celle du système ne bouge pas.
#[cfg(target_os = "linux")]
fn bundled_audio(root: PathBuf, base: &std::path::Path) {
    let _ = std::fs::create_dir_all(base);
    // SAFETY : apply() est le premier appel du programme, aucun autre fil n'existe encore.
    unsafe {
        std::env::set_var("GST_PLUGIN_SYSTEM_PATH_1_0", root.join("usr/lib/gstreamer-1.0"));
        std::env::set_var("GST_REGISTRY_1_0", base.join("registry.bin"));
        // Relancée par une ancienne version après une mise à jour : son élément muet passerait devant le vrai.
        std::env::remove_var("GST_PLUGIN_PATH");
    }
}
/// Sans l'« autoaudiosink » de gst-plugins-good, WebKit s'arrête dès qu'une page joue un son. L'app en branche alors un, muet.
#[cfg(target_os = "linux")]
fn quiet_audio() {
    let Some(base) = std::env::var_os("XDG_CACHE_HOME").map(PathBuf::from).filter(|p| p.is_absolute()).or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".cache"))).map(|p| p.join("app.janitorcreator.studio/gst")) else { return };
    if let Some(root) = std::env::var_os("APPDIR").map(PathBuf::from).filter(|r| r.join("usr/lib/gstreamer-1.0/libgstapp.so").exists()) {
        return bundled_audio(root, &base);
    }
    let system = std::env::var_os("GST_PLUGIN_SYSTEM_PATH_1_0").or_else(|| std::env::var_os("GST_PLUGIN_SYSTEM_PATH")).unwrap_or_default();
    let known = ["/usr/lib/gstreamer-1.0", "/usr/lib64/gstreamer-1.0", "/usr/lib/x86_64-linux-gnu/gstreamer-1.0", "/usr/lib/aarch64-linux-gnu/gstreamer-1.0", "/usr/local/lib/gstreamer-1.0"];
    if std::env::split_paths(&system).chain(known.iter().map(PathBuf::from)).any(|d| d.join("libgstautodetect.so").exists()) {
        return;
    }
    let (dir, bytes) = (base, include_bytes!(concat!(env!("OUT_DIR"), "/libgstjcsaudio.so")));
    let (file, next) = (dir.join("libgstjcsaudio.so"), dir.join("next"));
    // Déjà là et pareil : GStreamer n'a rien à relire.
    let there = std::fs::read(&file).is_ok_and(|b| b == bytes) || std::fs::create_dir_all(&dir).and_then(|()| std::fs::write(&next, bytes)).and_then(|()| std::fs::rename(&next, &file)).is_ok();
    if there {
        let mut all = vec![dir];
        all.extend(std::env::var_os("GST_PLUGIN_PATH").iter().flat_map(std::env::split_paths));
        if let Ok(joined) = std::env::join_paths(all) {
            // SAFETY : apply() est le premier appel du programme, aucun autre fil n'existe encore.
            unsafe { std::env::set_var("GST_PLUGIN_PATH", joined) };
        }
    }
}
/// bubblewrap et son relais sont installés, le noyau les accepte et le bus de session répond. Sinon WebKit arrêterait l'app.
/// Dans une AppImage, les processus de WebKit sont dans une image que le bac à sable ne voit pas.
#[cfg(target_os = "linux")]
fn can_sandbox() -> bool {
    let bus = std::env::var("DBUS_SESSION_BUS_ADDRESS").ok().and_then(|a| Some(a.strip_prefix("unix:path=")?.split([',', ';']).next()?.to_owned()))
        .or_else(|| std::env::var("XDG_RUNTIME_DIR").ok().map(|d| format!("{d}/bus")));
    if std::env::var_os("APPIMAGE").is_some() || !bus.is_some_and(|path| std::os::unix::net::UnixStream::connect(path).is_ok()) {
        return false;
    }
    let quiet = |name: &str, args: &[&str]| {
        std::process::Command::new(name).args(args).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status().is_ok_and(|s| s.success())
    };
    quiet("xdg-dbus-proxy", &["--version"]) && quiet("bwrap", &["--ro-bind", "/", "/", "--unshare-user", "--unshare-pid", "true"])
}
/// Prend effet au prochain démarrage.
pub fn set_compatibility(app: &AppHandle, on: bool) -> Res<()> {
    let dir = app.path().app_config_dir()?;
    let fail = |e: std::io::Error| AppError::new(format!("The setting couldn’t be saved: {e}"), "APP");
    if on {
        std::fs::create_dir_all(&dir).map_err(fail)?;
        std::fs::write(dir.join(FILE), "").map_err(fail)
    } else if dir.join(FILE).exists() {
        std::fs::remove_file(dir.join(FILE)).map_err(fail)
    } else {
        Ok(())
    }
}
/// « #4455a5 » → couleur. Le fichier n'est qu'un confort : illisible, la couleur du thème par défaut.
fn colour(text: &str) -> Option<Color> {
    let hex = text.trim().strip_prefix('#').filter(|h| h.len() == 6 && h.is_ascii())?;
    let part = |at: usize| u8::from_str_radix(&hex[at..at + 2], 16).ok();
    Some(Color(part(0)?, part(2)?, part(4)?, 255))
}
/// La couleur de la fenêtre avant la première image : celle du thème choisi la dernière fois.
#[cfg(desktop)]
pub fn look(app: &AppHandle) -> Color {
    let kept = app.path().app_config_dir().ok().and_then(|dir| std::fs::read_to_string(dir.join(LOOK)).ok());
    kept.as_deref().and_then(colour).unwrap_or(Color(11, 12, 22, 255))
}
pub fn set_look(app: &AppHandle, text: &str) -> Res<()> {
    let chosen = colour(text).ok_or_else(|| AppError::new("This isn’t a colour.", "APP"))?;
    #[cfg(desktop)]
    if let Some(window) = app.get_webview_window(crate::MAIN) {
        let _ = window.set_background_color(Some(chosen));
    }
    #[cfg(mobile)]
    let _ = chosen;
    let dir = app.path().app_config_dir()?;
    let fail = |e: std::io::Error| AppError::new(format!("The theme couldn’t be saved: {e}"), "APP");
    std::fs::create_dir_all(&dir).map_err(fail)?;
    std::fs::write(dir.join(LOOK), text.trim()).map_err(fail)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_window_colour() {
        assert_eq!(colour("#4455a5\n"), Some(Color(0x44, 0x55, 0xa5, 255)));
        for wrong in ["", "4455a5", "#4455a", "#4455zz", "#é455a"] {
            assert_eq!(colour(wrong), None, "{wrong}");
        }
    }
}
