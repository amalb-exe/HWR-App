//! Credentials live only in the OS secure store:
//! Windows Credential Manager on Windows, Keychain on iOS/macOS.

use serde::{Deserialize, Serialize};

use crate::error::AppResult;

// Keychain/Credential Manager entry since v1 (= app identifier) – keep, or saved logins are lost.
const SERVICE: &str = "app.unimanager.hwr";
const ACCOUNT: &str = "hwr-account";

#[derive(Clone, Serialize, Deserialize)]
pub struct Credentials {
    pub username: String,
    pub password: String,
}

impl std::fmt::Debug for Credentials {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Credentials")
            .field("username", &self.username)
            .field("password", &"<redacted>")
            .finish()
    }
}

fn entry() -> AppResult<keyring::Entry> {
    Ok(keyring::Entry::new(SERVICE, ACCOUNT)?)
}

pub fn load() -> AppResult<Option<Credentials>> {
    match entry()?.get_password() {
        Ok(secret) => Ok(Some(serde_json::from_str(&secret)?)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.into()),
    }
}

/// The JSON string exactly as stored (the page owns the format: `{username, password}`).
pub fn load_raw() -> AppResult<Option<String>> {
    match entry()?.get_password() {
        Ok(secret) => Ok(Some(secret)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.into()),
    }
}

pub fn store_raw(value: &str) -> AppResult<()> {
    entry()?.set_password(value)?;
    Ok(())
}

pub fn clear() -> AppResult<()> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.into()),
    }
}
