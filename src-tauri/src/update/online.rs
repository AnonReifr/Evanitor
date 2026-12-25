//! La nouvelle version sur GitHub : regardée une fois par jour au plus, téléchargée seulement quand je clique.
//! Aucun compte ni jeton : la page est publique. L'app n'accepte que ce qui est signé par ma clé ; même un compte GitHub volé
//! ne ferait rien installer. GitHub injoignable : rien d'autre ne change dans l'app.
use std::time::Duration;

use base64::{Engine, engine::general_purpose::STANDARD};
use parking_lot::Mutex;
use serde_json::{Value, json};

use super::{VERSION, newer, state, system, tell};
use crate::error::{Res, app as fault, fail};
use crate::net;
use crate::settings;
use crate::util::{Js, now_iso, sleep};

/// Mon dépôt officiel, « janitor-creator-studio » avant la 0.17.0 : GitHub y renvoie les anciennes apps. Rien dans l'app ne permet d'en changer.
pub const HOME: &str = "https://github.com/AnonReifr/Evanitor";
/// Moitié publique de ~/Android/janitor-creator-studio-updates.pem (ed25519).
const KEY: &str = "a048a0f41fd13caec6be82fffb75437280ce7a462f1523120bd67356b16e9340";
const DAY: u64 = 86_400;
/// Un APK pèse une trentaine de Mo, une AppImage 130.
const MAX: u64 = 400 * 1024 * 1024;

