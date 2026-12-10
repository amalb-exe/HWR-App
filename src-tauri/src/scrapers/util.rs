//! Shared helpers for all scraper adapters: text extraction, date parsing,
//! ID hashing, file-name handling.

use std::sync::LazyLock;

use chrono::{DateTime, NaiveDate, NaiveTime, TimeZone};
use chrono_tz::Europe::Berlin;
use regex::Regex;
use scraper::Html;
use sha2::{Digest, Sha256};

static SESSKEY_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?:"sesskey"\s*:\s*"|name="sesskey"\s+value="|sesskey=)([A-Za-z0-9]{6,})"#).unwrap()
});
static LOGINTOKEN_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"name="logintoken"\s+value="([^"]+)""#).unwrap());
static LOGIN_ERROR_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?s)(?:id="loginerrormessage"|class="[^"]*alert-danger[^"]*")[^>]*>(.*?)</(?:a|div|span|p)>"#)
        .unwrap()
});
static BLOCK_TAG_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)<\s*(?:br\s*/?|/p|/div|/li|/tr|/h[1-6]|/table|/blockquote)\s*>").unwrap()
});
static TAG_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^>]+>").unwrap());
static HSPACE_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[ \t\u{00A0}\u{200B}]+").unwrap());
static MULTI_NL_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\n{3,}").unwrap());
static URL_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"https?://[^\s<>"'\)\]\}|]+"#).unwrap());
static MOODLE_DT_NAMED_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(\d{1,2})\.?\s+([a-zäöü]+)\.?\s+(\d{4}),?\s+(\d{1,2}):(\d{2})\s*([ap]\.?m\.?)?").unwrap()
});
static MOODLE_DT_NUMERIC_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(\d{1,2})\.(\d{1,2})\.(\d{4}),?\s+(\d{1,2}):(\d{2})").unwrap()
});
static CD_STAR_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)filename\*\s*=\s*(?:utf-8|iso-8859-1)?'[^']*'([^;]+)"#).unwrap());
static CD_PLAIN_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)filename\s*=\s*(?:"([^"]+)"|([^;]+))"#).unwrap());

pub fn extract_sesskey(html: &str) -> Option<String> {
    SESSKEY_RE.captures(html).map(|c| c[1].to_string())
}

pub fn extract_logintoken(html: &str) -> Option<String> {
    LOGINTOKEN_RE.captures(html).map(|c| c[1].to_string())
}

pub fn extract_login_error(html: &str) -> Option<String> {
    LOGIN_ERROR_RE
        .captures(html)
        .map(|c| collapse(&TAG_RE.replace_all(&c[1], " ")))
        .filter(|s| !s.is_empty())
}

/// Converts an HTML fragment into readable plain text, preserving paragraph breaks.
pub fn html_to_text(html: &str) -> String {
    let with_breaks = BLOCK_TAG_RE.replace_all(html, "$0\n");
    let fragment = Html::parse_fragment(&with_breaks);
    let raw: String = fragment.root_element().text().collect();
    clean_text(&raw)
}

/// Trims lines, collapses horizontal whitespace and limits blank lines.
pub fn clean_text(s: &str) -> String {
    let lines: Vec<String> = s
        .replace("\r\n", "\n")
        .split('\n')
        .map(|l| HSPACE_RE.replace_all(l.trim(), " ").to_string())
        .collect();
    MULTI_NL_RE.replace_all(lines.join("\n").trim(), "\n\n").to_string()
}

