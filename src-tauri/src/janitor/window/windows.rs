//! La page Janitor sous Windows : une fenêtre à part, avec WebView2 (le moteur d'Edge, fourni par le système).
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;

use parking_lot::Mutex;
use serde_json::{Value, json};
use tauri::webview::{NewWindowResponse, PlatformWebview};
use tauri::{Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tokio::sync::oneshot;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_COOKIE_SAME_SITE_KIND, COREWEBVIEW2_PERMISSION_STATE_DENY, COREWEBVIEW2_WEB_ERROR_STATUS, COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED, ICoreWebView2, ICoreWebView2_2, ICoreWebView2Cookie,
    ICoreWebView2CookieManager,
};
use webview2_com::{
    CallDevToolsProtocolMethodCompletedHandler, CoTaskMemPWSTR, ContentLoadingEventHandler, DevToolsProtocolEventReceivedEventHandler, GetCookiesCompletedHandler, NavigationCompletedEventHandler,
    NavigationStartingEventHandler, PermissionRequestedEventHandler, ProcessFailedEventHandler, SourceChangedEventHandler, WebResourceResponseReceivedEventHandler, take_pwstr,
};
use windows::core::{BOOL, Interface, PWSTR};

use super::{committed, load, load_failed, load_finished, load_started, load_usable, no_page, prefill_login};
pub use super::place::{hide_small, show, show_small};
use crate::core::{app, notify};
use crate::error::Res;
use crate::janitor::cookies::{Cookie, is_over, worth_keeping};
use crate::janitor::{auth, traffic};
use crate::util::{Js, is_janitor, now_ms};

pub type Page = WebviewWindow;
pub const LABEL: &str = "janitor";
/// Monde JavaScript de l'app, à part de celui de la page : ses scripts ne voient ni notre code ni ses variables.
const WORLD: &str = "jcs";
type Win<T> = windows::core::Result<T>;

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
/// La petite fenêtre du clic Create / Update reste au-dessus de l'app ; la grande, non.
pub fn attach(win: &Page, on: bool) {
    let _ = win.set_always_on_top(on);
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
        // Rien n'est écrit en clair : la session est rangée, chiffrée, par l'app (secrets.rs).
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

// ───────────── WebView2 ─────────────
pub fn text(read: impl FnOnce(*mut PWSTR) -> Win<()>) -> String {
    let mut out = PWSTR::null();
    if read(&mut out).is_ok() && !out.is_null() { take_pwstr(out) } else { String::new() }
}
pub fn on(read: impl FnOnce(*mut BOOL) -> Win<()>) -> bool {
    let mut out = BOOL::default();
    read(&mut out).is_ok() && out.as_bool()
}
pub fn core_of(view: &PlatformWebview) -> Win<ICoreWebView2> {
    // SAFETY : with_webview() nous appelle sur le fil de l'interface, le seul où cet objet s'utilise.
    unsafe { view.controller().CoreWebView2() }
}
/// Une commande du protocole DevTools : la seule façon qu'a WebView2 d'ouvrir un monde JavaScript à part.
fn devtools(web: &ICoreWebView2, method: &str, params: &Value, done: impl FnOnce(Option<Value>) + 'static) {
    let (name, params) = (CoTaskMemPWSTR::from(method), CoTaskMemPWSTR::from(params.to_string().as_str()));
    let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |status, answer| {
        done(status.ok().and_then(|()| serde_json::from_str(&answer).ok()));
        Ok(())
    }));
    // SAFETY : les textes vivent jusqu'à la fin de l'appel, WebView2 les copie.
    let _ = unsafe { web.CallDevToolsProtocolMethod(*name.as_ref().as_pcwstr(), *params.as_ref().as_pcwstr(), &handler) };
}

