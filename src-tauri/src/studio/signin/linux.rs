//! La page d'un site sous Linux : une vue de plus dans la fenêtre, avec sa session à elle, séparée de Janitor. Elle disparaît avec la vue ; celle de PixAI revient du trousseau.
use std::cell::{Cell, RefCell};
use std::time::Duration;

use gtk::prelude::*;
use serde_json::Value;
use webkit2gtk::{CookieManagerExt, DownloadExt, URIRequestExt, UserContentInjectedFrames, UserContentManager, UserContentManagerExt, UserScript, UserScriptInjectionTime, WebContext, WebContextExt, WebView, WebViewExt, WebsiteDataManagerExt};

use crate::core::main_window;
use crate::error::{Res, app as fault};
use crate::files::cache_dir;
use crate::janitor::embed::view::{self as layer, detach, on_main};
use crate::janitor::window::system::{describe, recall};
use crate::util::{Js, new_id};

const WORLD: &str = "jcs";
thread_local! {
    static VIEW: RefCell<Option<WebView>> = const { RefCell::new(None) };
    static PLACE: Cell<(i32, i32, i32, i32)> = const { Cell::new((0, 0, 1, 1)) };
}
fn current() -> Option<WebView> {
    VIEW.with(|v| v.borrow().clone())
}
/// La place de cette page, si c'est bien elle que la fenêtre range.
pub fn place_of(widget: &gtk::Widget) -> Option<(i32, i32, i32, i32)> {
    current().filter(|v| v.upcast_ref::<gtk::Widget>() == widget).map(|_| PLACE.get())
}

