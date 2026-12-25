//! La vraie page Janitor, dans sa propre fenêtre, avec ma session. L'app n'y résout aucune vérification humaine.
use std::sync::LazyLock;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde_json::{Value, json};
use tauri::Url;
use tokio::sync::{Notify, watch};

use super::{auth, client};
use crate::error::{AppError, Res, app as fault, fail};
use crate::secrets;
use crate::settings;
use crate::util::{Js, encode, is_janitor, is_janitor_url, sleep};

#[cfg(target_os = "linux")]
#[path = "window/linux.rs"]
pub mod system;
#[cfg(windows)]
#[path = "window/windows.rs"]
pub mod system;
#[cfg(desktop)]
#[path = "window/place.rs"]
mod place;
#[cfg(target_os = "android")]
#[path = "window/android.rs"]
pub mod system;
pub use system::{Page, cookies, existing, hide, hide_small, is_visible, load_with_script, reload, remove_cookies, show, show_small, url_of};
#[cfg(feature = "e2e")]
pub use system::set_cookies;

/// Fermée ou masquée par moi : une attente de Create / Update s'arrête.
pub static HIDDEN: LazyLock<Notify> = LazyLock::new(Notify::new);

/// Pages ouvertes, prêtes à répondre et finies ; failed : la dernière n'a pas pu s'afficher.
#[derive(Clone, Copy, Default)]
struct Loads {
    started: u64,
    /// La page répond déjà, même si ses images et ses pubs chargent encore.
    usable: u64,
    finished: u64,
    failed: bool,
}
static LOADS: LazyLock<watch::Sender<Loads>> = LazyLock::new(|| watch::channel(Loads::default()).0);
fn load_started() {
    LOADS.send_modify(|l| {
        l.started += 1;
        l.failed = false;
    });
}
/// Janitor a refusé la page elle-même, trop lourde (431) : elle n'a pas pu renouveler mon jeton.
static TOO_HEAVY: AtomicBool = AtomicBool::new(false);
/// La réponse de la page elle-même : une vérification ou une limite arrête tout, une page normale rouvre la file.
fn committed(url: &str, status: u32) {
    if !is_janitor_url(url) {
        return;
    }
    TOO_HEAVY.store(status == 431, Ordering::Relaxed);
    if matches!(status, 403 | 429 | 503) {
        client::block(format!("Janitor answered {status} and asks for a check."));
    } else if status < 400 {
        client::unblock();
        tauri::async_runtime::spawn(auth::refresh());
    }
}
fn load_usable() {
    LOADS.send_modify(|l| l.usable = l.started);
}
fn load_finished() {
    LOADS.send_modify(|l| {
        l.finished = l.started;
        l.usable = l.started;
    });
}
fn load_failed() {
    LOADS.send_modify(|l| l.failed = true);
}
pub fn load_number() -> u64 {
    LOADS.borrow().started
}
/// La page a fini de charger, sans erreur.
pub fn is_loaded() -> bool {
    let l = *LOADS.borrow();
    !l.failed && l.finished == l.started
}

pub async fn window() -> Res<Page> {
    static CREATING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _one = CREATING.lock().await;
    if let Some(win) = existing() {
        return Ok(win);
    }
    let win = system::create().await?;
    if let Some(saved) = auth::stored_cookies().await {
        system::set_cookies(&win, saved.items().iter().map(Js::text).collect()).await?;
    }
    Ok(win)
}
/// Déconnexion : la page, ses cookies et son stockage disparaissent.
pub async fn destroy() -> Res<()> {
    match existing() {
        Some(win) => system::destroy(&win).await,
        None => Ok(()),
    }
}

fn no_page() -> AppError {
    AppError::new("The Janitor page didn’t answer.", "NETWORK")
}
/// Corps de fonction asynchrone : `a` porte l'argument, la valeur rendue revient en JSON.
pub async fn run(win: &Page, body: &str, arg: &Value) -> Res<Value> {
    let text = system::run_js(win, format!("const a = {arg}; const out = await (async () => {{ {body} }})(); return JSON.stringify(out ?? null)")).await?;
    serde_json::from_str(&text).map_err(|_| no_page())
}

