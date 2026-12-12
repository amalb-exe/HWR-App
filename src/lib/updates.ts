// Auto-update via GitHub Releases (repos/<owner>/<repo>/releases/latest), checked at start and
// every 6 h. Windows: download + start the installer (portable .exe: download the new one);
// macOS: open the new .dmg; Android: download the .apk; iOS: release page (sideloaded builds can't
// replace themselves). Web/PWA: the service worker picks up new builds itself (see main.tsx).

import { CAPACITOR_PLATFORM, IS_CAPACITOR, IS_TAURI } from "../core/platform";
import { openUrl } from "./open";

export const APP_VERSION: string = __APP_VERSION__;
export const UPDATE_REPO: string = (import.meta.env.VITE_UPDATE_REPO as string | undefined) || "philipptiendatnguyen/UniManager";
export const CAN_SELF_UPDATE = IS_TAURI || IS_CAPACITOR;

export type InstallKind = "installer" | "portable" | "macos" | "android" | "ios";
interface Asset {
  name: string;
  browser_download_url: string;
}
export interface UpdateInfo {
  version: string;
  page: string;
  notes: string;
  kind: InstallKind;
  asset: { name: string; url: string } | null;
}

/** "2.10.0" > "2.9.1"; suffixes such as "-beta" are ignored. */
export function isNewer(candidate: string, current: string): boolean {
  const parse = (v: string) => v.replace(/^v/i, "").split(/[.+-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0);
  const a = parse(candidate);
  const b = parse(current);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
}

const ASSET_PATTERNS: Record<InstallKind, RegExp[]> = {
  installer: [/-setup\.exe$/i, /\.msi$/i],
  portable: [/portable.*\.exe$/i],
  macos: [/\.dmg$/i],
  android: [/^(?!.*debug).*\.apk$/i, /\.apk$/i],
  ios: [],
};

export function pickAsset(assets: Asset[], kind: InstallKind): Asset | null {
  for (const re of ASSET_PATTERNS[kind]) {
    const hit = assets.find((a) => re.test(a.name));
    if (hit) return hit;
  }
  return null;
}

async function installKind(): Promise<InstallKind> {
  if (IS_CAPACITOR) return CAPACITOR_PLATFORM === "ios" ? "ios" : "android";
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<InstallKind>("install_kind");
}

/** Newer release for this platform, or null (none, offline, rate-limited, web build). */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  if (!CAN_SELF_UPDATE) return null;
  const res = await fetch(`https://api.github.com/repos/${UPDATE_REPO}/releases/latest`, {
    headers: { accept: "application/vnd.github+json" },
    cache: "no-store",
  });
  if (!res.ok) return null;
  const rel = (await res.json()) as { tag_name?: string; html_url?: string; body?: string | null; assets?: Asset[] };
  const version = (rel.tag_name ?? "").replace(/^v/i, "");
  if (!version || !isNewer(version, APP_VERSION)) return null;
  const kind = await installKind();
  const asset = pickAsset(rel.assets ?? [], kind);
  return {
    version,
    page: rel.html_url ?? `https://github.com/${UPDATE_REPO}/releases/latest`,
    notes: rel.body ?? "",
    kind,
    asset: asset ? { name: asset.name, url: asset.browser_download_url } : null,
  };
}

/** Installs (Windows installer, macOS image) or downloads the update; otherwise opens the release page. */
export async function installUpdate(u: UpdateInfo): Promise<void> {
  if (IS_TAURI && u.asset && (u.kind === "installer" || u.kind === "macos")) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("install_update", { url: u.asset.url });
  } else await openUrl(u.asset?.url ?? u.page);
}

/** Version this device ran last time; returns the previous one once after an update. */
export function takeUpdatedFrom(): string | null {
  const prev = localStorage.getItem("app_version");
  localStorage.setItem("app_version", APP_VERSION);
  return prev && prev !== APP_VERSION ? prev : null;
}
