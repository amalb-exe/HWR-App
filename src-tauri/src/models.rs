use serde::{Deserialize, Serialize};

/// Same shape as `MailItem` in src/core/types.ts.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MailItem {
    pub id: String,
    /// "ox" | "imap" | "moodle"
    pub source: String,
    pub sender: String,
    pub sender_addr: String,
    pub subject: String,
    pub received_ts: i64,
    pub body: String,
    pub url: Option<String>,
    pub course_name: Option<String>,
}