/// Sous Linux, le module de Tauri télécharge lui-même : seule la version sert.
#[cfg_attr(target_os = "linux", allow(dead_code))]
#[derive(Clone)]
pub struct Found { pub version: String, pub notes: String, pub name: String, pub sha: String, pub size: u64 }
#[derive(Clone)]
pub struct Now { pub found: Option<Found>, pub look: &'static str, pub checked: Option<String>, pub progress: Option<u64> }
static NOW: Mutex<Now> = Mutex::new(Now { found: None, look: "idle", checked: None, progress: None });

pub fn home() -> String {
    #[cfg(feature = "e2e")]
    if let Some(home) = std::env::var("JCS_UPDATES").ok().or_else(|| option_env!("JCS_UPDATES").map(str::to_owned)) {
        return home;
    }
    HOME.to_owned()
}
pub fn key() -> String {
    #[cfg(feature = "e2e")]
    if let Some(key) = std::env::var("JCS_UPDATES_KEY").ok().or_else(|| option_env!("JCS_UPDATES_KEY").map(str::to_owned)) {
        return key;
    }
    KEY.to_owned()
}
pub fn bytes(hex: &str) -> Vec<u8> {
    (0..hex.len() / 2).filter_map(|i| u8::from_str_radix(hex.get(i * 2..i * 2 + 2)?, 16).ok()).collect()
}
pub fn now() -> Now {
    NOW.lock().clone()
}
pub fn found() -> Res<Found> {
    NOW.lock().found.clone().ok_or_else(|| fault("This is already the latest version."))
}
/// Où en est le téléchargement, en pour cent. null : aucun en cours.
pub fn progress(percent: Option<u64>) {
    let moved = {
        let mut now = NOW.lock();
        let moved = now.progress != percent;
        now.progress = percent;
        moved
    };
    if moved {
        tell();
    }
}

/// Le texte signé, si la signature est la mienne.
fn signed(file: &[u8], key: &str) -> Option<Value> {
    let file: Value = serde_json::from_slice(file).ok()?;
    let text = file["signed"].as_str()?;
    let signature = STANDARD.decode(file["signature"].as_str()?).ok()?;
    ring::signature::UnparsedPublicKey::new(&ring::signature::ED25519, bytes(key)).verify(text.as_bytes(), &signature).ok()?;
    serde_json::from_str(text).ok()
}
/// La version annoncée, si elle est plus récente et si elle a un fichier pour cet appareil.
fn read(told: &Value, kind: &str) -> Res<Option<Found>> {
    let version = told["version"].text();
    if !newer(&version, VERSION) {
        return Ok(None);
    }
    let entry = &told["files"][kind];
    let (name, sha, size) = (entry["name"].text(), entry["sha256"].text(), entry["size"].as_u64().unwrap_or(0));
    let plain = |t: &str| !t.is_empty() && !t.starts_with('.') && t.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b));
    if !plain(&name) || !plain(&version) || sha.len() != 64 || size == 0 || size > MAX {
        return fail("This version has no file for this device.");
    }
    Ok(Some(Found { version, notes: told["notes"].text(), name, sha, size }))
}
async fn look(kind: &str) -> Res<(String, Option<Found>)> {
    let lost = || fault("GitHub can’t be reached.");
    let ask = net::IMAGES.get(format!("{}/releases/latest/download/update.json", home())).timeout(Duration::from_secs(30)).send();
    let res = ask.await.map_err(|_| lost())?;
    if !res.status().is_success() || res.content_length().is_some_and(|n| n > 65_536) {
        return Err(lost());
    }
    let file = res.text().await.map_err(|_| lost())?;
    let told = signed(file.as_bytes(), &key()).ok_or_else(|| fault("This update isn’t signed by the app’s author."))?;
    Ok((file, read(&told, kind)?))
}
fn seconds() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// « Check for updates », et la vérification du jour. Une panne de réseau se lit dans Settings, sans message.
pub async fn check() -> Res<Value> {
    let Some(kind) = system::kind() else { return Ok(state()) };
    if NOW.lock().look == "looking" {
        return Ok(state());
    }
    NOW.lock().look = "looking";
    tell();
    let seen = look(kind).await;
    let mut kept = settings::flag("update");
    kept["at"] = json!(seconds());
    {
        let mut now = NOW.lock();
        match seen {
            Ok((file, found)) => {
                (now.look, now.found, now.checked) = ("ok", found, Some(now_iso()));
                kept["file"] = json!(file);
                kept["checked"] = json!(now.checked);
            }
            Err(error) => {
                eprintln!("Update check: {error}");
                now.look = "failed";
            }
        }
    }
    let _ = settings::set_flag("update", kept);
    tell();
    Ok(state())
}
/// À l'ouverture : ce qui était connu hier, puis une vérification si la dernière a plus d'un jour, même ratée.
pub fn start() {
    let Some(kind) = system::kind() else { return };
    let kept = settings::flag("update");
    if let Some(told) = signed(kept["file"].str().as_bytes(), &key()) {
        let mut now = NOW.lock();
        now.found = read(&told, kind).ok().flatten();
        now.checked = kept["checked"].opt_text();
    }
    tauri::async_runtime::spawn(async {
        sleep(if cfg!(feature = "e2e") { 300 } else { 6000 }).await;
        loop {
            // Une horloge reculée ne bloque pas les vérifications.
            let last = settings::flag("update")["at"].as_u64().filter(|at| *at <= seconds()).unwrap_or(0);
            if seconds() - last >= DAY {
                let _ = check().await;
            }
            sleep(3_600_000).await;
        }
    });
}

/// Le fichier de Windows et d'Android : téléchargé, puis comparé à l'empreinte signée.
#[cfg(not(target_os = "linux"))]
pub mod file {
    use std::io::{Read, Write};
    use std::path::{Path, PathBuf};

    use futures_util::StreamExt;
    use sha2::{Digest, Sha256};
    use tauri::Manager;
    use tokio::time::timeout;

    use super::*;
    use crate::core::app;
    use crate::util::heavy;

