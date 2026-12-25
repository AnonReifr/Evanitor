//! La vraie page Janitor, affichée dans la fenêtre de l'app (« Open on Janitor »). Même session que la fenêtre Janitor.
//! L'app ne lit ni ne modifie rien dans cette page ; si Janitor demande une vérification, c'est moi qui la fais.
use serde_json::{Value, json};

use crate::error::{Res, fail};
use crate::util::is_janitor_url;

#[cfg(desktop)]
pub fn empty() -> Value {
    json!({ "url": "", "title": "", "loading": false, "canGoBack": false, "canGoForward": false })
}
/// url vide = garder la page en cours, ou l'accueil de Janitor.
pub async fn show(url: &str, bounds: Value) -> Res<Value> {
    if !url.is_empty() && !is_janitor_url(url) {
        return fail("Only janitorai.com pages open here.");
    }
    view::show(url.to_owned(), bounds).await
}
#[cfg(feature = "e2e")]
pub use view::placed;
pub use view::{close, hide, install, navigate, place, state};

#[cfg(target_os = "linux")]
pub mod view {
    use std::cell::{Cell, RefCell};
    use std::sync::atomic::{AtomicBool, Ordering};

    use gtk::prelude::*;
    use webkit2gtk::{NavigationPolicyDecision, NavigationPolicyDecisionExt, PermissionRequestExt, PolicyDecisionExt, PolicyDecisionType, URIRequestExt, WebView, WebViewExt};

    use super::*;
    use crate::core::{app, emit, main_window};
    use crate::error::app as fault;
    use crate::janitor::window;
    use crate::settings;
    use crate::util::Js;

