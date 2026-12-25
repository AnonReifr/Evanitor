use serde_json::{Value, json};

/// Erreur montrée telle quelle dans l'interface : un message en anglais et un code.
#[derive(Debug, Clone)]
pub struct AppError {
    pub message: String,
    pub code: &'static str,
}
pub type Res<T> = Result<T, AppError>;

impl AppError {
    pub fn new(message: impl Into<String>, code: &'static str) -> Self {
        Self { message: message.into(), code }
    }
    pub fn envelope(&self) -> Value {
        json!({ "ok": false, "error": { "code": self.code, "message": self.message } })
    }
    /// Blocage, session expirée ou refusée, annulation : là, tout s'arrête.
    pub fn stops_all(&self) -> bool {
        matches!(self.code, "BLOCKED" | "EXPIRED" | "SESSION" | "CANCELLED")
    }
}
pub fn app(message: impl Into<String>) -> AppError {
    AppError::new(message, "APP")
}
/// Raccourci : rend une erreur affichée telle quelle.
pub fn fail<T>(message: impl Into<String>) -> Res<T> {
    Err(app(message))
}
impl std::error::Error for AppError {}
impl std::fmt::Display for AppError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}
macro_rules! internal {
    ($($kind:ty),*) => { $(impl From<$kind> for AppError {
        fn from(error: $kind) -> Self {
            Self::new(format!("Unexpected error: {error}"), "INTERNAL")
        }
    })* };
}
internal!(tauri::Error, std::io::Error, rusqlite::Error, serde_json::Error, zip::result::ZipError);
