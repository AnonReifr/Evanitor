//! L'app Windows tient dans un seul fichier. Le petit chargeur de Microsoft (WebView2Loader.dll) est donc rangé dans le programme,
//! puis posé à côté des données et ouvert au premier besoin. Ces deux fonctions portent son nom : l'éditeur de liens les prend à sa place.
use std::ffi::c_void;
use std::path::PathBuf;
use std::sync::OnceLock;

use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::{IDYES, MB_ICONINFORMATION, MB_YESNO, MessageBoxW, SW_SHOWNORMAL};
use windows::core::{HSTRING, PCSTR, s, w};

static LOADER: &[u8] = include_bytes!("../windows/WebView2Loader.dll");
/// ERROR_MOD_NOT_FOUND
const MISSING: i32 = 0x8007_007E_u32 as i32;

fn put() -> std::io::Result<PathBuf> {
    let dir = std::env::var_os("LOCALAPPDATA").map_or_else(std::env::temp_dir, PathBuf::from).join("app.janitorcreator.studio");
    let path = dir.join("WebView2Loader.dll");
    // Relu à chaque fois : jamais une autre DLL que la nôtre.
    if std::fs::read(&path).ok().as_deref() != Some(LOADER) {
        std::fs::create_dir_all(&dir)?;
        std::fs::write(&path, LOADER)?;
    }
    Ok(path)
}
/// L'adresse d'une fonction du chargeur.
fn find(name: PCSTR) -> Option<unsafe extern "system" fn() -> isize> {
    static MODULE: OnceLock<Option<usize>> = OnceLock::new();
    let module = (*MODULE.get_or_init(|| {
        let path = HSTRING::from(put().ok()?.as_os_str());
        unsafe { LoadLibraryW(&path) }.ok().map(|m| m.0 as usize)
    }))?;
    unsafe { GetProcAddress(windows::Win32::Foundation::HMODULE(module as *mut c_void), name) }
}

type Create = unsafe extern "system" fn(*const u16, *const u16, *mut c_void, *mut c_void) -> i32;
type Version = unsafe extern "system" fn(*const u16, *mut *mut u16) -> i32;

#[allow(non_snake_case)]
#[unsafe(no_mangle)]
unsafe extern "system" fn CreateCoreWebView2EnvironmentWithOptions(browser: *const u16, data: *const u16, options: *mut c_void, handler: *mut c_void) -> i32 {
    match find(s!("CreateCoreWebView2EnvironmentWithOptions")) {
        // La signature est celle de WebView2.h.
        Some(f) => unsafe { std::mem::transmute::<unsafe extern "system" fn() -> isize, Create>(f)(browser, data, options, handler) },
        None => MISSING,
    }
}
#[allow(non_snake_case)]
#[unsafe(no_mangle)]
unsafe extern "system" fn GetAvailableCoreWebView2BrowserVersionString(browser: *const u16, version: *mut *mut u16) -> i32 {
    match find(s!("GetAvailableCoreWebView2BrowserVersionString")) {
        Some(f) => unsafe { std::mem::transmute::<unsafe extern "system" fn() -> isize, Version>(f)(browser, version) },
        None => MISSING,
    }
}

/// WebView2 est là d'origine sur Windows 11, et presque toujours sur Windows 10. Sinon, un message le propose, au lieu d'une fenêtre vide.
pub fn there() -> bool {
    #[cfg(feature = "e2e")]
    if std::env::var_os("JCS_E2E_NO_WINDOW").is_some() {
        return true;
    }
    if tauri::webview_version().is_ok() {
        return true;
    }
    let text = w!("This app needs WebView2, the free web engine of Windows, and it isn’t on this computer.\n\nDownload it from Microsoft now? Install it, then open the app again.");
    unsafe {
        if MessageBoxW(None, text, w!("Evanitor"), MB_YESNO | MB_ICONINFORMATION) == IDYES {
            ShellExecuteW(None, w!("open"), w!("https://go.microsoft.com/fwlink/p/?LinkId=2124703"), None, None, SW_SHOWNORMAL);
        }
    }
    false
}