    thread_local! {
        static LAYER: RefCell<Option<gtk::Overlay>> = const { RefCell::new(None) };
        static PLACE: Cell<(i32, i32, i32, i32)> = const { Cell::new((0, 0, 1, 1)) };
        static VIEW: RefCell<Option<WebView>> = const { RefCell::new(None) };
    }
    /// L'écran qui montre la page est encore ouvert. Il peut se fermer pendant qu'elle se prépare.
    static WANTED: AtomicBool = AtomicBool::new(false);
    /// Glisse une couche entre la fenêtre et l'interface, avant son premier affichage.
    pub fn install() -> Res<()> {
        let vbox = main_window().ok_or_else(|| fault("The app window isn’t ready."))?.default_vbox()?;
        let Some(page) = vbox.children().into_iter().next() else { return Ok(()) };
        // Pincer le pavé tactile agrandit la page, et toute la fenêtre glisse ensuite, menu compris : le geste ne passe pas.
        page.connect_event(|_, event| if event.event_type() == gtk::gdk::EventType::TouchpadPinch { gtk::glib::Propagation::Stop } else { gtk::glib::Propagation::Proceed });
        let layer = gtk::Overlay::new();
        vbox.remove(&page);
        layer.add(&page);
        // Une page web demande toute la place : sa taille est imposée, pas négociée.
        layer.connect_get_child_position(|_, child| {
            let (x, y, width, height) = crate::studio::signin::view::place_of(child).unwrap_or_else(|| PLACE.get());
            Some(gtk::Rectangle::new(x, y, width, height))
        });
        vbox.pack_start(&layer, true, true, 0);
        layer.show_all();
        LAYER.with(|l| *l.borrow_mut() = Some(layer));
        Ok(())
    }
    /// Fait un travail sur le fil de l'interface et attend son résultat.
    pub async fn on_main<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Res<T> {
        let (send, receive) = tokio::sync::oneshot::channel();
        app().run_on_main_thread(move || {
            let _ = send.send(work());
        })?;
        receive.await.map_err(|_| fault("The app window isn’t ready."))
    }
    fn read(view: &WebView) -> Value {
        json!({
            "url": view.uri().map(|u| u.to_string()).unwrap_or_default(), "title": view.title().map(|t| t.to_string()).unwrap_or_default(), "loading": view.is_loading(),
            "canGoBack": view.can_go_back(), "canGoForward": view.can_go_forward()
        })
    }
    fn current() -> Option<WebView> {
        VIEW.with(|v| v.borrow().clone())
    }
    fn is_https(uri: Option<webkit2gtk::glib::GString>) -> bool {
        uri.is_some_and(|u| ["https:", "about:", "blob:", "data:"].iter().any(|s| u.starts_with(s)))
    }
    /// Pose une autre page dans la fenêtre : celle où je me connecte à un site (studio/signin.rs).
    pub fn add(page: &WebView) {
        LAYER.with(|l| if let Some(layer) = l.borrow().as_ref() { layer.add_overlay(page) });
    }
    pub fn guard(view: &WebView) {
        view.connect_decide_policy(|_, decision, kind| {
            let leaving = kind == PolicyDecisionType::NavigationAction
                && decision.downcast_ref::<NavigationPolicyDecision>().and_then(|d| d.navigation_action()).and_then(|a| a.request()).is_some_and(|r| !is_https(r.uri()));
            if leaving {
                decision.ignore();
            }
            leaving
        });
        view.connect_permission_request(|_, request| {
            request.deny();
            true
        });
    }
    fn create(related: &WebView) -> WebView {
        // with_related_view() ne garde pas de référence à elle : la vue mourrait dès qu'on la retire de l'écran.
        let view = WebView::builder().related_view(related).build();
        view.set_background_color(&gtk::gdk::RGBA::new(0.043, 0.047, 0.086, 1.0));
        guard(&view);
        view.connect_uri_notify(|v| emit("play", read(v)));
        view.connect_title_notify(|v| emit("play", read(v)));
        view.connect_is_loading_notify(|v| emit("play", read(v)));
        view.connect_create(|view, action| {
            let uri = action.clone().request().and_then(|r| r.uri())?;
            if is_janitor_url(&uri) {
                view.load_uri(&uri);
                return None;
            }
            if !uri.starts_with("https://") {
                return None;
            }
            // Connexion tierce (Google, Discord…) : petite fenêtre, même session, sans privilège.
            let popup = WebView::builder().related_view(view).build();
            guard(&popup);
            let shell = gtk::Window::new(gtk::WindowType::Toplevel);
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
    /// Une place demandée par l'interface, jamais hors de la fenêtre.
    pub fn place_from(bounds: &Value) -> (i32, i32, i32, i32) {
        let n = |key: &str| bounds[key].num().unwrap_or(0.0).round().clamp(0.0, 16_000.0) as i32;
        (n("x"), n("y"), n("width").max(1), n("height").max(1))
    }
    fn set_bounds(view: &WebView, bounds: &Value) {
        PLACE.set(place_from(bounds));
        view.queue_resize();
    }
    pub async fn show(url: String, bounds: Value) -> Res<Value> {
        WANTED.store(true, Ordering::Relaxed);
        // La fenêtre Janitor porte la session, même si elle reste masquée.
        let owner = window::window().await?;
        let home = settings::page("home");
        let (send, receive) = tokio::sync::oneshot::channel();
        owner.with_webview(move |janitor| {
            let view = current().unwrap_or_else(|| {
                let made = create(&janitor.inner());
                VIEW.with(|v| *v.borrow_mut() = Some(made.clone()));
                made
            });
            if !WANTED.load(Ordering::Relaxed) {
                let _ = send.send(read(&view));
                return;
            }
            set_bounds(&view, &bounds);
            if view.parent().is_none() {
                LAYER.with(|l| if let Some(layer) = l.borrow().as_ref() { layer.add_overlay(&view) });
            }
            view.show();
            view.grab_focus();
            let target = if !url.is_empty() { url } else if view.uri().is_some_and(|u| !u.is_empty()) { String::new() } else { home };
            if !target.is_empty() {
                view.load_uri(&target);
            }
            let _ = send.send(read(&view));
        })?;
        receive.await.map_err(|_| fault("The app window isn’t ready."))
    }
    pub async fn place(bounds: Value) -> Res<()> {
        on_main(move || if let Some(view) = current().filter(|v| v.parent().is_some()) { set_bounds(&view, &bounds) }).await
    }
    pub fn detach(view: &WebView) {
        if let Some(parent) = view.parent().and_then(|p| p.downcast::<gtk::Container>().ok()) {
            parent.remove(view);
        }
    }
    pub async fn hide() -> Res<()> {
        WANTED.store(false, Ordering::Relaxed);
        on_main(|| if let Some(view) = current() { detach(&view) }).await
    }
    /// Déconnexion : la page et sa session disparaissent.
    pub fn close() {
        let _ = app().run_on_main_thread(|| if let Some(view) = VIEW.with(|v| v.borrow_mut().take()) {
            view.try_close();
            detach(&view);
        });
    }
    pub async fn state() -> Res<Value> {
        on_main(|| current().map_or_else(empty, |v| read(&v))).await
    }
    /// Place réelle de la page, pour les essais.
    #[cfg(feature = "e2e")]
    pub async fn placed() -> Res<Value> {
        on_main(|| current().map_or(Value::Null, |v| {
            let (a, (x, y, ..)) = (v.allocation(), PLACE.get());
            json!([x, y, a.width(), a.height()])
        })).await
    }
    pub async fn navigate(action: String) -> Res<Value> {
        let home = settings::page("home");
        on_main(move || {
            let Some(view) = current() else { return empty() };
            match action.as_str() {
                "back" => view.go_back(),
                "forward" => view.go_forward(),
                "reload" => view.reload(),
                "home" => view.load_uri(&home),
                _ => {}
            }
            read(&view)
        }).await
    }
}
#[cfg(windows)]
#[path = "embed/windows.rs"]
pub mod view;
/// Sur téléphone, la page est une vue web posée sur l'interface, à la place que l'écran lui donne.
#[cfg(target_os = "android")]
pub mod view {
    use super::*;
    use crate::phone;
    use crate::settings;

    pub fn install() -> Res<()> {
        Ok(())
    }
    pub async fn show(url: String, bounds: Value) -> Res<Value> {
        phone::call("playShow", json!({ "url": url, "home": settings::page("home"), "bounds": bounds })).await
    }
    pub async fn place(bounds: Value) -> Res<()> {
        phone::call("playPlace", json!({ "bounds": bounds })).await.map(|_| ())
    }
    pub async fn hide() -> Res<()> {
        phone::call("playHide", json!({})).await.map(|_| ())
    }
    pub fn close() {
        tauri::async_runtime::spawn(phone::call("playClose", json!({})));
    }
    pub async fn state() -> Res<Value> {
        phone::call("playState", json!({})).await
    }
    pub async fn navigate(action: String) -> Res<Value> {
        phone::call("playNavigate", json!({ "action": action, "home": settings::page("home") })).await
    }
}