/// La navigation en cours, telle que WebView2 la numérote.
static CURRENT: AtomicU64 = AtomicU64::new(0);
fn number(read: impl FnOnce(*mut u64) -> Win<()>) -> u64 {
    let mut out = 0;
    let _ = read(&mut out);
    out
}
/// Où elle va, sans le « # ».
static TARGET: Mutex<String> = Mutex::new(String::new());
fn plain(url: &str) -> String {
    url.split('#').next().unwrap_or_default().to_owned()
}
fn is_current(id: u64) -> bool {
    CURRENT.load(Ordering::Relaxed) == id
}
/// Un départ de page que je n'ai pas demandé à confirmer : le site garde déjà le brouillon de son formulaire.
static LEAVING: AtomicBool = AtomicBool::new(false);

/// Refuse micro, caméra, position… : le site n'a besoin d'aucune permission matérielle.
pub unsafe fn deny_permissions(web: &ICoreWebView2) -> Win<()> {
    let mut token = 0;
    unsafe {
        web.add_PermissionRequested(&PermissionRequestedEventHandler::create(Box::new(|_, args| {
            if let Some(args) = args {
                args.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)?;
            }
            Ok(())
        })), &mut token)
    }
}
unsafe fn watch(web: &ICoreWebView2) -> Win<()> {
    let mut token = 0;
    unsafe {
        deny_permissions(web)?;
        web.add_NavigationStarting(&NavigationStartingEventHandler::create(Box::new(|_, args| {
            let Some(args) = args else { return Ok(()) };
            *TARGET.lock() = plain(&text(|v| args.Uri(v)));
            // Une redirection continue la même navigation.
            if !on(|v| args.IsRedirected(v)) {
                CURRENT.store(number(|v| args.NavigationId(v)), Ordering::Relaxed);
                load_started();
            }
            Ok(())
        })), &mut token)?;
        web.add_ContentLoading(&ContentLoadingEventHandler::create(Box::new(|_, args| {
            if args.is_some_and(|a| is_current(number(|v| a.NavigationId(v)))) {
                load_usable();
            }
            Ok(())
        })), &mut token)?;
        web.add_NavigationCompleted(&NavigationCompletedEventHandler::create(Box::new(|_, args| {
            // La fin d'une page déjà remplacée ne dit rien de la nouvelle.
            let Some(args) = args.filter(|a| is_current(number(|v| a.NavigationId(v)))) else { return Ok(()) };
            let mut why = COREWEBVIEW2_WEB_ERROR_STATUS::default();
            args.WebErrorStatus(&mut why)?;
            // Annulée : un téléchargement, une adresse refusée… ce n'est pas un échec. Une page 4xx s'est bien affichée.
            let shown = on(|v| args.IsSuccess(v)) || why.0 == 0 || why == COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED;
            if shown {
                load_finished();
            } else {
                load_failed();
            }
            auth::cookies_changed();
            tauri::async_runtime::spawn(prefill_login());
            Ok(())
        })), &mut token)?;
        web.add_SourceChanged(&SourceChangedEventHandler::create(Box::new(|_, _| {
            // Après une connexion, le site écrit ses cookies par script puis change d'adresse, sans recharger.
            auth::cookies_changed();
            tauri::async_runtime::spawn(prefill_login());
            Ok(())
        })), &mut token)?;
        web.add_ProcessFailed(&ProcessFailedEventHandler::create(Box::new(|_, _| {
            load_failed();
            notify("error", "The Janitor page stopped. Open it again from the account menu.");
            Ok(())
        })), &mut token)?;
        web.cast::<ICoreWebView2_2>()?.add_WebResourceResponseReceived(&WebResourceResponseReceivedEventHandler::create(Box::new(|_, args| {
            let Some(args) = args else { return Ok(()) };
            let (request, response) = (args.Request()?, args.Response()?);
            let address = text(|v| request.Uri(v));
            let Some(url) = Url::parse(&address).ok().filter(is_janitor) else { return Ok(()) };
            let mut status = 0;
            response.StatusCode(&mut status)?;
            let headers = request.Headers()?;
            let header = |name: &str| {
                let name = CoTaskMemPWSTR::from(name);
                Some(text(|v| headers.GetHeader(*name.as_ref().as_pcwstr(), v))).filter(|t| !t.is_empty())
            };
            let method = text(|v| request.Method(v));
            // La page elle-même : son en-tête le dit ; sinon, c'est l'adresse où la navigation va.
            let is_page = header("Sec-Fetch-Dest").map_or_else(|| method == "GET" && *TARGET.lock() == plain(&address), |kind| kind == "document");
            if is_page && !(300..400).contains(&status) {
                committed(&address, status as u32);
            }
            let set_cookie = CoTaskMemPWSTR::from("Set-Cookie");
            if on(|v| response.Headers()?.Contains(*set_cookie.as_ref().as_pcwstr(), v)) {
                auth::cookies_changed();
            }
            if let Some(save) = traffic::seen(&method, &url, header("Authorization").as_deref(), header("x-app-version").as_deref()) && (200..300).contains(&status) {
                traffic::accepted(save);
            }
            Ok(())
        })), &mut token)?;
        // « Quitter la page ? » : ouvert seulement le temps de load_with_script().
        let opening = CoTaskMemPWSTR::from("Page.javascriptDialogOpening");
        web.GetDevToolsProtocolEventReceiver(*opening.as_ref().as_pcwstr())?.add_DevToolsProtocolEventReceived(&DevToolsProtocolEventReceivedEventHandler::create(Box::new(|web, args| {
            let what: Value = args.map(|a| text(|v| a.ParameterObjectAsJson(v))).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
            if let Some(web) = web.filter(|_| what["type"] == "beforeunload" && LEAVING.load(Ordering::Relaxed)) {
                devtools(&web, "Page.handleJavaScriptDialog", &json!({ "accept": true }), |_| {});
            }
            Ok(())
        })), &mut token)?;
    }
    Ok(())
}
async fn prepare(win: &Page) -> Res<()> {
    let (send, receive) = oneshot::channel();
    win.with_webview(move |view| {
        // SAFETY : sur le fil de l'interface, avec un objet vivant.
        let _ = send.send(core_of(&view).and_then(|web| unsafe { watch(&web) }).is_ok());
    })?;
    if receive.await.unwrap_or(false) { Ok(()) } else { Err(no_page()) }
}

