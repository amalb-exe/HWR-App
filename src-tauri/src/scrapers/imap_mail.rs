//! IMAP fallback (mail.stud.hwr-berlin.de:993, implicit TLS) used when the
//! Open-Xchange HTTP API is unreachable. Opens INBOX read-only (EXAMINE) and
//! fetches with BODY.PEEK so nothing is marked as read.

use chrono::NaiveDate;
use mailparse::{MailHeaderMap, ParsedMail};

use super::util;
use crate::{
    credentials::Credentials,
    error::{AppError, AppResult},
    models::MailItem,
};

pub const IMAP_HOST: &str = "mail.stud.hwr-berlin.de";
pub const IMAP_PORT: u16 = 993;

fn mail_err(e: impl std::fmt::Display) -> AppError {
    AppError::Mail(e.to_string())
}

fn extract_text(part: &ParsedMail) -> Option<String> {
    let mime = part.ctype.mimetype.to_lowercase();
    let is_attachment = part
        .headers
        .get_first_value("Content-Disposition")
        .is_some_and(|d| d.to_lowercase().starts_with("attachment"));
    if is_attachment {
        return None;
    }
    if part.subparts.is_empty() {
        let body = part.get_body().ok()?;
        return match mime.as_str() {
            "text/plain" => Some(util::clean_text(&body)),
            "text/html" => Some(util::html_to_text(&body)),
            _ => None,
        };
    }
    // Prefer text/plain alternatives, fall back to HTML.
    let mut html = None;
    for sub in &part.subparts {
        if sub.ctype.mimetype.eq_ignore_ascii_case("text/plain") {
            if let Some(t) = extract_text(sub) {
                return Some(t);
            }
        }
    }
    for sub in &part.subparts {
        if let Some(t) = extract_text(sub) {
            if sub.ctype.mimetype.eq_ignore_ascii_case("text/html") {
                html.get_or_insert(t);
            } else {
                return Some(t);
            }
        }
    }
    html
}

fn split_from(from: &str) -> (String, String) {
    match mailparse::addrparse(from) {
        Ok(list) => match list.first() {
            Some(mailparse::MailAddr::Single(info)) => (
                info.display_name.clone().unwrap_or_else(|| info.addr.clone()),
                info.addr.clone(),
            ),
            Some(mailparse::MailAddr::Group(g)) => (g.group_name.clone(), String::new()),
            None => (from.to_string(), String::new()),
        },
        Err(_) => (from.to_string(), String::new()),
    }
}

fn fetch_blocking(creds: &Credentials, since: NaiveDate, max: usize) -> AppResult<Vec<MailItem>> {
    let tls = native_tls::TlsConnector::builder().build().map_err(mail_err)?;
    let client = imap::connect((IMAP_HOST, IMAP_PORT), IMAP_HOST, &tls).map_err(mail_err)?;
    let mut session = client
        .login(&creds.username, &creds.password)
        .map_err(|(e, _)| AppError::Auth(format!("IMAP: {e}")))?;
    session.examine("INBOX").map_err(mail_err)?;

    let query = format!("SINCE {}", since.format("%d-%b-%Y"));
    let mut uids: Vec<u32> = session.uid_search(&query).map_err(mail_err)?.into_iter().collect();
    uids.sort_unstable_by(|a, b| b.cmp(a));
    uids.truncate(max);

    let mut items = Vec::new();
    if !uids.is_empty() {
        let set = uids.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
        let fetches = session.uid_fetch(&set, "(UID INTERNALDATE BODY.PEEK[])").map_err(mail_err)?;
        for f in fetches.iter() {
            let Some(raw) = f.body() else { continue };
            let Ok(parsed) = mailparse::parse_mail(raw) else { continue };
            let subject = parsed.headers.get_first_value("Subject").unwrap_or_default();
            let from = parsed.headers.get_first_value("From").unwrap_or_default();
            let (sender, sender_addr) = split_from(&from);
            let received_ts = f
                .internal_date()
                .map(|d| d.timestamp())
                .or_else(|| {
                    parsed
                        .headers
                        .get_first_value("Date")
                        .and_then(|d| mailparse::dateparse(&d).ok())
                })
                .unwrap_or(0);
            let uid = f.uid.unwrap_or_default();
            items.push(MailItem {
                id: format!("imap:{uid}"),
                source: "imap".into(),
                sender,
                sender_addr,
                subject,
                received_ts,
                body: extract_text(&parsed).unwrap_or_default(),
                url: None,
                course_name: None,
            });
        }
    }
    let _ = session.logout();
    items.sort_by(|a, b| b.received_ts.cmp(&a.received_ts));
    Ok(items)
}

pub async fn fetch_recent(creds: Credentials, since: NaiveDate, max: usize) -> AppResult<Vec<MailItem>> {
    tokio::task::spawn_blocking(move || fetch_blocking(&creds, since, max))
        .await
        .map_err(|e| AppError::Mail(format!("IMAP-Task abgebrochen: {e}")))?
}
