//! Evanitor, partie Rust.
//! L'interface appelle une seule commande, `bridge`, avec un espace, une méthode et des arguments.
mod backup;
mod comfy;
#[cfg(target_os = "linux")]
mod comfy_pc;
mod core;
mod craft;
mod db;
#[cfg(desktop)]
mod discord;
mod error;
mod exports;
mod files;
mod import;
mod invite;
mod janitor;
mod lorebooks;
mod net;
#[cfg(target_os = "android")]
mod phone;
mod picture;
mod prefs;
#[cfg(desktop)]
mod retouch;
mod routes;
mod rules;
mod secrets;
mod settings;
mod store;
mod studio;
mod team;
#[cfg(feature = "e2e")]
mod testport;
mod update;
mod util;
#[cfg(windows)]
mod webview2;
mod writes;

use std::sync::atomic::{AtomicBool, Ordering};

use serde_json::{Value, json};
use tauri::webview::NewWindowResponse;
use tauri::{Url, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

use crate::core::{MAIN, app, data_dir, emit, set_app};
use error::{AppError, Res};
use janitor::{auth, embed, ops, setup, traffic};
#[cfg(desktop)]
use janitor::window;
use util::sleep;

/// L'interface a fait son premier appel : elle peut recevoir des messages.
static READY: AtomicBool = AtomicBool::new(false);

/// Une fonction qui plante rend une erreur à l'interface : elle n'arrête pas l'app.
async fn answer(ns: String, method: String, args: Vec<Value>) -> Value {
    READY.store(true, Ordering::Relaxed);
    let name = format!("{ns}.{method}");
    let result = tauri::async_runtime::spawn(async move { routes::route(&ns, &method, args).await }).await;
    match result.unwrap_or_else(|e| Err(AppError::new(format!("Unexpected error ({name}): {e}"), "INTERNAL"))) {
        Ok(value) => json!({ "ok": true, "value": value }),
        Err(error) => error.envelope(),
    }
}
#[tauri::command]
async fn bridge(webview: tauri::Webview, ns: String, method: String, args: Vec<Value>) -> Value {
    // Ceinture et bretelles : les permissions Tauri limitent déjà les commandes à cette fenêtre.
    if webview.label() != MAIN {
        return AppError::new("Call refused.", "IPC").envelope();
    }
    answer(ns, method, args).await
}

/// L'interface ne va nulle part ailleurs. Une page perso reste sur place : ses liens reviennent à l'app.
fn stays_inside(url: &Url) -> bool {
    let host = url.host_str().unwrap_or("");
    if url.scheme() == "jcs" || host == "jcs.localhost" {
        let whole = url.as_str();
        if let Some(link) = ["jcs://link/", "http://jcs.localhost/link/"].iter().find_map(|p| whole.strip_prefix(p)) {
            emit("frameLink", json!(util::decode(link)));
            return false;
        }
        return host == "page" || url.path().starts_with("/page/");
    }
    // Le lecteur de musique d'un bot, dans son cadre.
    if url.scheme() == "https" && host == "w.soundcloud.com" {
        return url.path().starts_with("/player");
    }
    matches!(url.scheme(), "tauri" | "about" | "blob") || host == "tauri.localhost" || (cfg!(dev) && host == "localhost")
}
fn open_main(app: &tauri::App) -> Res<()> {
    #[cfg(not(feature = "e2e"))]
    let page = tauri::WebviewUrl::App("index.html".into());
    #[cfg(feature = "e2e")]
    let page = testport::main_page();
    let main = WebviewWindowBuilder::new(app, MAIN, page).on_navigation(stays_inside).on_new_window(|url, _| {
        let _ = routes::open_external(url.as_str());
        NewWindowResponse::Deny
    });
    #[cfg(feature = "e2e")]
    let main = main.proxy_url(testport::proxy());
    #[cfg(desktop)]
    let main = main
        .title("Evanitor")
        .inner_size(1520.0, 840.0)
        .min_inner_size(360.0, 560.0)
        .background_color(tauri::window::Color(11, 12, 22, 255))
        // Le glisser-déposer de l'interface (images vers un dossier) reste celui de la page.
        .disable_drag_drop_handler();
    let _main = main.build()?;
    #[cfg(all(feature = "e2e", target_os = "linux"))]
    testport::trust(&_main);
    Ok(())
}

/// Un message avant que l'interface existe.
fn tell(title: &str, text: String) {
    let dialog = app().dialog().message(text).title(title);
    #[cfg(desktop)]
    dialog.blocking_show();
    // Sur téléphone, attendre ici bloquerait la fenêtre du message elle-même.
    #[cfg(mobile)]
    dialog.show(|_| {});
}
/// Ouvre la base, après avoir repris celle de l'ancienne version au premier démarrage.
fn open_data() -> Res<()> {
    std::fs::create_dir_all(data_dir())?;
    if let Err(error) = import::database() {
        tell("Evanitor", format!("Your data from the previous version couldn’t be copied. It is untouched, and the app starts empty.\n\n{error}"));
    }
    db::open()?;
    traffic::mask_old_records()
}
/// Une fois connecté : analyse du compte si besoin, puis synchronisation. Ensuite toutes les 6 heures.
fn connected() {
    static CHECKED: AtomicBool = AtomicBool::new(false);
    let wanted = || settings::get()["autoSync"] == true;
    if !wanted() || CHECKED.swap(true, Ordering::Relaxed) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        setup::auto_check().await;
        loop {
            sleep(6 * 3_600_000).await;
            if wanted() && auth::is_connected() {
                ops::auto_sync().await;
            }
        }
    });
}
fn start(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    set_app(app.handle().clone());
    if let Err(error) = open_data() {
        tell("Can’t open the database", format!("{error}\n\nFolder: {}", data_dir().display()));
        #[cfg(desktop)]
        std::process::exit(1);
        #[cfg(mobile)]
        return Ok(());
    }
    #[cfg(feature = "e2e")]
    let hidden = std::env::var_os("JCS_E2E_NO_WINDOW").is_some();
    #[cfg(not(feature = "e2e"))]
    let hidden = false;
    // Sous Wine, sans WebView2, les essais font tourner tout le reste.
    if !hidden {
        open_main(app)?;
        embed::install()?;
    }
    *auth::ON_CONNECTED.lock() = Some(connected);
    auth::watch();
    update::start();
    studio::queue::start();
    studio::online::start();
    studio::signin::start();
    team::start();
    invite::start();
    #[cfg(desktop)]
    discord::start();
    #[cfg(feature = "e2e")]
    testport::start();
    tauri::async_runtime::spawn_blocking(craft::sweep);
    tauri::async_runtime::spawn(async {
        while !READY.load(Ordering::Relaxed) {
            sleep(200).await;
        }
        sleep(1000).await;
        import::images().await;
    });
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(windows)]
    if !webview2::there() {
        return;
    }
    prefs::apply();
    let builder = tauri::Builder::default();
    // Une deuxième ouverture ramène la fenêtre déjà là, et lui passe le lien d'invitation cliqué.
    #[cfg(all(desktop, not(feature = "e2e")))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|_, _, _| {
        if let Some(main) = crate::core::main_window() {
            let _ = main.unminimize();
            let _ = main.set_focus();
        }
    }));
    #[cfg(desktop)]
    let builder = builder.on_window_event(|win, event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            if win.label() == MAIN {
                // La fenêtre Janitor masquée ne doit pas garder l'app ouverte.
                app().exit(0);
            } else if win.label() == window::system::LABEL {
                api.prevent_close();
                window::hide_by_me();
            }
        }
    });
    #[cfg(target_os = "linux")]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(target_os = "android")]
    let builder = builder.plugin(phone::plugin());
    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .register_asynchronous_uri_scheme_protocol("jcs", |_, request, responder| {
            let uri = request.uri().clone();
            // Jamais sur le fil de l'interface : encoder une image prend du temps.
            tauri::async_runtime::spawn_blocking(move || responder.respond(files::serve(uri.host().unwrap_or(""), uri.path(), uri.query().unwrap_or(""))));
        })
        .invoke_handler(tauri::generate_handler![bridge])
        .setup(start)
        .build(tauri::generate_context!())
        .expect("the app could not start")
        .run(|_, event| {
            if let tauri::RunEvent::Exit = event {
                #[cfg(target_os = "linux")]
                comfy_pc::stop();
                team::leave();
                db::close();
            }
        });
}