/// Pré-remplit email et mot de passe sur la page de connexion. Ne clique sur rien.
async fn prefill_login() {
    static BUSY: AtomicBool = AtomicBool::new(false);
    let on_login = |win: &Page| Url::parse(&url_of(win)).is_ok_and(|u| is_janitor(&u) && crate::util::is_match(crate::re!("(?i)login|sign-?in"), u.path()));
    let Some(win) = existing().filter(on_login) else { return };
    if BUSY.swap(true, Ordering::Relaxed) {
        return;
    }
    if let Ok(Some((email, password))) = secrets::credentials().await {
        for _ in 0..20 {
            if !on_login(&win) {
                break;
            }
            let done = run(&win, r#"
                if (!/(^|\.)janitorai\.com$/.test(location.hostname)) return true
                const password = document.querySelector('input[type="password"]')
                const email = document.querySelector('input[type="email"], input[autocomplete="email"], input[autocomplete="username"], input[name="email"]')
                if (!password || !email) return false
                const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
                for (const [input, value] of [[email, a.email], [password, a.password]]) {
                    if (input.value) continue
                    set.call(input, value)
                    input.dispatchEvent(new Event('input', { bubbles: true }))
                    input.dispatchEvent(new Event('change', { bubbles: true }))
                }
                return true"#, &json!({ "email": email, "password": password })).await;
            if done.is_ok_and(|d| d == true) {
                break;
            }
            sleep(500).await;
        }
    }
    BUSY.store(false, Ordering::Relaxed);
}

pub async fn load(url: &str) -> Res<()> {
    let target = Url::parse(url).map_err(|_| fault("This address isn’t valid."))?;
    let win = window().await?;
    let mut loads = LOADS.subscribe();
    let before = loads.borrow().started;
    system::navigate(&win, target)?;
    let done = loads.wait_for(|l| l.started > before && l.finished == l.started);
    let failed = match tokio::time::timeout(Duration::from_secs(60), done).await {
        Ok(Ok(state)) => state.failed,
        _ => true,
    };
    if failed { Err(unreachable()) } else { Ok(()) }
}
fn unreachable() -> AppError {
    AppError::new("Can’t reach janitorai.com. Check your internet connection.", "NETWORK")
}
/// Attend que la page réponde, pas qu'elle ait fini : sur un téléphone, ses images et ses pubs prennent parfois une minute.
async fn answering(after: Option<u64>) -> Res<()> {
    let mut loads = LOADS.subscribe();
    let ready = loads.wait_for(|l| after.is_none_or(|n| l.started > n) && (l.failed || l.usable == l.started));
    let ok = matches!(tokio::time::timeout(Duration::from_secs(45), ready).await, Ok(Ok(state)) if !state.failed);
    if !ok {
        // La prochaine requête rouvrira la page au lieu d'interroger une page morte.
        load_failed();
        return Err(unreachable());
    }
    Ok(())
}

pub async fn open_page(page: &str, param: &str) -> Res<()> {
    let template = settings::page(page);
    if template.is_empty() {
        return fail("Unknown page address. Run the account analysis, or set it in Settings > Janitor account.");
    }
    let url = template.replace("{param}", &encode(param));
    if !is_janitor_url(&url) {
        return fail("This address isn’t on janitorai.com. Fix it in Settings.");
    }
    show().await?;
    load(&url).await
}

/// Rouvre la page que Janitor avait refusée, une fois ses cookies allégés.
pub async fn reopen_if_refused(win: &Page) -> Res<()> {
    if TOO_HEAVY.swap(false, Ordering::Relaxed) {
        reload(win);
        sleep(250).await;
        ensure_page().await?;
    }
    Ok(())
}

/// Je ferme la page Janitor : elle se range et reste prête.
#[cfg(desktop)]
pub fn hide_by_me() {
    if let Some(win) = existing() {
        system::hide(&win);
    }
    HIDDEN.notify_waiters();
}
/// Ouvre l'accueil et attend que la page réponde.
pub async fn go_home(win: &Page) -> Res<()> {
    let last = LOADS.borrow().started;
    system::navigate(win, Url::parse(&settings::page("home")).map_err(|_| fault("This address isn’t valid."))?)?;
    answering(Some(last)).await
}
/// S'assure qu'une page janitorai.com est chargée, pour que les requêtes partent de la bonne origine.
pub async fn ensure_page() -> Res<Page> {
    let win = window().await?;
    let elsewhere = !is_janitor_url(&url_of(&win));
    if elsewhere && is_visible() && url_of(&win).starts_with("https:") {
        return fail("Finish what you’re doing in the Janitor window first.");
    }
    let last = *LOADS.borrow();
    if elsewhere || last.failed {
        go_home(&win).await?;
    } else {
        answering(None).await?;
    }
    Ok(win)
}