/// Collapses all whitespace (including newlines) into single spaces.
pub fn collapse(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn stable_id(parts: &[&str]) -> String {
    let mut hasher = Sha256::new();
    for p in parts {
        hasher.update(p.as_bytes());
        hasher.update([0x1f]);
    }
    hex::encode(&hasher.finalize()[..12])
}

pub fn now_ts() -> i64 {
    chrono::Utc::now().timestamp()
}

pub fn berlin_ts(date: NaiveDate, hour: u32, minute: u32) -> Option<i64> {
    let time = NaiveTime::from_hms_opt(hour, minute, 0)?;
    Berlin.from_local_datetime(&date.and_time(time)).earliest().map(|d| d.timestamp())
}

pub fn berlin_date(ts: i64) -> NaiveDate {
    DateTime::from_timestamp(ts, 0)
        .map(|d| d.with_timezone(&Berlin).date_naive())
        .unwrap_or_else(|| NaiveDate::from_ymd_opt(1970, 1, 1).expect("valid epoch date"))
}

pub fn month_from_name(name: &str) -> Option<u32> {
    let n = name.to_lowercase();
    let n = n.trim_end_matches('.');
    let m = match n {
        "januar" | "jan" | "january" | "jänner" => 1,
        "februar" | "feb" | "february" => 2,
        "märz" | "maerz" | "mär" | "mrz" | "march" | "mar" => 3,
        "april" | "apr" => 4,
        "mai" | "may" => 5,
        "juni" | "jun" | "june" => 6,
        "juli" | "jul" | "july" => 7,
        "august" | "aug" => 8,
        "september" | "sep" | "sept" => 9,
        "oktober" | "okt" | "october" | "oct" => 10,
        "november" | "nov" => 11,
        "dezember" | "dez" | "december" | "dec" => 12,
        _ => return None,
    };
    Some(m)
}

/// Picks the year for a day/month without a year so that the date lies closest to `reference`.
pub fn infer_year(day: u32, month: u32, reference: NaiveDate) -> Option<NaiveDate> {
    use chrono::Datelike;
    let candidates = [reference.year() - 1, reference.year(), reference.year() + 1];
    candidates
        .iter()
        .filter_map(|y| NaiveDate::from_ymd_opt(*y, month, day))
        .min_by_key(|d| (*d - reference).num_days().abs())
}

/// Parses Moodle-style date strings such as
/// "Montag, 15. Dezember 2025, 23:59", "15 December 2025, 11:59 PM" or "15.12.2025, 23:59".
pub fn parse_moodle_datetime(text: &str) -> Option<i64> {
    if let Some(c) = MOODLE_DT_NAMED_RE.captures(text) {
        if let Some(month) = month_from_name(&c[2]) {
            let day: u32 = c[1].parse().ok()?;
            let year: i32 = c[3].parse().ok()?;
            let mut hour: u32 = c[4].parse().ok()?;
            let minute: u32 = c[5].parse().ok()?;
            if let Some(ampm) = c.get(6) {
                let pm = ampm.as_str().to_lowercase().starts_with('p');
                if pm && hour < 12 {
                    hour += 12;
                } else if !pm && hour == 12 {
                    hour = 0;
                }
            }
            let date = NaiveDate::from_ymd_opt(year, month, day)?;
            return berlin_ts(date, hour, minute);
        }
    }
    if let Some(c) = MOODLE_DT_NUMERIC_RE.captures(text) {
        let date = NaiveDate::from_ymd_opt(c[3].parse().ok()?, c[2].parse().ok()?, c[1].parse().ok()?)?;
        return berlin_ts(date, c[4].parse().ok()?, c[5].parse().ok()?);
    }
    None
}

pub fn find_urls(text: &str) -> Vec<String> {
    URL_RE
        .find_iter(text)
        .map(|m| m.as_str().trim_end_matches(['.', ',', ';', ':', '!', '?']).to_string())
        .collect()
}

const MEETING_HOSTS: &[&str] = &[
    "zoom.us",
    "zoom.com",
    "teams.microsoft.com",
    "teams.live.com",
    "bigbluebutton",
    "bbb.",
    "/b/",
    "/rooms/",
    "webex.com",
    "meet.google.com",
    "meet.jit.si",
    "jitsi",
    "gotomeet",
];

pub fn is_meeting_url(url: &str) -> bool {
    let u = url.to_lowercase();
    MEETING_HOSTS.iter().any(|h| u.contains(h))
}

pub fn find_meeting_url(text: &str) -> Option<String> {
    find_urls(text).into_iter().find(|u| is_meeting_url(u))
}

pub fn absolutize(base: &str, href: &str) -> Option<String> {
    let href = href.trim();
    if href.is_empty() || href.starts_with('#') || href.to_lowercase().starts_with("javascript:") {
        return None;
    }
    let href = if href.to_lowercase().starts_with("webcal://") {
        format!("https://{}", &href[9..])
    } else {
        href.to_string()
    };
    url::Url::parse(base).ok()?.join(&href).ok().map(|u| u.to_string())
}

pub fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok();
            if let Some(v) = hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn content_disposition_filename(header: &str) -> Option<String> {
    if let Some(c) = CD_STAR_RE.captures(header) {
        return Some(percent_decode(c[1].trim().trim_matches('"')));
    }
    CD_PLAIN_RE.captures(header).and_then(|c| {
        c.get(1)
            .or_else(|| c.get(2))
            .map(|m| percent_decode(m.as_str().trim().trim_matches('"')))
    })
}

/// Last path segment of a URL, percent-decoded, without query string.
pub fn filename_from_url(url: &str) -> Option<String> {
    let path = url.split(['?', '#']).next()?;
    let last = path.rsplit('/').next()?;
    if last.is_empty() {
        None
    } else {
        Some(percent_decode(last))
    }
}

pub fn sanitize_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').trim();
    let mut result: String = trimmed.chars().take(120).collect();
    if result.is_empty() {
        result = "Unbenannt".to_string();
    }
    const RESERVED: &[&str] = &[
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "LPT1", "LPT2", "LPT3",
    ];
    let stem = result.split('.').next().unwrap_or("").to_uppercase();
    if RESERVED.contains(&stem.as_str()) {
        result = format!("_{result}");
    }
    result
}

