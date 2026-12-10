use serde::{Serialize, Serializer};

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("Netzwerkfehler: {0}")]
    Http(#[from] reqwest::Error),
    #[error("Schlüsselbund-Fehler: {0}")]
    Keyring(#[from] keyring::Error),
    #[error("Dateifehler: {0}")]
    Io(#[from] std::io::Error),
    #[error("JSON-Fehler: {0}")]
    Json(#[from] serde_json::Error),
    #[error("Tauri-Fehler: {0}")]
    Tauri(#[from] tauri::Error),
    #[error("Anmeldung fehlgeschlagen: {0}")]
    Auth(String),
    #[error("Nicht angemeldet")]
    NotLoggedIn,
    #[error("Mail-Fehler: {0}")]
    Mail(String),
    #[error("{0}")]
    Other(String),
}

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;