/// Ce que je télécharge là-bas arrive dans Studio, pas dans un dossier.
fn catch_downloads(context: &WebContext) {
    context.connect_download_started(|_, download| {
        let folder = cache_dir().join(format!("page-{}", new_id()));
        let path = folder.join("file");
        let to = path.clone();
        download.connect_decide_destination(move |d, _| {
            if std::fs::create_dir_all(&folder).is_err() {
                return false;
            }
            if let Ok(uri) = gtk::glib::filename_to_uri(&to, None) {
                d.set_destination(&uri);
            }
            true
        });
        let failed = std::rc::Rc::new(Cell::new(false));
        let lost = failed.clone();
        download.connect_failed(move |_, _| lost.set(true));
        download.connect_finished(move |_| {
            if failed.get() {
                crate::core::notify("error", "This download didn’t finish. Try again on PixAI.");
            } else {
                tauri::async_runtime::spawn(super::downloaded(path.clone()));
            }
        });
    });
}
/// kept : la session à remettre, pour un site où je reste connecté et d'où je télécharge ; None : tout s'oublie à la fermeture.
fn create(kept: Option<&Value>) -> WebView {
    let context = WebContext::new_ephemeral();
    let content = UserContentManager::new();
    if let Some(kept) = kept {
        catch_downloads(&context);
        // Le stockage du site revient avant ses scripts, une seule fois : ensuite, c'est lui qui écrit.
        let source = if kept["store"].is_object() { format!("if (!localStorage.length) for (const [k, v] of Object.entries({})) try {{ localStorage.setItem(k, v) }} catch {{}}", kept["store"]) } else { "void 0".into() };
        content.add_script(&UserScript::for_world(&source, UserContentInjectedFrames::TopFrame, UserScriptInjectionTime::Start, WORLD, &["https://pixai.art/*"], &[]));
    }
    let view = WebView::builder().web_context(&context).user_content_manager(&content).build();
    view.set_background_color(&gtk::gdk::RGBA::new(0.043, 0.047, 0.086, 1.0));
    view.set_is_muted(true);
    #[cfg(feature = "e2e")]
    // JCS_REAL_SITE : la vraie page, en visiteur sans compte.
    if let Some(data) = view.website_data_manager().filter(|_| std::env::var_os("JCS_REAL_SITE").is_none()) {
        data.set_tls_errors_policy(webkit2gtk::TLSErrorsPolicy::Ignore);
        let mut proxy = webkit2gtk::NetworkProxySettings::new(Some(crate::testport::proxy().as_str()), &[]);
        data.set_network_proxy_settings(webkit2gtk::NetworkProxyMode::Custom, Some(&mut proxy));
    }
    layer::guard(&view);
    view.connect_web_process_terminated(|_, _| {
        remove();
        super::died();
    });
    view.connect_create(|view, action| {
        let uri = action.clone().request().and_then(|r| r.uri())?;
        if !uri.starts_with("https://") && uri != "about:blank" && !uri.is_empty() {
            return None;
        }
        // Connexion par Google, Discord… : petite fenêtre, même session, sans aucun droit sur l'app.
        let popup = WebView::builder().related_view(view).build();
        layer::guard(&popup);
        let shell = gtk::Window::new(gtk::WindowType::Toplevel);
        shell.set_title("Sign in");
        shell.set_default_size(520, 720);
        shell.set_transient_for(main_window().and_then(|m| m.gtk_window().ok()).as_ref());
        shell.add(&popup);
        let shown = shell.clone();
        popup.connect_ready_to_show(move |_| shown.show_all());
        popup.connect_close(move |_| shell.close());
        Some(popup.upcast())
    });
    view
}
fn remove() {
    if let Some(view) = VIEW.with(|v| v.borrow_mut().take()) {
        detach(&view);
        view.try_close();
    }
}
fn set_bounds(view: &WebView, bounds: &Value) {
    PLACE.set(layer::place_from(bounds));
    view.queue_resize();
}
/// Ouvre cette adresse avec la session gardée, ou montre la page qui est déjà là.
pub async fn show(url: &'static str, bounds: Value, kept: Option<Value>) -> Res<()> {
    let (send, receive) = tokio::sync::oneshot::channel::<()>();
    let fresh = on_main(move || {
        let fresh = current().is_none();
        let view = current().unwrap_or_else(|| {
            let view = create(kept.as_ref());
            // Le dernier cookie remis libère l'envoyeur : la page ne part qu'ensuite.
            let done = std::rc::Rc::new(send);
            if let Some(manager) = view.website_data_manager().and_then(|m| m.cookie_manager()) {
                for mut cookie in kept.iter().flat_map(|s| s["cookies"].items()).filter_map(|c| recall(c.str())) {
                    let done = done.clone();
                    manager.add_cookie(&mut cookie, None::<&webkit2gtk::gio::Cancellable>, move |_| drop(done));
                }
            }
            VIEW.with(|v| *v.borrow_mut() = Some(view.clone()));
            view
        });
        set_bounds(&view, &bounds);
        if view.parent().is_none() {
            layer::add(&view);
        }
        view.show();
        view.grab_focus();
        fresh
    }).await?;
    if fresh {
        let _ = tokio::time::timeout(Duration::from_secs(5), receive).await;
        go(url).await?;
    }
    Ok(())
}
pub async fn is_open() -> bool {
    on_main(|| current().is_some()).await.unwrap_or(false)
}
/// Les cookies du site, prêts à être rangés.
pub async fn cookies(url: &'static str) -> Vec<String> {
    let (send, receive) = tokio::sync::oneshot::channel();
    let _ = on_main(move || {
        if let Some(manager) = current().and_then(|v| v.website_data_manager()).and_then(|m| m.cookie_manager()) {
            manager.cookies(url, None::<&webkit2gtk::gio::Cancellable>, move |found| {
                let _ = send.send(found.unwrap_or_default().iter_mut().map(|c| describe(c).header).collect());
            });
        }
    }).await;
    receive.await.unwrap_or_default()
}
pub async fn place(bounds: Value) -> Res<()> {
    on_main(move || if let Some(view) = current().filter(|v| v.parent().is_some()) { set_bounds(&view, &bounds) }).await
}
pub async fn hide() -> Res<()> {
    on_main(|| if let Some(view) = current() { detach(&view) }).await
}
pub async fn close() -> Res<()> {
    on_main(remove).await
}
pub async fn go(url: &'static str) -> Res<()> {
    on_main(move || if let Some(view) = current() { view.load_uri(url) }).await
}
pub async fn url() -> Option<String> {
    on_main(|| current().and_then(|v| v.uri()).map(|u| u.to_string())).await.ok().flatten()
}
/// Une question posée pendant que la page change se perd : passé ce délai, la suivante la remplace.
pub async fn run(body: String, seconds: u64) -> Res<String> {
    use javascriptcore::ValueExt;
    let (send, receive) = tokio::sync::oneshot::channel();
    on_main(move || if let Some(view) = current() {
        view.call_async_javascript_function(&body, None, Some(WORLD), None, None::<&webkit2gtk::gio::Cancellable>, move |result| {
            let _ = send.send(result.map(|v| v.to_str().to_string()).ok());
        });
    }).await?;
    tokio::time::timeout(Duration::from_secs(seconds), receive).await.ok().and_then(Result::ok).flatten().ok_or_else(|| fault("The page didn’t answer."))
}
/// Place réelle de la page, pour les essais.
#[cfg(feature = "e2e")]
pub async fn placed() -> Value {
    on_main(|| current().filter(|v| v.parent().is_some()).map_or(Value::Null, |v| {
        let (a, (x, y, ..)) = (v.allocation(), PLACE.get());
        serde_json::json!([x, y, a.width(), a.height()])
    })).await.unwrap_or(Value::Null)
}
