# HWR App – HWR Berlin (FB2)

Offline-first study organizer for **Windows** (Tauri), **Android & iOS** (Capacitor) and the **browser/PWA** – one React 19 + TypeScript code base (`src/core` holds all logic, only the transport differs).

| Module | Source |
| --- | --- |
| Stundenplan | any `.ics` – URL (re-fetched on every sync) or uploaded file; optional course filter for multi-course files |
| E-Mail-Hinweise | Open-Xchange App Suite API `webmail.stud.hwr-berlin.de/appsuite/api` (session + secret cookie, auto re-login), IMAP fallback `mail.stud.hwr-berlin.de:993` (SASL PLAIN, read-only) |
| Aufgaben | Moodle web services / session, plus your personal Moodle calendar export |
| Dokumente | `core_course_get_contents`, fallback course pages |
| Wecker | first lecture of the day − lead time → Android exact alarm, iOS local notification / Shortcuts, `.ics` with `VALARM` |
| Geräte-Sync | `proxy/server.js` `/api/sync/*` – account = HWR login, per-device revocable tokens |
| Postfach | all fetched mails in „Wichtig“/„Unwichtig“: sender and content rules (lecturers from the timetable, Prüfungsamt, deadlines, newsletters, mass mailings) or Claude; TL;DR per mail; manual and per-sender overrides |
| Dokumente nach Themen | automatic (Moodle sections → numbered series → keywords; optional content analysis of PDF/PPTX/DOCX; optional Claude topics) or manual folders and tags with drag & drop |
| Lernplan | per course: exam date, hours per day, study days, focus topics; topics from the documents, manual or by Claude; schedule with revision days; YouTube/Studyflix videos |

## Directory layout

```
HWR-App/
├─ proxy/server.js         HWR App server: HWR relay (web), IMAP, public .ics fetch, multi-device sync, static web app
├─ src/core/               Logic: auth, transport (native | capacitor | web), scrapers, ICS import, alarm, deviceSync, sync
├─ src/lib/                UI-side features: ai (Claude), mailTriage + inbox, docText + docTopics, studyPlan, videos
├─ src/components/ views/  UI (mobile-first; Inbox, Documents, StudyPlan, WeekGrid, TimetableImport, AiSettings, …)
├─ src-tauri/              Windows shell (Rust: HTTP + cookie jar, Credential Manager, IMAP, files, webcal feed)
├─ android/  ios/          Capacitor projects (generated, customised: permissions, icons, version)
├─ capacitor.config.ts
├─ shared/videoSearch.js    keyless YouTube/Studyflix search parsing (server, Windows app and mobile apps)
└─ .github/workflows/builds.yml   CI: tests + Windows .exe + macOS .dmg + Android .apk/.aab + iOS .ipa (release on tag v*)
```

## Your own credentials (BYOK)

Nothing is built in – every user enters their own data, and the app keeps it locally so it never has to be entered again:

| What | Where | Stored |
| --- | --- | --- |
| HWR login | first launch | Windows Credential Manager (desktop), otherwise AES-GCM with a non-extractable key in IndexedDB |
| Timetable (.ics link or file) | first launch / *Einstellungen › Stundenplan* | local settings (synced to your devices if device sync is on) |
| Moodle calendar URL | first launch / *Einstellungen › Moodle-Kalender* | local settings |
| AI API key (optional) | first launch / *Einstellungen › KI* | AES-GCM, this device only |
| Moodle token (optional) | first launch / *Einstellungen › Konto* | AES-GCM, this device only |

The repository contains no tokens, keys or personal data; `.env` and `proxy/data/` are git-ignored.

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
Configuration in `.env` (optional, see `.env.example`): `HOST`, `PORT`, `ANTHROPIC_API_KEY`, `AI_DAILY_LIMIT`. For phones and other devices the server must be reachable over **HTTPS** (reverse proxy such as Caddy/nginx, or a tunnel), and set `HOST=0.0.0.0`. Data lives in `proxy/data/` (sync state per account, calendar feeds).

### Windows (.exe)
```powershell
npm run tauri build -- --bundles nsis
```
→ `src-tauri\target\release\hwr-app.exe` (portable) and `src-tauri\target\release\bundle\nsis\HWR App_2.1.0_x64-setup.exe`.

