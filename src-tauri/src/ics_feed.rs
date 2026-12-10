//! Local calendar subscription feed (desktop only).
//! Serves the latest email-adjusted timetable that the page published via
//! `set_calendar_feed` at `http://127.0.0.1:<port>/stundenplan.ics` (also as `webcal://`),
//! so Outlook, Thunderbird or the Windows Calendar can subscribe to it. Loopback only.

use tauri::{AppHandle, Manager};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
};

use crate::native::NativeState;

const PORTS: [u16; 4] = [47321, 47322, 47323, 47324];
pub const FEED_PATH: &str = "/stundenplan.ics";

pub fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        for port in PORTS {
            match TcpListener::bind(("127.0.0.1", port)).await {
                Ok(listener) => {
                    let _ = app.state::<NativeState>().feed_port.set(port);
                    log::info!("Kalender-Feed: http://127.0.0.1:{port}{FEED_PATH}");
                    serve(listener, app).await;
                    return;
                }
                Err(e) => log::warn!("Port {port} belegt: {e}"),
            }
        }
        log::warn!("Kalender-Feed konnte keinen freien Port finden");
    });
}

async fn serve(listener: TcpListener, app: AppHandle) {
    loop {
        match listener.accept().await {
            Ok((socket, _)) => {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(e) = handle(socket, app).await {
                        log::debug!("Feed-Anfrage fehlgeschlagen: {e}");
                    }
                });
            }
            Err(e) => log::warn!("Feed: accept fehlgeschlagen: {e}"),
        }
    }
}

async fn handle(mut socket: TcpStream, app: AppHandle) -> std::io::Result<()> {
    let mut buf = vec![0u8; 8192];
    let n = socket.read(&mut buf).await?;
    let request = String::from_utf8_lossy(&buf[..n]);
    let first_line = request.lines().next().unwrap_or_default();
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or_default();
    let path = parts.next().unwrap_or_default().split('?').next().unwrap_or_default();

    let feed = {
        let state = app.state::<NativeState>();
        let guard = state.feed_ics.read();
        match guard {
            Ok(g) => g.clone(),
            Err(p) => p.into_inner().clone(),
        }
    };
    let (status, content_type, body) = if (method == "GET" || method == "HEAD") && path == FEED_PATH {
        match feed {
            Some(ics) => ("200 OK", "text/calendar; charset=utf-8", ics),
            None => ("503 Service Unavailable", "text/plain; charset=utf-8", "Noch nicht synchronisiert".to_string()),
        }
    } else {
        ("404 Not Found", "text/plain; charset=utf-8", "Nicht gefunden".to_string())
    };

    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nContent-Disposition: inline; filename=\"stundenplan.ics\"\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n",
        body.len()
    );
    socket.write_all(header.as_bytes()).await?;
    if method != "HEAD" {
        socket.write_all(body.as_bytes()).await?;
    }
    socket.shutdown().await
}
