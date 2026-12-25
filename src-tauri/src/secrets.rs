//! Secrets, dans le trousseau du système seulement. Jamais dans SQLite, les journaux, les exports ni les sauvegardes.
//! Seuls leurs NOMS sont notés dans la base, pour savoir lesquels existent sans ouvrir le trousseau.
use std::collections::HashMap;

use parking_lot::Mutex;
use serde_json::{Value, json};

use crate::error::{AppError, Res, fail};
use crate::settings;
use crate::util::{Js, heavy, to_list};

/// Sans trousseau : une clé reste utilisable jusqu'à la fermeture.
static MEMORY: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

pub const HELP: &str = "No secure keyring is available, so nothing is remembered.
To turn one on:
• GNOME, niri, sway, Hyprland, i3…: install gnome-keyring and libsecret (Debian/Ubuntu: sudo apt install gnome-keyring libsecret-1-0; Arch: sudo pacman -S gnome-keyring libsecret), then open a new session.
• KDE Plasma: turn on KWallet in System Settings > KDE Wallet.
Then restart the app.";
const NAMES: [&str; 2] = [crate::studio::pixai::KEY, crate::studio::tensor::KEY];

#[cfg(target_os = "linux")]
mod vault {
    use super::*;
    pub const BACKEND: &str = "secret-service";

    /// Les essais (JCS_DATA_DIR) ne partagent jamais les entrées de la vraie app.
    fn service() -> &'static str {
        if std::env::var_os("JCS_DATA_DIR").is_some() { "app.janitorcreator.studio.test" } else { "app.janitorcreator.studio" }
    }
    /// Branche le trousseau à la première utilisation. À appeler hors des fils de l'interface.
    pub fn connect() -> bool {
        static READY: Mutex<bool> = Mutex::new(false);
        let mut ready = READY.lock();
        if !*ready && let Ok(store) = zbus_secret_service_keyring_store::Store::new() {
            keyring_core::set_default_store(store);
            *ready = true;
        }
        *ready
    }
    fn entry(name: &str) -> Res<keyring_core::Entry> {
        keyring_core::Entry::new(service(), name).map_err(|_| locked())
    }
    pub fn write(name: &str, value: &str) -> Res<()> {
        entry(name)?.set_password(value).map_err(|_| locked())
    }
    pub fn read(name: &str) -> Res<Option<String>> {
        match entry(name)?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring_core::Error::NoEntry) => Ok(None),
            Err(_) => Err(locked()),
        }
    }
    pub fn erase(name: &str) {
        let _ = entry(name).map(|e| e.delete_credential());
    }
}
/// Windows : un fichier par secret, chiffré par DPAPI. Seul mon compte Windows peut le lire, et seulement sur cet ordinateur.
/// Le Gestionnaire d'identification refuse au-delà de 2 560 octets : une session Janitor n'y tient pas.
#[cfg(windows)]
mod vault {
    use std::path::PathBuf;

    use sha2::{Digest, Sha256};
    use windows::Win32::Foundation::{HLOCAL, LocalFree};
    use windows::Win32::Security::Cryptography::{CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData};

    use super::*;
    pub const BACKEND: &str = "windows-dpapi";

