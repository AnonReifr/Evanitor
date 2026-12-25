//! Essais automatisés (cargo feature « e2e ») : un port local pilote l'app et détourne tout le réseau vers un faux Janitor.
//! Ce module n'existe pas dans la version livrée.
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::LazyLock;
use std::time::Duration;

use parking_lot::{Condvar, Mutex};
use reqwest::{ClientBuilder, NoProxy, Proxy};
use serde_json::{Value, json};
use tauri::{Url, WebviewUrl};

use crate::janitor::window;
use crate::util::{Js, to_list};

fn port(name: &str) -> u16 {
    std::env::var(name).ok().and_then(|p| p.parse().ok()).unwrap_or_else(|| panic!("{name} is needed"))
}
static LISTENER: LazyLock<TcpListener> = LazyLock::new(|| TcpListener::bind(("127.0.0.1", port("JCS_E2E_PORT"))).expect("test port"));

/// Réseau de l'app : tout passe par le faux Janitor, sauf cette machine (ComfyUI et IA d'essai).
pub fn network(builder: ClientBuilder) -> ClientBuilder {
    builder.proxy(Proxy::all(proxy()).expect("proxy").no_proxy(NoProxy::from_string("127.0.0.1,localhost"))).tls_danger_accept_invalid_certs(true)
}
pub fn proxy() -> Url {
    Url::parse(&format!("http://127.0.0.1:{}", port("JCS_E2E_PORT"))).expect("proxy")
}
/// Le faux Janitor signe lui-même ses images.
#[cfg(target_os = "linux")]
pub fn trust(win: &tauri::WebviewWindow) {
    use webkit2gtk::{WebViewExt, WebsiteDataManagerExt};
    let _ = win.with_webview(|view| {
        if let Some(data) = view.inner().website_data_manager() {
            data.set_tls_errors_policy(webkit2gtk::TLSErrorsPolicy::Ignore);
        }
    });
}
/// L'interface est pilotée dans un navigateur d'essai ; JCS_E2E_UI=1 affiche aussi la vraie.
pub fn main_page() -> WebviewUrl {
    if std::env::var_os("JCS_E2E_UI").is_some() { WebviewUrl::App("index.html".into()) } else { WebviewUrl::External(Url::parse("about:blank").expect("constant")) }
}

static EVENTS: (Mutex<Vec<Value>>, Condvar) = (Mutex::new(Vec::new()), Condvar::new());
pub fn event(name: &str, payload: &Value) {
    EVENTS.0.lock().push(json!([name, payload]));
    EVENTS.1.notify_all();
}

static PICKED: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());
pub fn picked() -> Option<Vec<PathBuf>> {
    Some(PICKED.lock().clone())
}

/// Bots partagés : un relais sur cette machine, à la place des relais publics.
fn relay() {
    let Some(port) = std::env::var("JCS_RELAY_PORT").ok().and_then(|p| p.parse().ok()) else { return };
    tauri::async_runtime::spawn(async move {
        let mut config = iroh_relay::server::ServerConfig::default();
        config.relay = Some(iroh_relay::server::RelayConfig::new((std::net::Ipv4Addr::LOCALHOST, port)));
        let server = iroh_relay::server::Server::spawn(config).await.expect("test relay");
        // Vit aussi longtemps que l'app.
        std::mem::forget(server);
    });
}

