//! La page Janitor posée dans la fenêtre de l'app : une fenêtre fille, à la place que l'écran lui donne.
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::webview::NewWindowResponse;
use tauri::{LogicalPosition, LogicalSize, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use webview2_com::{DocumentTitleChangedEventHandler, HistoryChangedEventHandler, NavigationCompletedEventHandler, NavigationStartingEventHandler};

use super::*;
use crate::core::{app, emit, main_window};
use crate::error::app as fault;
use crate::janitor::window::{self, system};
use crate::settings;
use crate::util::{Js, is_janitor};

const LABEL: &str = "play";
/// L'écran qui montre la page est encore ouvert. Il peut se fermer pendant qu'elle se prépare.
static WANTED: AtomicBool = AtomicBool::new(false);
static LOADING: AtomicBool = AtomicBool::new(false);

pub fn install() -> Res<()> {
    Ok(())
}
fn current() -> Option<WebviewWindow> {
    app().get_webview_window(LABEL)
}
/// WebView2 ne se lit que sur le fil de l'interface.
async fn read(win: &WebviewWindow) -> Value {
    let (send, receive) = tokio::sync::oneshot::channel();
    let asked = win.with_webview(move |view| if let Ok(web) = system::core_of(&view) {
        let _ = send.send(describe(&web));
    });
    if asked.is_err() { empty() } else { receive.await.unwrap_or_else(|_| empty()) }
}
fn describe(web: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2) -> Value {
    // SAFETY : appelé sur le fil de l'interface, avec un objet vivant.
    unsafe {
        json!({
            "url": system::text(|v| web.Source(v)), "title": system::text(|v| web.DocumentTitle(v)), "loading": LOADING.load(Ordering::Relaxed),
            "canGoBack": system::on(|v| web.CanGoBack(v)), "canGoForward": system::on(|v| web.CanGoForward(v))
        })
    }
}
/// Les deux pages partagent ma session : ce que l'une renouvelle, l'autre le reçoit.
async fn share(from: &WebviewWindow, to: &WebviewWindow) {
    let (new, old) = (window::cookies(from).await, window::cookies(to).await);
    let changed: Vec<String> = new.into_iter().filter(|c| !old.iter().any(|o| o.header == c.header)).map(|c| c.header).collect();
    if !changed.is_empty() {
        let _ = system::set_cookies(to, changed).await;
    }
}
async fn watch(win: &WebviewWindow) -> Res<()> {
    let (send, receive) = tokio::sync::oneshot::channel();
    win.with_webview(move |view| {
        let set = || -> windows::core::Result<()> {
            let web = system::core_of(&view)?;
            let mut token = 0;
            // SAFETY : sur le fil de l'interface.
            unsafe {
                system::deny_permissions(&web)?;
                web.add_NavigationStarting(&NavigationStartingEventHandler::create(Box::new(|web, _| {
                    LOADING.store(true, Ordering::Relaxed);
                    if let Some(web) = web {
                        emit("play", describe(&web));
                    }
                    Ok(())
                })), &mut token)?;
                web.add_NavigationCompleted(&NavigationCompletedEventHandler::create(Box::new(|web, _| {
                    LOADING.store(false, Ordering::Relaxed);
                    if let Some(web) = web {
                        emit("play", describe(&web));
                    }
                    tauri::async_runtime::spawn(async {
                        if let (Some(here), Some(owner)) = (current(), window::existing()) {
                            share(&here, &owner).await;
                        }
                    });
                    Ok(())
                })), &mut token)?;
                web.add_HistoryChanged(&HistoryChangedEventHandler::create(Box::new(|web, _| {
                    if let Some(web) = web {
                        emit("play", describe(&web));
                    }
                    Ok(())
                })), &mut token)?;
                web.add_DocumentTitleChanged(&DocumentTitleChangedEventHandler::create(Box::new(|web, _| {
                    if let Some(web) = web {
                        emit("play", describe(&web));
                    }
                    Ok(())
                })), &mut token)
            }
        };
        let _ = send.send(set().is_ok());
    })?;
    if receive.await.unwrap_or(false) { Ok(()) } else { Err(fault("The Janitor page didn’t open.")) }
}
async fn create() -> Res<WebviewWindow> {
    let parent = main_window().ok_or_else(|| fault("The app window isn’t ready."))?.hwnd()?;
    let win = WebviewWindowBuilder::new(app(), LABEL, WebviewUrl::External(Url::parse("about:blank").expect("constant")))
        .on_navigation(|url| matches!(url.scheme(), "https" | "about" | "blob" | "data"))
        .on_new_window(|url, _| {
            if is_janitor(&url) {
                if let Some(win) = current() {
                    let _ = win.navigate(url);
                }
                return NewWindowResponse::Deny;
            }
            // Connexion tierce (Google, Discord…) : petite fenêtre, même session, sans privilège.
            if url.scheme() == "https" { NewWindowResponse::Allow } else { NewWindowResponse::Deny }
        })
        .parent_raw(parent).decorations(false).resizable(false).shadow(false).incognito(true).visible(false)
        .background_color(tauri::window::Color(11, 12, 22, 255))
        .build()?;
    watch(&win).await?;
    Ok(win)
}
fn set_bounds(win: &WebviewWindow, bounds: &Value) -> Res<()> {
    let n = |key: &str| bounds[key].num().unwrap_or(0.0).round().clamp(0.0, 16_000.0);
    win.set_position(LogicalPosition::new(n("x"), n("y")))?;
    Ok(win.set_size(LogicalSize::new(n("width").max(1.0), n("height").max(1.0)))?)
}
pub async fn show(url: String, bounds: Value) -> Res<Value> {
    static ONE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    WANTED.store(true, Ordering::Relaxed);
    let _one = ONE.lock().await;
    // La fenêtre Janitor porte la session, même si elle reste masquée.
    let owner = window::window().await?;
    let win = match current() {
        Some(win) => win,
        None => create().await?,
    };
    share(&owner, &win).await;
    if !WANTED.load(Ordering::Relaxed) {
        return Ok(read(&win).await);
    }
    set_bounds(&win, &bounds)?;
    win.show()?;
    let _ = win.set_focus();
    let blank = !win.url().is_ok_and(|u| u.scheme() == "https");
    let target = if !url.is_empty() { url } else if blank { settings::page("home") } else { String::new() };
    if let Ok(target) = Url::parse(&target) {
        win.navigate(target)?;
    }
    Ok(read(&win).await)
}
pub async fn place(bounds: Value) -> Res<()> {
    current().map_or(Ok(()), |win| set_bounds(&win, &bounds))
}
pub async fn hide() -> Res<()> {
    WANTED.store(false, Ordering::Relaxed);
    if let Some(win) = current() {
        win.hide()?;
    }
    Ok(())
}
/// Déconnexion : la page et sa session disparaissent.
pub fn close() {
    if let Some(win) = current() {
        let _ = win.clear_all_browsing_data();
        let _ = win.destroy();
    }
}
pub async fn state() -> Res<Value> {
    Ok(match current() {
        Some(win) => read(&win).await,
        None => empty(),
    })
}
#[cfg(feature = "e2e")]
pub async fn placed() -> Res<Value> {
    let Some(win) = current() else { return Ok(Value::Null) };
    let (at, size) = (win.outer_position()?, win.inner_size()?);
    Ok(json!([at.x, at.y, size.width, size.height]))
}
pub async fn navigate(action: String) -> Res<Value> {
    let Some(win) = current() else { return Ok(empty()) };
    if let ("home", Ok(home)) = (action.as_str(), Url::parse(&settings::page("home"))) {
        win.navigate(home)?;
        return Ok(read(&win).await);
    }
    win.with_webview(move |view| if let Ok(web) = system::core_of(&view) {
        // SAFETY : sur le fil de l'interface.
        let _ = unsafe {
            match action.as_str() {
                "back" => web.GoBack(),
                "forward" => web.GoForward(),
                "reload" => web.Reload(),
                _ => Ok(()),
            }
        };
    })?;
    Ok(read(&win).await)
}