    pub fn connect() -> bool {
        seal(b"ready").is_ok()
    }
    /// Le nom du fichier ne dit pas ce qu'il contient.
    fn file(name: &str) -> PathBuf {
        let hash: String = Sha256::digest(name.as_bytes()).iter().take(16).map(|b| format!("{b:02x}")).collect();
        crate::core::data_dir().join("vault").join(format!("{hash}.bin"))
    }
    fn blob(bytes: &[u8]) -> CRYPT_INTEGER_BLOB {
        CRYPT_INTEGER_BLOB { cbData: bytes.len() as u32, pbData: bytes.as_ptr().cast_mut() }
    }
    fn taken(out: CRYPT_INTEGER_BLOB) -> Vec<u8> {
        // SAFETY : Windows vient d'allouer cbData octets à cette adresse ; ils sont copiés, effacés, puis rendus.
        unsafe {
            let memory = std::slice::from_raw_parts_mut(out.pbData, out.cbData as usize);
            let copy = memory.to_vec();
            memory.fill(0);
            LocalFree(Some(HLOCAL(out.pbData.cast())));
            copy
        }
    }
    fn seal(bytes: &[u8]) -> Res<Vec<u8>> {
        let mut out = CRYPT_INTEGER_BLOB::default();
        // SAFETY : l'entrée vit pendant l'appel, qui la lit seulement.
        unsafe { CryptProtectData(&blob(bytes), None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out) }.map_err(|_| locked())?;
        Ok(taken(out))
    }
    fn open(bytes: &[u8]) -> Res<Vec<u8>> {
        let mut out = CRYPT_INTEGER_BLOB::default();
        // SAFETY : l'entrée vit pendant l'appel, qui la lit seulement.
        unsafe { CryptUnprotectData(&blob(bytes), None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out) }.map_err(|_| locked())?;
        Ok(taken(out))
    }
    pub fn write(name: &str, value: &str) -> Res<()> {
        let (path, sealed) = (file(name), seal(value.as_bytes())?);
        std::fs::create_dir_all(path.parent().expect("a folder"))?;
        // À côté puis à la place : une coupure ne laisse jamais un secret à moitié écrit.
        let next = path.with_extension("new");
        std::fs::write(&next, sealed)?;
        Ok(std::fs::rename(&next, &path)?)
    }
    pub fn read(name: &str) -> Res<Option<String>> {
        match std::fs::read(file(name)) {
            Ok(sealed) => String::from_utf8(open(&sealed)?).map(Some).map_err(|_| locked()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(_) => Err(locked()),
        }
    }
    pub fn erase(name: &str) {
        let _ = std::fs::remove_file(file(name));
    }
}
/// Téléphone : chiffré par une clé AES du coffre matériel d'Android (Keystore), qui ne la donne à personne.
#[cfg(target_os = "android")]
mod vault {
    use super::*;
    use crate::phone::ask;
    pub const BACKEND: &str = "android-keystore";

