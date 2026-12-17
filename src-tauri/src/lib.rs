// HWR App v2 desktop/iOS shell.
// The app logic lives in the shared TypeScript core (src/core); this crate only exposes the
// native capabilities that core needs (see native.rs). The v1 Rust implementation is archived
// in backups/unimanager-v1-tauri-only.zip.

mod credentials;
mod error;
// The loopback feed server only runs on desktop; iOS exports .ics files instead.
#[cfg_attr(mobile, allow(dead_code))]
mod ics_feed;
#[allow(dead_code)]
mod models;
mod native;
mod scrapers;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_log::Builder::new().level(log::LevelFilter::Info).build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_os::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            #[cfg(desktop)]
            native::ensure_autostart_on_first_run(&data_dir);
            app.manage(native::NativeState::new(data_dir)?);
            #[cfg(desktop)]
            ics_feed::start(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            native::http_request,
            native::http_take_body,
            native::http_clear_cookies,
            native::secret_get,
            native::secret_set,
            native::secret_clear,
            native::imap_recent,
            native::set_calendar_feed,
            native::calendar_feed_url,
            native::save_bytes,
            native::open_bytes,
            native::fetch_public_ics,
            native::video_search_page,
            native::install_kind,
            native::install_update,
            native::autostart_get,
            native::autostart_set,
        ])
        .run(tauri::generate_context!())
        .expect("HWR App konnte nicht gestartet werden");
}
