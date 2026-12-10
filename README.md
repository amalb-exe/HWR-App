# UniManager – HWR Berlin (FB2)

Offline-first study organizer for **Windows** (Tauri), **Android & iOS** (Capacitor) and the **browser/PWA** – one React 19 + TypeScript code base (`src/core` holds all logic, only the transport differs).

| Module | Source |
| --- | --- |
| Stundenplan | any `.ics` – URL (re-fetched on every sync) or uploaded file; optional course filter for multi-course files |
| E-Mail-Hinweise | Open-Xchange App Suite API `webmail.stud.hwr-berlin.de/appsuite/api` (session + secret cookie, auto re-login), IMAP fallback `mail.stud.hwr-berlin.de:993` (SASL PLAIN, read-only) |
| Aufgaben | Moodle web services / session, plus your personal Moodle calendar export |
| Dokumente | `core_course_get_contents`, fallback course pages |
| Wecker | first lecture of the day − lead time → Android exact alarm, iOS local notification / Shortcuts, `.ics` with `VALARM` |
| Geräte-Sync | `proxy/server.js` `/api/sync/*` – account = HWR login, per-device revocable tokens |

## Directory layout

```
UniManager/
├─ proxy/server.js         UniManager server: HWR relay (web), IMAP, public .ics fetch, multi-device sync, static web app
├─ src/core/               Logic: auth, transport (native | capacitor | web), scrapers, ICS import, alarm, deviceSync, sync
├─ src/components/ views/  UI (mobile-first; WeekGrid, TimetableImport, AlarmSettings, DevicesSettings, …)
├─ src-tauri/              Windows shell (Rust: HTTP + cookie jar, Credential Manager, IMAP, files, webcal feed)
├─ android/  ios/          Capacitor projects (generated, customised: permissions, icons, version)
├─ capacitor.config.ts
└─ .github/workflows/mobile.yml   CI: Android .apk + iOS .ipa
```

## Build-Anleitung

Prerequisites (no admin rights needed): Node.js LTS via `fnm`, for Windows additionally the GNU Rust toolchain + WinLibs gcc:
```powershell
winget install --id Schniz.fnm -e; fnm install --lts
winget install --id Rustlang.Rustup -e; rustup default stable-x86_64-pc-windows-gnu
winget install --id BrechtSanders.WinLibs.POSIX.UCRT -e
```
In every new PowerShell: `fnm env --use-on-cd | Out-String | Invoke-Expression`, then once `npm ci`.

### Server + Web/PWA
```powershell
npm run web            # build + start on http://127.0.0.1:8787
```
Configuration in `.env` (optional): `HOST`, `PORT`, `MOODLE_CALENDAR_URL`. For phones and other devices the server must be reachable over **HTTPS** (reverse proxy such as Caddy/nginx, or a tunnel), and set `HOST=0.0.0.0`. Data lives in `proxy/data/` (sync state per account, calendar feeds).

### Windows (.exe)
```powershell
npm run tauri build -- --bundles nsis
```
→ `src-tauri\target\release\unimanager.exe` (portable) and `src-tauri\target\release\bundle\nsis\UniManager_2.0.0_x64-setup.exe`.

### Android (.apk)
Locally (needs Android Studio or SDK + JDK 21, `ANDROID_HOME` set):
```powershell
npm run cap:sync
cd android; .\gradlew.bat assembleDebug
```
→ `android\app\build\outputs\apk\debug\app-debug.apk`. Without a local SDK: run the GitHub workflow **Mobile builds** (Actions › Run workflow) and download the artifact `UniManager-android`.

### iOS (.ipa)
Needs macOS + Xcode – either on a Mac (`npm run cap:sync`, `npx cap open ios`, then Product › Archive) or via the GitHub workflow (`macos-15` runner):
- without secrets → `UniManager-unsigned.ipa` (install with AltStore/Sideloadly, which re-sign it),
- with `IOS_CERTIFICATE_P12_BASE64`, `IOS_CERTIFICATE_PASSWORD`, `IOS_PROVISION_PROFILE_BASE64`, `IOS_TEAM_ID` → signed `UniManager.ipa`.

Set the repository variable `UNIMANAGER_SERVER=https://…` so the mobile apps use your server for device sync and IMAP by default.

### Tests
```powershell
npm test
```

## Behaviour

- **First launch:** login → timetable (.ics link or file, optional course filter) → personal Moodle calendar URL (optional) → lecture alarm (optional). Credentials stay on the device (Windows Credential Manager, otherwise AES-GCM with a non-extractable key). The app logs in automatically afterwards and shows the cached timetable immediately (offline too).
- **E-Mail:** *Einstellungen › Synchronisierung › E-Mail-Verbindung testen* checks the Webmail login and inbox, then IMAP, and shows the exact error (e.g. `LGI-0006` = password rejected). Expired OX sessions and invalid secret cookies (`SES-*`, `SVL-*`) trigger one automatic re-login; already downloaded mail bodies are reused.
- **Wecker:** Android – exact alarm on the "Vorlesungs-Wecker" channel (needs "Alarms & reminders" permission on Android 12+), works with the app closed. iOS – local notifications; for a real Clock alarm create the shortcut "UniManager Wecker" (*Wecker erstellen* with the shortcut input as time) and use *In Apple-Wecker übernehmen*. Everywhere – *Wecker als .ics* exports the first lecture of each day with `VALARM` triggers. Desktop/browser timers ring only while UniManager is open.
- **Geräte-Sync:** timetable source, course filter, Moodle calendar URL, alarm rules and preferences follow the account (last change per setting wins). *Einstellungen › Geräte* lists all devices with name, OS and last sync; removing a device invalidates its token, and that device signs itself out at its next sync. The server verifies the HWR login once per device and stores neither the password nor mail content.
- **Logout** removes the device from the account, deletes credentials, cookies, cache and offline files.

The v1 Rust implementation is archived locally in `backups/` (not part of the repository).
