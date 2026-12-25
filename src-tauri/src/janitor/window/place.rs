//! Taille et place de la fenêtre Janitor, sur ordinateur.
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{LogicalSize, PhysicalPosition};

use super::system::{attach, existing};
use crate::core::main_window;
use crate::error::Res;

pub const FULL: (f64, f64) = (1180.0, 860.0);
const SMALL: (f64, f64) = (560.0, 340.0);
static IS_SMALL: AtomicBool = AtomicBool::new(false);

/// La page vient d'être créée, en grand.
pub fn reset() {
    IS_SMALL.store(false, Ordering::Relaxed);
}
/// Petite fenêtre posée sur l'app, juste pour le clic Create / Update. Elle reste redimensionnable.
pub async fn show_small() -> Res<()> {
    let win = super::window().await?;
    if win.is_visible()? {
        win.hide()?;
    }
    IS_SMALL.store(true, Ordering::Relaxed);
    attach(&win, true);
    win.set_size(LogicalSize::new(SMALL.0, SMALL.1))?;
    if let Some(main) = main_window() {
        let (at, size, scale) = (main.outer_position().unwrap_or_default(), main.outer_size()?, main.scale_factor()?);
        let px = |v: f64| (v * scale) as i32;
        win.set_position(PhysicalPosition::new(at.x + size.width as i32 - px(SMALL.0 + 24.0), at.y + size.height as i32 - px(SMALL.1 + 24.0)))?;
    }
    win.show()?;
    win.set_focus()?;
    Ok(())
}
/// Range la petite fenêtre une fois la fiche acceptée. Une grande fenêtre que je regarde reste ouverte.
pub fn hide_small() {
    if IS_SMALL.load(Ordering::Relaxed) && let Some(win) = existing() {
        let _ = win.hide();
    }
}
pub async fn show() -> Res<()> {
    let win = super::window().await?;
    if IS_SMALL.swap(false, Ordering::Relaxed) {
        if win.is_visible()? {
            win.hide()?;
        }
        attach(&win, false);
        win.set_size(LogicalSize::new(FULL.0, FULL.1))?;
        win.center()?;
    }
    if win.is_minimized()? {
        win.unminimize()?;
    }
    win.show()?;
    win.set_focus()?;
    Ok(())
}