    pub fn connect() -> bool {
        ask("vaultReady", json!({})).is_ok_and(|v| v["ok"] == true)
    }
    pub fn write(name: &str, value: &str) -> Res<()> {
        ask("vaultWrite", json!({ "name": name, "value": value })).map(|_| ()).map_err(|_| locked())
    }
    pub fn read(name: &str) -> Res<Option<String>> {
        ask("vaultRead", json!({ "name": name })).map(|v| v["value"].as_str().map(str::to_owned)).map_err(|_| locked())
    }
    pub fn erase(name: &str) {
        let _ = ask("vaultErase", json!({ "name": name }));
    }
}
fn locked() -> AppError {
    AppError::new("The keyring refuses to decrypt this secret. Unlock it, or enter the value again.", "KEYRING")
}
pub async fn keyring_ready() -> bool {
    heavy(vault::connect).await
}

fn known() -> Vec<String> {
    to_list(&settings::flag("secretNames"))
}
fn note(name: &str, exists: bool) -> Res<()> {
    let mut names = known();
    names.retain(|n| n != name);
    if exists {
        names.push(name.to_owned());
    }
    settings::set_flag("secretNames", json!(names))
}
async fn put(name: &str, value: String) -> Res<()> {
    let key = name.to_owned();
    heavy(move || vault::write(&key, &value)).await?;
    note(name, true)
}
async fn take(name: &str) -> Res<Option<String>> {
    if !known().iter().any(|n| n == name) || !keyring_ready().await {
        return Ok(None);
    }
    let key = name.to_owned();
    heavy(move || vault::read(&key)).await
}
async fn drop_secret(name: &str) -> Res<()> {
    MEMORY.lock().get_or_insert_default().remove(name);
    if !known().iter().any(|n| n == name) {
        return Ok(());
    }
    if keyring_ready().await {
        let key = name.to_owned();
        heavy(move || vault::erase(&key)).await;
    }
    note(name, false)
}
fn in_memory(name: &str) -> Option<String> {
    MEMORY.lock().as_ref().and_then(|m| m.get(name).cloned())
}
/// Dans le trousseau, sinon en mémoire jusqu'à la fermeture.
async fn keep(name: &str, value: String) -> Res<()> {
    if keyring_ready().await {
        return put(name, value).await;
    }
    MEMORY.lock().get_or_insert_default().insert(name.to_owned(), value);
    Ok(())
}

// ───────────── Identifiants ─────────────
pub async fn credential_status() -> Value {
    let can_save = keyring_ready().await;
    let creds = credentials().await.ok().flatten();
    json!({
        "saved": known().iter().any(|n| n == "credentials"), "email": creds.map_or_else(String::new, |c| c.0), "canSave": can_save,
        "backend": if can_save { vault::BACKEND } else { "none" }, "help": if can_save { "" } else { HELP }
    })
}
pub async fn save_credentials(email: &str, password: &str) -> Res<Value> {
    if !keyring_ready().await {
        return Err(AppError::new(HELP, "KEYRING"));
    }
    if email.trim().is_empty() || password.is_empty() {
        return fail("Enter your email and password.");
    }
    put("credentials", json!({ "email": email.trim(), "password": password }).to_string()).await?;
    Ok(credential_status().await)
}
pub async fn credentials() -> Res<Option<(String, String)>> {
    let Some(raw) = take("credentials").await? else { return Ok(None) };
    let v: Value = serde_json::from_str(&raw)?;
    Ok(Some((v["email"].text(), v["password"].text())))
}
pub async fn forget_credentials() -> Res<Value> {
    drop_secret("credentials").await?;
    Ok(credential_status().await)
}

// ───────────── Session Janitor ─────────────
pub async fn session() -> Option<Value> {
    serde_json::from_str(&take("session").await.ok()??).ok()
}
/// Sans trousseau, la session disparaît à la fermeture : jamais de cookie en clair sur le disque.
pub async fn save_session(cookies: &Value) {
    // Sur téléphone, Android garde lui-même les cookies dans l'espace privé de l'app.
    if cfg!(desktop) && keyring_ready().await {
        let _ = put("session", cookies.to_string()).await;
    }
}
pub async fn forget_session() {
    let _ = drop_secret("session").await;
}

/// La session d'un site où je travaille dans l'app (PixAI). Mêmes règles : dans le trousseau, ou oubliée à la fermeture.
pub async fn page_session(name: &str) -> Option<Value> {
    serde_json::from_str(&get(name).await.ok()??).ok()
}
pub async fn save_page_session(name: &str, whole: &str) {
    let _ = keep(name, whole.to_owned()).await;
}

// ───────────── Codes des bots partagés ─────────────
pub async fn set_team_code(bot_id: &str, code: &str) -> Res<()> {
    keep(&format!("team:{bot_id}"), code.to_owned()).await
}
pub async fn team_code(bot_id: &str) -> Res<Option<String>> {
    get(&format!("team:{bot_id}")).await
}
pub async fn drop_team_code(bot_id: &str) -> Res<()> {
    drop_secret(&format!("team:{bot_id}")).await
}

// ───────────── Clés ─────────────
fn status_of(name: &str) -> &'static str {
    if in_memory(name).is_some() {
        "session"
    } else if known().iter().any(|n| n == name) {
        "chiffré"
    } else {
        "absent"
    }
}
pub fn status() -> Value {
    json!(NAMES.iter().map(|n| (*n, status_of(n))).collect::<HashMap<_, _>>())
}
/// Des secrets que plus rien ne lit.
pub async fn forget(names: &[&str]) {
    for name in names {
        let _ = drop_secret(name).await;
    }
}
pub fn has(name: &str) -> bool {
    status_of(name) != "absent"
}
pub async fn set(name: &str, value: &str) -> Res<Value> {
    if !NAMES.contains(&name) {
        return fail("Unknown secret.");
    }
    let clean = value.trim();
    drop_secret(name).await?;
    if !clean.is_empty() {
        keep(name, clean.to_owned()).await?;
    }
    Ok(status())
}
pub async fn get(name: &str) -> Res<Option<String>> {
    match in_memory(name) {
        Some(value) => Ok(Some(value)),
        None => take(name).await,
    }
}