    fn folder() -> Res<PathBuf> {
        Ok(match std::env::var_os("JCS_DATA_DIR") {
            Some(dir) => PathBuf::from(dir).join("online"),
            None => app().path().app_cache_dir()?.join("update"),
        })
    }
    fn hex(sum: Sha256) -> String {
        sum.finalize().iter().map(|b| format!("{b:02x}")).collect()
    }
    fn sum(path: &Path) -> Option<(Sha256, u64)> {
        let mut file = std::fs::File::open(path).ok()?;
        let (mut sum, mut size, mut chunk) = (Sha256::new(), 0, vec![0; 1 << 20]);
        loop {
            match file.read(&mut chunk).ok()? {
                0 => return Some((sum, size)),
                read => {
                    sum.update(&chunk[..read]);
                    size += read as u64;
                }
            }
        }
    }
    /// Le fichier entier et vérifié. Déjà là, il ne revient pas deux fois.
    pub async fn get(found: &Found) -> Res<PathBuf> {
        let dir = folder()?;
        std::fs::create_dir_all(&dir)?;
        let path = dir.join(format!("{}-{}", found.version, found.name));
        let part = path.with_extension("part");
        // Il ne reste que cette version : les téléchargements d'avant ne servent plus.
        for old in std::fs::read_dir(&dir)?.flatten().map(|e| e.path()).filter(|p| *p != path && *p != part) {
            let _ = std::fs::remove_file(old);
        }
        let there = path.clone();
        if heavy(move || sum(&there)).await.is_none_or(|(s, _)| hex(s) != found.sha) {
            progress(Some(0));
            let done = fetch(found, &part).await;
            progress(None);
            done?;
            std::fs::rename(&part, &path)?;
        }
        Ok(path)
    }
    /// Une coupure laisse un « .part », continué la fois d'après.
    async fn fetch(found: &Found, part: &Path) -> Res<()> {
        let lost = || fault("The download stopped. Tap Update to continue it.");
        let kept = part.to_owned();
        let (mut hash, mut done) = heavy(move || sum(&kept)).await.filter(|(_, n)| *n < found.size).unwrap_or_default();
        let mut ask = net::IMAGES.get(format!("{}/releases/download/v{}/{}", home(), found.version, found.name));
        if done > 0 {
            ask = ask.header("range", format!("bytes={done}-"));
        }
        let res = timeout(Duration::from_secs(60), ask.send()).await.map_err(|_| lost())?.map_err(|_| lost())?;
        if !res.status().is_success() {
            let _ = std::fs::remove_file(part);
            return Err(lost());
        }
        if res.status().as_u16() != 206 {
            (hash, done) = (Sha256::new(), 0);
        }
        let mut file = std::fs::OpenOptions::new().create(true).write(true).append(done > 0).truncate(done == 0).open(part)?;
        let mut stream = res.bytes_stream();
        while let Some(chunk) = timeout(Duration::from_secs(60), stream.next()).await.map_err(|_| lost())? {
            let chunk = chunk.map_err(|_| lost())?;
            done += chunk.len() as u64;
            if done > found.size { break }
            file.write_all(&chunk)?;
            hash.update(&chunk);
            progress(Some(done * 100 / found.size));
        }
        file.sync_all()?;
        drop(file);
        if done < found.size {
            return Err(lost());
        }
        if done > found.size || hex(hash) != found.sha {
            let _ = std::fs::remove_file(part);
            return fail("The downloaded file is damaged. Nothing was installed.");
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_my_signature_counts() {
        use ring::signature::{Ed25519KeyPair, KeyPair};
        let pair = Ed25519KeyPair::from_seed_unchecked(&[7; 32]).unwrap();
        let public: String = pair.public_key().as_ref().iter().map(|b| format!("{b:02x}")).collect();
        let text = r#"{"version":"9.0.0"}"#;
        let file = |text: &str, by: &[u8]| serde_json::to_vec(&json!({ "signed": text, "signature": STANDARD.encode(by) })).unwrap();
        let good = pair.sign(text.as_bytes());
        assert_eq!(signed(&file(text, good.as_ref()), &public).unwrap()["version"], "9.0.0");
        assert!(signed(&file(r#"{"version":"9.0.1"}"#, good.as_ref()), &public).is_none());
        assert!(signed(&file(text, good.as_ref()), KEY).is_none());
        assert!(signed(&file(text, b""), &public).is_none() && signed(b"<html>", &public).is_none());
        assert_eq!(KEY.len(), 64);
    }
}