Standalone Windows updater (no Rust/Node SDK needed, compiles with the built-in .NET Framework `csc.exe`):
```cmd
updater\build.bat
```
→ `updater\HWR-App-Updater.exe` (updates the installed or portable `hwr-app.exe` directly via the release's portable binary, without downloading `-setup.exe`; supports `--check`, `--silent`, `--auto`, `--target <path>`, `--no-launch`).

### Android (.apk)
Locally (needs Android Studio or SDK + JDK 21, `ANDROID_HOME` set):
```powershell
npm run cap:sync
cd android; .\gradlew.bat assembleDebug
```
→ `android\app\build\outputs\apk\debug\app-debug.apk`. Without a local SDK use the GitHub build (below).

### iOS (.ipa)
Needs macOS + Xcode – either on a Mac (`npm run cap:sync`, `npx cap open ios`, then Product › Archive) or via the GitHub workflow (`macos-15` runner):
- without secrets → `HWR-App-unsigned.ipa` (install with AltStore/Sideloadly, which re-sign it),
- with `IOS_CERTIFICATE_P12_BASE64`, `IOS_CERTIFICATE_PASSWORD`, `IOS_PROVISION_PROFILE_BASE64`, `IOS_TEAM_ID` → signed `HWR-App.ipa`.

Set the repository variable `HWR_APP_SERVER=https://…` so the mobile apps use your server for device sync and IMAP by default.

### KI einrichten (optional)
The AI features support **Google Gemini** (`gemini-4-hydrogen`, `gemini-4-neon`, `gemini-4-carbon`, `gemini-3.5-flash-lite` via the Gemini Interactions v1 API), **Anthropic Claude** (`claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`), **OpenAI** (`gpt-4.1-mini`, `gpt-4.1`, `gpt-4o`, `o4-mini`), and **any OpenAI-compatible API** (OpenRouter, Groq, Mistral, DeepSeek, xAI, local Ollama). Without AI, the built-in rules keep working.
- **Via the HWR App server** (recommended for shared Claude access): on the server machine run `ant auth login` (Claude Console sign-in) or put `ANTHROPIC_API_KEY=…` into `.env`; restart the server. In the app: *Einstellungen › Geräte* (device sync on) and *Einstellungen › KI › Über Server*. Optional `AI_DAILY_LIMIT` per account (default 300).
- **Own key on the device:** *Einstellungen › KI › Eigener Schlüssel* – paste a Gemini (`AIza…`), Claude (`sk-ant-…`), OpenAI (`sk-…`), or OpenAI-compatible key (auto-detected by prefix, stored AES-GCM-encrypted on that device only).

Content (mails, titles/headings/excerpts of documents) is sent to the configured AI provider only when an AI function runs or automatic mail triage is switched on.

### 24/7 device sync (free)
Deploy `sync-worker/` to Cloudflare Workers + D1 (see `sync-worker/README.md`) and enter its URL under *Einstellungen › Geräte*. Devices then stay in sync without a running PC: automatically at start, after changes, every 5 min and when back online; offline changes are sent later, the newest change per setting wins.

### Builds on GitHub (all platforms)
Every push to `main` runs `.github/workflows/builds.yml`: tests, then Windows (`HWR-App-windows`: setup + portable `.exe` + `HWR-App-Updater.exe`), macOS (`HWR-App-macos`: universal `.dmg` + zipped `.app`, ad-hoc signed – first start via right-click › Öffnen), Android (`HWR-App-android`: debug `.apk`; with keystore secrets a signed `.apk` + `.aab`) and iOS (`HWR-App-ios`: unsigned `.ipa`, signed with certificate secrets). Download them under *Actions › Builds › Artifacts*. A tag publishes them as a release:
```powershell
git tag v2.1.0
git push origin v2.1.0
```
**Auto-update:** the apps check `releases/latest` of this repository at start and every 6 h (Settings › Über die HWR App › Nach Updates suchen). Windows downloads and starts the installer (portable: downloads the new `.exe`), macOS opens the new `.dmg`, Android downloads the `.apk`, iOS opens the release page; the web/PWA build reloads itself when the server serves a new version. Another repository: `VITE_UPDATE_REPO=owner/repo` at build time. Android updates install over the old version only when every build is signed with the same key – set the keystore secrets (debug builds of different CI runs have different keys).

### Tests
```powershell
npm test
```

## Behaviour

- **First launch:** login → timetable (.ics link or file, optional course filter) → personal Moodle calendar URL (optional) → own Claude API key and Moodle token (optional) → lecture alarm (optional). Credentials stay on the device (Windows Credential Manager, otherwise AES-GCM with a non-extractable key). The app logs in automatically afterwards and shows the cached timetable immediately (offline too).
- **E-Mail:** *Einstellungen › Synchronisierung › E-Mail-Verbindung testen* checks the Webmail login and inbox, then IMAP, and shows the exact error (e.g. `LGI-0006` = password rejected). Expired OX sessions and invalid secret cookies (`SES-*`, `SVL-*`) trigger one automatic re-login; already downloaded mail bodies are reused.
- **Wecker:** Android – exact alarm on the "Vorlesungs-Wecker" channel (needs "Alarms & reminders" permission on Android 12+), works with the app closed. iOS – local notifications; for a real Clock alarm create the shortcut "HWR App Wecker" (*Wecker erstellen* with the shortcut input as time) and use *In Apple-Wecker übernehmen*. Everywhere – *Wecker als .ics* exports the first lecture of each day with `VALARM` triggers. Desktop/browser timers ring only while HWR App is open.
- **Geräte-Sync:** timetable source, course filter, Moodle calendar URL, alarm rules and preferences follow the account (last change per setting wins). *Einstellungen › Geräte* lists all devices with name, OS and last sync; removing a device invalidates its token, and that device signs itself out at its next sync. The server verifies the HWR login once per device and stores neither the password nor mail content.
- **Postfach:** rules run instantly and offline; with AI, Claude classifies batches of new or changed mails and writes 2–3 bullet points (results cached locally, optionally right after every sync). Moving a mail or setting „immer wichtig/unwichtig“ for a sender always wins and syncs to your other devices.
- **Dokumente:** *Inhalte analysieren* downloads the course files (kept offline) and extracts titles, headings and page counts locally (pdf.js, Open XML). *Als Ordner übernehmen* turns the automatic topics into editable folders.
- **Lernplan:** open topics are spread over the study days (focus topics +50 %), shortened with a warning if time is short; the last days before the exam are for revision. Videos without any API key: concrete YouTube and Studyflix videos read from their public search pages (Windows app and mobile apps directly, browser via the HWR App server), search links always, optionally Claude web search restricted to youtube.com/studyflix.de. Export as `.ics`.
- **Logout** removes the device from the account, deletes credentials, cookies, cache and offline files.

The v1 Rust implementation is archived locally in `backups/` (not part of the repository).
