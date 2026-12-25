//! Mises à jour : une seule source, les Releases publiques de mon dépôt GitHub, écrit dans le code (online.rs).
//! L'app regarde une fois par jour au plus, dit ce qu'elle a trouvé, et n'installe rien sans mon clic :
//! - AppImage : le module de mise à jour de Tauri, signature vérifiée (linux.rs) ;
//! - .deb : la page GitHub s'ouvre, le paquet appartient au système ;
//! - Windows : le fichier .exe se remplace lui-même (windows.rs) ;
//! - Android : l'APK va à l'installateur du téléphone, qui n'accepte que la même clé de signature (android.rs).
use serde_json::{Value, json};

use crate::core::emit;

mod online;
#[cfg_attr(target_os = "android", path = "update/android.rs")]
#[cfg_attr(target_os = "linux", path = "update/linux.rs")]
#[cfg_attr(windows, path = "update/windows.rs")]
mod system;
pub use online::{HOME, check};
pub use system::install;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

pub fn start() {
    #[cfg(desktop)]
    system::start();
    online::start();
}
/// Ce que montre Settings → About and updates.
pub fn state() -> Value {
    let now = online::now();
    json!({
        "version": VERSION, "found": now.found.map(|f| json!({ "version": f.version, "notes": f.notes })), "look": if system::kind().is_none() { "off" } else { now.look },
        "checkedAt": now.checked, "how": if system::kind() == Some("deb") { "page" } else { "install" }, "progress": now.progress
    })
}

fn parts(version: &str) -> [u32; 3] {
    let mut numbers = version.split('.').map(|n| n.trim().parse().unwrap_or(0));
    std::array::from_fn(|_| numbers.next().unwrap_or(0))
}
fn newer(version: &str, than: &str) -> bool {
    parts(version) > parts(than)
}
fn tell() {
    emit("update", state());
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn compares_versions() {
        assert!(newer("0.10.0", "0.9.9") && newer("1.0", "0.99.99") && newer("0.3.1", "0.3.0"));
        assert!(!newer("0.3.0", "0.3.0") && !newer("0.2.9", "0.3.0") && !newer("junk", "0.0.1"));
    }
}