// ───────────── Cookies ─────────────
/// L'écriture d'un cookie telle que l'app la range : celle de Set-Cookie, avec la date en secondes.
fn header_of(c: &Cookie, secure: bool, http_only: bool, same_site: i32) -> String {
    let flags = [secure.then_some("; Secure"), http_only.then_some("; HttpOnly")].into_iter().flatten().collect::<String>();
    let until = c.expires.map(|at| format!("; Until={at}")).unwrap_or_default();
    format!("{}={}; Domain={}; Path={}{until}; Site={same_site}{flags}", c.name, c.value, c.domain, c.path)
}
struct Parts {
    cookie: Cookie,
    secure: bool,
    http_only: bool,
    same_site: i32,
}
fn recall(header: &str) -> Option<Parts> {
    let mut parts = header.split(';');
    let (name, value) = parts.next()?.split_once('=')?;
    let mut out = Parts { cookie: Cookie { name: name.trim().into(), value: value.trim().into(), domain: "janitorai.com".into(), path: "/".into(), expires: None, header: header.into() }, secure: false, http_only: false, same_site: 1 };
    for part in parts {
        let (key, value) = part.split_once('=').unwrap_or((part, ""));
        let value = value.trim();
        match key.trim().to_ascii_lowercase().as_str() {
            "domain" => out.cookie.domain = value.into(),
            "path" => out.cookie.path = value.into(),
            "until" => out.cookie.expires = value.parse().ok(),
            "max-age" => out.cookie.expires = value.parse::<i64>().ok().map(|s| now_ms() / 1000 + s),
            "site" => out.same_site = value.parse().unwrap_or(1),
            "secure" => out.secure = true,
            "httponly" => out.http_only = true,
            _ => {}
        }
    }
    // Un cookie rangé ne sert qu'à Janitor.
    let host = out.cookie.domain.trim_start_matches('.');
    (!out.cookie.name.is_empty() && (host == "janitorai.com" || host.ends_with(".janitorai.com"))).then_some(out)
}
pub fn recalled(headers: &[String]) -> Vec<Cookie> {
    worth_keeping(headers.iter().filter_map(|h| recall(h)).map(|p| p.cookie).filter(|c| !is_over(c)).collect())
}
unsafe fn describe(c: &ICoreWebView2Cookie) -> Cookie {
    unsafe {
        let mut expires = 0.0;
        let _ = c.Expires(&mut expires);
        let mut site = COREWEBVIEW2_COOKIE_SAME_SITE_KIND::default();
        let _ = c.SameSite(&mut site);
        let mut out = Cookie {
            name: text(|v| c.Name(v)), value: text(|v| c.Value(v)), domain: text(|v| c.Domain(v)), path: text(|v| c.Path(v)),
            expires: (!on(|v| c.IsSession(v))).then_some(expires as i64), header: String::new(),
        };
        out.header = header_of(&out, on(|v| c.IsSecure(v)), on(|v| c.IsHttpOnly(v)), site.0);
        out
    }
}
fn manager(view: &PlatformWebview) -> Win<ICoreWebView2CookieManager> {
    // SAFETY : sur le fil de l'interface.
    unsafe { core_of(view)?.cast::<ICoreWebView2_2>()?.CookieManager() }
}
pub async fn cookies(win: &Page) -> Vec<Cookie> {
    let (send, receive) = oneshot::channel();
    let asked = win.with_webview(move |view| {
        let handler = GetCookiesCompletedHandler::create(Box::new(move |status, list| {
            let mut out = Vec::new();
            if let (Ok(()), Some(list)) = (status, list) {
                // SAFETY : la liste vit pendant l'appel.
                unsafe {
                    let mut count = 0;
                    list.Count(&mut count)?;
                    for i in 0..count {
                        out.push(describe(&list.GetValueAtIndex(i)?));
                    }
                }
            }
            let _ = send.send(out);
            Ok(())
        }));
        let address = CoTaskMemPWSTR::from("https://janitorai.com/");
        // SAFETY : l'adresse vit jusqu'à la fin de l'appel.
        let _ = manager(&view).and_then(|m| unsafe { m.GetCookies(*address.as_ref().as_pcwstr(), &handler) });
    });
    if asked.is_err() { Vec::new() } else { tokio::time::timeout(Duration::from_secs(10), receive).await.ok().and_then(Result::ok).unwrap_or_default() }
}
async fn on_each(win: &Page, headers: Vec<String>, act: impl Fn(&ICoreWebView2CookieManager, &ICoreWebView2Cookie) -> Win<()> + Send + 'static) -> Res<()> {
    let (send, receive) = oneshot::channel();
    win.with_webview(move |view| {
        if let Ok(manager) = manager(&view) {
            for p in headers.iter().filter_map(|h| recall(h)) {
                let [name, value, domain, path] = [&p.cookie.name, &p.cookie.value, &p.cookie.domain, &p.cookie.path].map(|t| CoTaskMemPWSTR::from(t.as_str()));
                // SAFETY : les textes vivent jusqu'à la fin du tour ; WebView2 les copie.
                let _ = unsafe {
                    manager.CreateCookie(*name.as_ref().as_pcwstr(), *value.as_ref().as_pcwstr(), *domain.as_ref().as_pcwstr(), *path.as_ref().as_pcwstr()).and_then(|c| {
                        if let Some(at) = p.cookie.expires {
                            c.SetExpires(at as f64)?;
                        }
                        c.SetIsSecure(p.secure)?;
                        c.SetIsHttpOnly(p.http_only)?;
                        c.SetSameSite(COREWEBVIEW2_COOKIE_SAME_SITE_KIND(p.same_site))?;
                        act(&manager, &c)
                    })
                };
            }
        }
        let _ = send.send(());
    })?;
    receive.await.map_err(|_| no_page())
}
pub async fn set_cookies(win: &Page, headers: Vec<String>) -> Res<()> {
    let list: Vec<String> = recalled(&headers).into_iter().map(|c| c.header).collect();
    // SAFETY : sur le fil de l'interface.
    on_each(win, list, |manager, cookie| unsafe { manager.AddOrUpdateCookie(cookie) }).await?;
    // WebView2 ne prévient pas quand un cookie change.
    auth::cookies_changed();
    Ok(())
}
pub async fn remove_cookies(win: &Page, list: Vec<Cookie>) {
    // SAFETY : sur le fil de l'interface.
    let _ = on_each(win, list.into_iter().map(|c| c.header).collect(), |manager, cookie| unsafe { manager.DeleteCookie(cookie) }).await;
}