pub fn extension(name: &str) -> Option<String> {
    let (stem, ext) = name.rsplit_once('.')?;
    if stem.is_empty() || ext.len() > 5 || ext.contains(' ') {
        None
    } else {
        Some(ext.to_lowercase())
    }
}

pub fn mime_from_filename(name: &str) -> &'static str {
    match extension(name).as_deref() {
        Some("pdf") => "application/pdf",
        Some("ppt") => "application/vnd.ms-powerpoint",
        Some("pptx") => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        Some("doc") => "application/msword",
        Some("docx") => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        Some("xls") => "application/vnd.ms-excel",
        Some("xlsx") => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        Some("zip") => "application/zip",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("svg") => "image/svg+xml",
        Some("txt") => "text/plain",
        Some("csv") => "text/csv",
        Some("mp4") => "video/mp4",
        Some("mp3") => "audio/mpeg",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_german_moodle_dates() {
        let ts = parse_moodle_datetime("Fällig: Montag, 15. Dezember 2025, 23:59").unwrap();
        let expected = berlin_ts(NaiveDate::from_ymd_opt(2025, 12, 15).unwrap(), 23, 59).unwrap();
        assert_eq!(ts, expected);
    }

    #[test]
    fn parses_english_moodle_dates() {
        let ts = parse_moodle_datetime("Due: Monday, 15 December 2025, 11:59 PM").unwrap();
        let expected = berlin_ts(NaiveDate::from_ymd_opt(2025, 12, 15).unwrap(), 23, 59).unwrap();
        assert_eq!(ts, expected);
    }

    #[test]
    fn content_disposition_variants() {
        assert_eq!(
            content_disposition_filename("attachment; filename*=UTF-8''Folien%20%C3%9Cbung.pdf").as_deref(),
            Some("Folien Übung.pdf")
        );
        assert_eq!(
            content_disposition_filename("inline; filename=\"Skript.pdf\"").as_deref(),
            Some("Skript.pdf")
        );
    }

    #[test]
    fn sanitizes_names() {
        assert_eq!(sanitize_filename("a/b:c?.pdf"), "a_b_c_.pdf");
        assert_eq!(sanitize_filename("CON.txt"), "_CON.txt");
    }

    #[test]
    fn detects_meeting_links() {
        let t = "Wir treffen uns hier: https://hwr-berlin.zoom.us/j/123456789?pwd=abc. Bis dann";
        assert_eq!(find_meeting_url(t).as_deref(), Some("https://hwr-berlin.zoom.us/j/123456789?pwd=abc"));
    }
}