async fn run(op: &str, a: &Value) -> Result<Value, String> {
    let text = |e: crate::error::AppError| e.message;
    let page = || window::existing().ok_or("no Janitor window");
    Ok(match op {
        "bridge" => crate::answer(a["ns"].text(), a["method"].text(), a["args"].items().to_vec()).await,
        "page" => window::run(&page()?, a["js"].str(), &Value::Null).await.map_err(text)?,
        "cookie" => {
            let win = window::window().await.map_err(text)?;
            window::set_cookies(&win, vec![a["header"].text()]).await.map_err(text)?;
            Value::Null
        }
        "window" => match window::existing() {
            Some(win) => {
                let size = win.inner_size().map_err(|e| e.to_string())?.to_logical::<f64>(win.scale_factor().unwrap_or(1.0));
                json!({ "url": window::url_of(&win), "visible": window::is_visible(), "size": [size.width.round(), size.height.round()] })
            }
            None => Value::Null,
        },
        "hide" => {
            // Comme si je fermais la fenêtre moi-même.
            window::hide_by_me();
            Value::Null
        }
        "pick" => {
            *PICKED.lock() = to_list(&a["paths"]).into_iter().map(PathBuf::from).collect();
            Value::Null
        }
        // La vraie interface, dans la vraie fenêtre.
        "main" => window::run(&crate::core::main_window().ok_or("no window")?, a["js"].str(), &Value::Null).await.map_err(text)?,
        "sweep" => {
            sweep(a["ms"].as_u64().unwrap_or(4000)).await?;
            Value::Null
        }
        "embed" => crate::janitor::embed::placed().await.map_err(text)?,
        #[cfg(target_os = "linux")]
        "site" => match a["js"].as_str() {
            Some(js) => serde_json::from_str(&crate::studio::signin::view::run(format!("return JSON.stringify((await (async () => {{ {js} }})()) ?? null)"), 10).await.map_err(text)?).unwrap_or(Value::Null),
            None => crate::studio::signin::view::placed().await,
        },
        "clipboard" => {
            use tauri_plugin_clipboard_manager::ClipboardExt;
            json!(crate::core::app().clipboard().read_text().unwrap_or_default())
        }
        // Comme si je cliquais une invitation dans mon navigateur.
        "link" => {
            crate::invite::heard(a["url"].str());
            Value::Null
        }
        "quit" => {
            crate::core::app().exit(0);
            Value::Null
        }
        _ => return Err(format!("unknown op {op}")),
    })
}
#[cfg(not(target_os = "linux"))]
async fn sweep(_: u64) -> Result<(), String> {
    Err("Linux only".into())
}
/// La souris traverse la fenêtre en tous sens, 250 fois par seconde, comme une main pressée.
#[cfg(target_os = "linux")]
async fn sweep(ms: u64) -> Result<(), String> {
    let win = crate::core::main_window().ok_or("no window")?;
    let size = win.inner_size().map_err(|e| e.to_string())?.to_logical::<f64>(win.scale_factor().unwrap_or(1.0));
    let began = std::time::Instant::now();
    while began.elapsed() < Duration::from_millis(ms) {
        let t = began.elapsed().as_secs_f64();
        let (x, y) = (size.width * (0.55 + 0.42 * (t * 5.1).sin()), size.height * (0.5 + 0.45 * (t * 7.3).cos()));
        win.with_webview(move |view| motion(&view.inner(), x, y)).map_err(|e| e.to_string())?;
        tokio::time::sleep(Duration::from_millis(4)).await;
    }
    Ok(())
}
#[cfg(target_os = "linux")]
fn motion(view: &webkit2gtk::WebView, x: f64, y: f64) {
    use gtk::gdk;
    use gtk::glib::translate::{ToGlibPtr, ToGlibPtrMut};
    use gtk::prelude::*;
    let Some(window) = view.window() else { return };
    let mut event = gdk::Event::new(gdk::EventType::MotionNotify);
    // SAFETY : un événement neuf de ce type a bien cette forme ; GTK rend la fenêtre en le libérant.
    unsafe {
        let raw = <gdk::Event as ToGlibPtrMut<'_, *mut gdk::ffi::GdkEvent>>::to_glib_none_mut(&mut event).0.cast::<gdk::ffi::GdkEventMotion>();
        (*raw).window = window.to_glib_full();
        (*raw).time = (gtk::glib::monotonic_time() / 1000) as u32;
        ((*raw).x, (*raw).y, (*raw).x_root, (*raw).y_root) = (x, y, x, y);
    }
    if let Some(mouse) = window.display().default_seat().and_then(|s| s.pointer()) {
        event.set_device(Some(&mouse));
    }
    gtk::main_do_event(&mut event);
}
fn events(after: usize) -> Value {
    let mut list = EVENTS.0.lock();
    if list.len() <= after {
        EVENTS.1.wait_for(&mut list, Duration::from_secs(20));
    }
    json!(list.get(after..).unwrap_or_default())
}

fn respond(mut to: TcpStream, status: u16, kind: &str, extra: &str, body: &[u8]) {
    let _ = write!(to, "HTTP/1.1 {status} OK\r\ncontent-type: {kind}\r\ncontent-length: {}\r\nconnection: close\r\n{extra}\r\n", body.len());
    let _ = to.write_all(body);
}
fn tunnel(client: TcpStream) {
    let Ok(server) = TcpStream::connect(("127.0.0.1", port("JCS_FAKE_PORT"))) else { return };
    let _ = (&client).write_all(b"HTTP/1.1 200 OK\r\n\r\n");
    let (Ok(mut c2), Ok(mut s2)) = (client.try_clone(), server.try_clone()) else { return };
    let (mut c1, mut s1) = (client, server);
    std::thread::spawn(move || {
        let _ = std::io::copy(&mut c1, &mut s1);
        let _ = s1.shutdown(std::net::Shutdown::Both);
    });
    let _ = std::io::copy(&mut s2, &mut c2);
    let _ = c2.shutdown(std::net::Shutdown::Both);
}
fn serve(stream: TcpStream) {
    let Ok(copy) = stream.try_clone() else { return };
    let mut reader = BufReader::new(copy);
    let mut first = String::new();
    let mut length = 0;
    if reader.read_line(&mut first).is_err() {
        return;
    }
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).is_err() || line.trim().is_empty() {
            break;
        }
        if let Some(n) = line.to_ascii_lowercase().strip_prefix("content-length:") {
            length = n.trim().parse().unwrap_or(0);
        }
    }
    let mut parts = first.split(' ');
    let (method, path) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    if method == "CONNECT" {
        return tunnel(stream);
    }
    if method == "GET" {
        let (path, query) = path.split_once('?').unwrap_or((path, ""));
        let res = crate::files::serve("localhost", path, query);
        let extra: String = res.headers().iter().filter(|(k, _)| *k != "content-type").map(|(k, v)| format!("{k}: {}\r\n", v.to_str().unwrap_or(""))).collect();
        let kind = res.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_owned();
        return respond(stream, res.status().as_u16(), &kind, &extra, res.body());
    }
    let mut body = vec![0; length];
    if reader.read_exact(&mut body).is_err() {
        return;
    }
    let ask: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
    let op = path.trim_start_matches('/');
    let answer = if op == "events" { Ok(events(ask["after"].as_u64().unwrap_or(0) as usize)) } else { tauri::async_runtime::block_on(run(op, &ask)) };
    let out = answer.map_or_else(|e| json!({ "error": e }), |v| json!({ "value": v }));
    respond(stream, 200, "application/json", "", out.to_string().as_bytes());
}
pub fn start() {
    relay();
    std::thread::spawn(|| {
        for stream in LISTENER.incoming().flatten() {
            std::thread::spawn(move || serve(stream));
        }
    });
}