// ───────────── Scripts ─────────────
/// Exécute un corps de fonction asynchrone dans la page, dans le monde de l'app, et attend le texte qu'il rend.
pub async fn run_js(win: &Page, body: String) -> Res<String> {
    let (send, receive) = oneshot::channel::<String>();
    win.with_webview(move |view| {
        let Ok(web) = core_of(&view) else { return };
        let (second, third) = (web.clone(), web.clone());
        devtools(&web, "Page.getFrameTree", &json!({}), move |tree| {
            let Some(tree) = tree else { return };
            devtools(&second, "Page.createIsolatedWorld", &json!({ "frameId": tree["frameTree"]["frame"]["id"], "worldName": WORLD }), move |world| {
                let Some(world) = world else { return };
                let ask = json!({ "expression": format!("(async () => {{ {body} }})()"), "contextId": world["executionContextId"], "awaitPromise": true, "returnByValue": true });
                devtools(&third, "Runtime.evaluate", &ask, move |out| {
                    if let Some(out) = out.filter(|o| o["exceptionDetails"].is_null()) {
                        let _ = send.send(out["result"]["value"].text());
                    }
                });
            });
        });
    })?;
    // Une page qui part ou un script en erreur libère l'envoyeur : pas besoin d'attendre la minute.
    match tokio::time::timeout(Duration::from_secs(60), receive).await {
        Ok(Ok(text)) => Ok(text),
        _ => Err(no_page()),
    }
}
async fn command(win: &Page, method: &'static str, params: Value) -> Res<Value> {
    let (send, receive) = oneshot::channel();
    win.with_webview(move |view| if let Ok(web) = core_of(&view) {
        devtools(&web, method, &params, move |out| {
            let _ = send.send(out);
        });
    })?;
    receive.await.ok().flatten().ok_or_else(no_page)
}
/// Ajoute un script lancé avant la page, le temps de l'ouvrir. Il ne s'exécute que sur janitorai.com.
pub async fn load_with_script(win: &Page, url: &str, source: String) -> Res<()> {
    command(win, "Page.enable", json!({})).await?;
    let only_there = format!("if (location.origin === 'https://janitorai.com' && window === window.top) {{ {source}\n }}");
    let added = command(win, "Page.addScriptToEvaluateOnNewDocument", json!({ "source": only_there, "worldName": WORLD })).await?;
    LEAVING.store(true, Ordering::Relaxed);
    let loaded = load(url).await;
    LEAVING.store(false, Ordering::Relaxed);
    let _ = command(win, "Page.removeScriptToEvaluateOnNewDocument", json!({ "identifier": added["identifier"] })).await;
    let _ = command(win, "Page.disable", json!({})).await;
    loaded
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_cookie_comes_back_as_it_was() {
        let c = Cookie { name: "sb-auth-auth-token.0".into(), value: "base64-a=b".into(), domain: ".janitorai.com".into(), path: "/".into(), expires: Some(4_000_000_000), header: String::new() };
        let back = recall(&header_of(&c, true, true, 2)).unwrap();
        assert_eq!((back.cookie.name.as_str(), back.cookie.value.as_str(), back.cookie.domain.as_str(), back.cookie.expires), ("sb-auth-auth-token.0", "base64-a=b", ".janitorai.com", Some(4_000_000_000)));
        assert!(back.secure && back.http_only && back.same_site == 2);
        assert!(recall("a=b; Domain=evil.test").is_none());
    }
}
