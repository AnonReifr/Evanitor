//! La page Janitor sous Linux : une fenêtre à part, avec WebKitGTK.
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tauri::webview::NewWindowResponse;
use tauri::{Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use webkit2gtk::{CookieManagerExt, LoadEvent, PermissionRequestExt, ScriptDialogType, URIResponseExt, UserContentInjectedFrames, UserContentManagerExt, UserScript, UserScriptInjectionTime, WebResourceExt, WebViewExt, WebsiteDataManagerExt};

use super::{committed, load, load_failed, load_finished, load_started, load_usable, no_page, prefill_login};
pub use super::place::{hide_small, show, show_small};
use crate::core::{app, main_window, notify};
use crate::error::Res;
use crate::janitor::cookies::{Cookie, is_over, worth_keeping};
use crate::janitor::{auth, traffic};
use crate::util::is_janitor;

pub type Page = WebviewWindow;
pub const LABEL: &str = "janitor";
/// Monde JavaScript de l'app, à part de celui de la page : ses scripts ne voient ni notre code ni ses variables.
const WORLD: &str = "jcs";

pub fn existing() -> Option<Page> {
    app().get_webview_window(LABEL)
}
pub fn is_visible() -> bool {
    existing().is_some_and(|w| w.is_visible().unwrap_or(false))
}
pub fn url_of(win: &Page) -> String {
    win.url().map(|u| u.to_string()).unwrap_or_default()
}
pub fn navigate(win: &Page, url: Url) -> Res<()> {
    Ok(win.navigate(url)?)
}
pub fn reload(win: &Page) {
    let _ = win.reload();
}
pub fn hide(win: &Page) {
    let _ = win.hide();
}
/// La page vide, sans session.
pub async fn create() -> Res<Page> {
    let builder = WebviewWindowBuilder::new(app(), LABEL, WebviewUrl::External(Url::parse("about:blank").expect("constant")))
        .on_navigation(|url| matches!(url.scheme(), "https" | "about" | "blob" | "data"))
        .on_new_window(|url, _| {
            if is_janitor(&url) {
                if let Some(win) = existing() {
                    let _ = win.navigate(url);
                }
                NewWindowResponse::Deny
            } else if url.scheme() == "https" {
                // Connexions tierces (Google, Discord…) : même session, sans aucun droit sur l'app.
                NewWindowResponse::Allow
            } else {
                NewWindowResponse::Deny
            }
        })
        // Rien n'est écrit en clair : la session est rangée dans le trousseau par l'app (secrets.rs).
        .incognito(true)
        .title("Janitor AI").inner_size(super::place::FULL.0, super::place::FULL.1).visible(false);
    #[cfg(feature = "e2e")]
    let builder = builder.proxy_url(crate::testport::proxy());
    let win = builder.build()?;
    super::place::reset();
    prepare(&win).await?;
    Ok(win)
}
/// Session éphémère : fermer la page efface cookies et stockage du site.
pub async fn destroy(win: &Page) -> Res<()> {
    let _ = win.clear_all_browsing_data();
    win.destroy()?;
    for _ in 0..40 {
        if existing().is_none() {
            break;
        }
        crate::util::sleep(50).await;
    }
    Ok(())
}

/// Un départ de page que je n'ai pas demandé à confirmer : le site garde déjà le brouillon de son formulaire.
static LEAVING: AtomicBool = AtomicBool::new(false);

async fn prepare(win: &Page) -> Res<()> {
    let (send, receive) = tokio::sync::oneshot::channel();
    win.with_webview(move |view| {
        let view = view.inner();
        #[cfg(feature = "e2e")]
        if let Some(data) = view.website_data_manager() {
            data.set_tls_errors_policy(webkit2gtk::TLSErrorsPolicy::Ignore);
        }
        // WebKit oublie un monde isolé dès que plus rien ne s'en sert : ce script vide le garde en vie.
        if let Some(manager) = view.user_content_manager() {
            manager.add_script(&UserScript::for_world("void 0", UserContentInjectedFrames::TopFrame, UserScriptInjectionTime::Start, WORLD, &["https://janitorai.com/*"], &[]));
        }
        view.connect_resource_load_started(|_, resource, request| traffic::observe(resource, request));
        view.connect_load_changed(|view, event| match event {
            LoadEvent::Started => load_started(),
            LoadEvent::Committed => {
                let status = view.main_resource().and_then(|r| r.response()).map_or(0, |r| r.status_code());
                load_usable();
                committed(&view.uri().unwrap_or_default(), status);
            }
            LoadEvent::Finished => {
                load_finished();
                tauri::async_runtime::spawn(prefill_login());
            }
            _ => {}
        });
        view.connect_load_failed(|_, _, _, error| {
            // Annulée ou remplacée : la page a elle-même redirigé, ce n'est pas un échec.
            let redirected = error.matches(webkit2gtk::NetworkError::Cancelled) || error.matches(webkit2gtk::PolicyError::FrameLoadInterruptedByPolicyChange);
            if !redirected {
                load_failed();
            }
            // Cachée, la page d'erreur de WebKit passerait pour Janitor : elle ne s'affiche que si je regarde.
            !redirected && !is_visible()
        });
        view.connect_uri_notify(|_| {
            tauri::async_runtime::spawn(prefill_login());
        });
        view.connect_web_process_terminated(|_, _| {
            load_failed();
            notify("error", "The Janitor page stopped. Open it again from the account menu.");
        });
        // Le site n'a besoin d'aucune permission matérielle.
        view.connect_permission_request(|_, request| {
            request.deny();
            true
        });
        view.connect_script_dialog(|_, dialog| {
            let leaving = dialog.dialog_type() == ScriptDialogType::BeforeUnloadConfirm && LEAVING.load(Ordering::Relaxed);
            if leaving {
                dialog.confirm_set_confirmed(true);
            }
            leaving
        });
        if let Some(cookies) = view.website_data_manager().and_then(|m| m.cookie_manager()) {
            cookies.connect_changed(|_| auth::cookies_changed());
        }
        let _ = send.send(());
    })?;
    receive.await.map_err(|_| no_page())
}

pub fn describe(c: &mut soup::Cookie) -> Cookie {
    let text = |v: Option<webkit2gtk::glib::GString>| v.map(|t| t.to_string()).unwrap_or_default();
    Cookie { name: text(c.name()), value: text(c.value()), domain: text(c.domain()), path: text(c.path()), expires: c.expires().map(|d| d.to_unix()), header: text(c.to_set_cookie_header()) }
}
/// Relit un cookie tel qu'il a été rangé. libsoup ajoute un point devant tout domaine : sans le retirer, un cookie propre à
/// janitorai.com reviendrait pour « .janitorai.com », à côté de celui que le site repose, et tout partirait en double.
pub fn recall(header: &str) -> Option<soup::Cookie> {
    let mut cookie = soup::Cookie::parse(header, None)?;
    let domain = header.split(';').filter_map(|part| part.split_once('=')).find(|(key, _)| key.trim().eq_ignore_ascii_case("domain")).map(|(_, v)| v.trim());
    if let Some(domain) = domain.filter(|d| !d.starts_with('.')) {
        cookie.set_domain(domain);
    }
    Some(cookie)
}
pub async fn cookies(win: &Page) -> Vec<Cookie> {
    let (send, receive) = tokio::sync::oneshot::channel();
    let asked = win.with_webview(move |view| {
        if let Some(manager) = view.inner().website_data_manager().and_then(|m| m.cookie_manager()) {
            manager.cookies("https://janitorai.com/", None::<&webkit2gtk::gio::Cancellable>, move |found| {
                let _ = send.send(found.unwrap_or_default().iter_mut().map(describe).collect());
            });
        }
    });
    if asked.is_err() { Vec::new() } else { receive.await.unwrap_or_default() }
}
/// Les cookies rangés, dans l'état où ils serviront : ni expirés, ni en double, ni trop lourds.
pub fn recalled(headers: &[String]) -> Vec<Cookie> {
    worth_keeping(headers.iter().filter_map(|h| recall(h)).map(|mut c| describe(&mut c)).filter(|c| !is_over(c)).collect())
}
pub async fn set_cookies(win: &Page, headers: Vec<String>) -> Res<()> {
    let list = recalled(&headers);
    on_each(win, list, |manager, cookie, done| manager.add_cookie(cookie, None::<&webkit2gtk::gio::Cancellable>, move |_| drop(done))).await
}
pub async fn remove_cookies(win: &Page, list: Vec<Cookie>) {
    let _ = on_each(win, list, |manager, cookie, done| manager.delete_cookie(cookie, None::<&webkit2gtk::gio::Cancellable>, move |_| drop(done))).await;
}
type Done = std::rc::Rc<tokio::sync::oneshot::Sender<()>>;
async fn on_each(win: &Page, list: Vec<Cookie>, act: fn(&webkit2gtk::CookieManager, &mut soup::Cookie, Done)) -> Res<()> {
    let (send, receive) = tokio::sync::oneshot::channel::<()>();
    win.with_webview(move |view| {
        let Some(manager) = view.inner().website_data_manager().and_then(|m| m.cookie_manager()) else { return };
        let done = std::rc::Rc::new(send);
        for mut cookie in list.iter().filter_map(|c| recall(&c.header)) {
            act(&manager, &mut cookie, done.clone());
        }
        // Le dernier cookie traité libère l'envoyeur : c'est le signal de fin.
    })?;
    let _ = tokio::time::timeout(Duration::from_secs(5), receive).await;
    Ok(())
}

/// Exécute un corps de fonction asynchrone dans la page et attend le texte qu'il rend.
pub async fn run_js(win: &Page, body: String) -> Res<String> {
    use javascriptcore::ValueExt;
    let (send, receive) = tokio::sync::oneshot::channel();
    win.with_webview(move |view| {
        view.inner().call_async_javascript_function(&body, None, Some(WORLD), None, None::<&webkit2gtk::gio::Cancellable>, move |result| {
            let _ = send.send(result.map(|v| v.to_str().to_string()).map_err(|e| e.to_string()));
        });
    })?;
    match tokio::time::timeout(Duration::from_secs(60), receive).await {
        Ok(Ok(Ok(text))) => Ok(text),
        #[cfg(feature = "e2e")]
        Ok(Ok(Err(error))) => {
            eprintln!("page: {error}");
            Err(no_page())
        }
        _ => Err(no_page()),
    }
}
/// Ajoute un script lancé avant la page, le temps de l'ouvrir. Il ne s'exécute que sur janitorai.com.
pub async fn load_with_script(win: &Page, url: &str, source: String) -> Res<()> {
    let script = |win: &Page, add: bool, source: String| win.with_webview(move |view| {
        // UserScript n'est pas partageable entre fils : on retire tout, puis on remet le script vide.
        let Some(manager) = view.inner().user_content_manager() else { return };
        let keep = UserScript::for_world("void 0", UserContentInjectedFrames::TopFrame, UserScriptInjectionTime::Start, WORLD, &["https://janitorai.com/*"], &[]);
        manager.remove_all_scripts();
        manager.add_script(&keep);
        if add {
            manager.add_script(&UserScript::for_world(&source, UserContentInjectedFrames::TopFrame, UserScriptInjectionTime::Start, WORLD, &["https://janitorai.com/*"], &[]));
        }
    });
    script(win, true, source)?;
    LEAVING.store(true, Ordering::Relaxed);
    let loaded = load(url).await;
    LEAVING.store(false, Ordering::Relaxed);
    script(win, false, String::new())?;
    loaded
}

// ───────────── Taille et place ─────────────
/// Rattachée à l'app : même un gestionnaire en mosaïque la laisse flotter.
pub fn attach(win: &Page, on: bool) {
    let win = win.clone();
    let _ = app().run_on_main_thread(move || {
        use gtk::prelude::{GtkWindowExt, WidgetExt};
        let (Ok(window), Some(Ok(main))) = (win.gtk_window(), main_window().map(|m| m.gtk_window())) else { return };
        window.set_transient_for(if on { Some(&main) } else { None });
        if !window.is_visible() {
            window.set_type_hint(if on { gtk::gdk::WindowTypeHint::Dialog } else { gtk::gdk::WindowTypeHint::Normal });
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_session_saved_twice_comes_back_once() {
        let line = |name: &str, value: &str, domain: &str, day: u32| format!("{name}={}; expires=Fri, {day:02} Jan 2027 10:00:00 GMT; path=/; domain={domain}; secure", value.repeat(30));
        let saved = [line("sb-auth-auth-token.0", "a", ".janitorai.com", 1), line("sb-auth-auth-token.0", "b", "janitorai.com", 8), line("cf_clearance", "c", ".janitorai.com", 1), line("old", "d", "janitorai.com", 1).replace("2027", "2021")];
        let list = recalled(&saved);
        let seen: Vec<_> = list.iter().map(|c| (c.name.as_str(), &c.value[..1], c.domain.as_str())).collect();
        assert_eq!(seen, [("sb-auth-auth-token.0", "b", "janitorai.com"), ("cf_clearance", "c", ".janitorai.com")]);
        // Rangé puis relu : le domaine ne bouge plus.
        let again: Vec<String> = list.iter().map(|c| c.header.clone()).collect();
        assert_eq!(recalled(&again).iter().map(|c| c.domain.clone()).collect::<Vec<_>>(), ["janitorai.com", ".janitorai.com"]);
    }
}
