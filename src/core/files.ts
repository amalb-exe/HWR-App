// Offline file cache (IndexedDB blobs), ZIP export (JSZip) and saving to disk
// (Tauri: dialog/Documents via Rust; browser: download).

import { invoke } from "@tauri-apps/api/core";
import JSZip from "jszip";
import { db } from "./db";
import { IS_CAPACITOR, IS_TAURI, nativePlatform } from "./platform";
import { authorizedFileUrl, findEmbeddedFile, invalidateWsToken } from "./scrapers/moodle";
import { session, type Download } from "./session";
import type { FileItem } from "./types";
import { collapse, extension, mimeFromFilename, sanitizeFilename } from "./util";

function pickFilename(file: FileItem, serverName: string | null): string {
  if (serverName && file.access === "web" && extension(serverName)) return serverName;
  if (serverName && !extension(file.filename)) {
    const ext = extension(serverName);
    return ext ? `${file.filename}.${ext}` : file.filename;
  }
  return file.filename;
}

/** Downloads the file into the offline cache if needed and returns the record + blob. */
export async function ensureCached(id: string): Promise<{ file: FileItem; blob: Blob }> {
  const file = await db.files.get(id);
  if (!file) throw new Error("Datei nicht gefunden – bitte neu synchronisieren.");
  const cached = await db.blobs.get(id);
  if (cached) return { file, blob: cached.data };

  const { url, token } = await authorizedFileUrl(file);
  let dl: Download = await session.download(url, !token);

  if (dl.contentType === "application/json") {
    const text = new TextDecoder().decode(dl.data);
    if (text.includes('"error"') || text.includes('"exception"')) {
      invalidateWsToken();
      throw new Error(`Download abgelehnt: ${collapse(text).slice(0, 200)}`);
    }
  }
  if (dl.contentType === "text/html" && extension(file.filename) !== "html") {
    const real = findEmbeddedFile(new TextDecoder().decode(dl.data), dl.finalUrl);
    if (!real) throw new Error("Für diese Aktivität gibt es keine herunterladbare Datei – bitte in Moodle öffnen.");
    dl = await session.download(real);
  }

  const filename = pickFilename(file, dl.filename);
  const mimetype = !dl.contentType || dl.contentType === "application/octet-stream" ? mimeFromFilename(filename) : dl.contentType;
  const blob = new Blob([dl.data], { type: mimetype });
  const updated: FileItem = { ...file, filename, mimetype, size: dl.data.byteLength, cachedTs: Math.floor(Date.now() / 1000) };
  await db.transaction("rw", db.files, db.blobs, async () => {
    await db.blobs.put({ id, data: blob, savedTs: updated.cachedTs! });
    await db.files.put(updated);
  });
  return { file: updated, blob };
}

export async function removeCached(id: string): Promise<void> {
  await db.transaction("rw", db.files, db.blobs, async () => {
    await db.blobs.delete(id);
    const f = await db.files.get(id);
    if (f) await db.files.put({ ...f, cachedTs: null });
  });
}

export async function buildZip(
  ids: string[],
  onProgress: (done: number, total: number) => void,
): Promise<{ blob: Blob; failed: string[] }> {
  const zip = new JSZip();
  const used = new Set<string>();
  const failed: string[] = [];
  for (const [i, id] of ids.entries()) {
    onProgress(i, ids.length);
    try {
      const { file, blob } = await ensureCached(id);
      const base = `${sanitizeFilename(file.courseName).slice(0, 80)}/${sanitizeFilename(file.section).slice(0, 80)}/${sanitizeFilename(file.filename)}`;
      let name = base;
      for (let n = 2; used.has(name.toLowerCase()); n++) {
        const dot = base.lastIndexOf(".");
        name = dot > base.lastIndexOf("/") ? `${base.slice(0, dot)} (${n})${base.slice(dot)}` : `${base} (${n})`;
      }
      used.add(name.toLowerCase());
      zip.file(name, blob);
    } catch (e) {
      failed.push(`${id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  onProgress(ids.length, ids.length);
  if (Object.keys(zip.files).length === 0) throw new Error("Keine der ausgewählten Dateien konnte geladen werden.");
  const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
  return { blob, failed };
}

export interface SaveResult {
  /** Path on disk (Tauri) or null (browser download). */
  path: string | null;
  message: string;
}

/**
 * Saves a blob:
 * - Windows: native "Speichern unter" dialog → written by Rust
 * - iOS app: Documents folder (visible in Dateien › HWR App)
 * - Browser: regular download
 * Returns null when the user cancelled the dialog.
 */
export async function saveBlob(blob: Blob, filename: string, filterName?: string): Promise<SaveResult | null> {
  const name = sanitizeFilename(filename);
  if (IS_TAURI) {
    const platform = await nativePlatform();
    let path: string | null = null;
    if (platform !== "ios" && platform !== "android") {
      const { save } = await import("@tauri-apps/plugin-dialog");
      const ext = extension(name);
      path = await save({ defaultPath: name, filters: ext && filterName ? [{ name: filterName, extensions: [ext] }] : undefined });
      if (!path) return null;
    }
    const data = new Uint8Array(await blob.arrayBuffer());
    const saved = await invoke<string>("save_bytes", data, {
      headers: { "x-filename": encodeURIComponent(name), "x-path": path ? encodeURIComponent(path) : "" },
    });
    return { path: saved, message: path ? `Gespeichert: ${saved}` : "In „Dateien › HWR App“ gespeichert" };
  }
  if (IS_CAPACITOR) return shareOnDevice(blob, name);
  const url = URL.createObjectURL(blob);
  // Page-only code path; typed loosely so the service-worker typecheck (WebWorker lib) passes.
  const document = (globalThis as unknown as { document: PageDocument }).document;
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return { path: null, message: `„${name}“ wird heruntergeladen` };
}

/**
 * Saves files one by one (no ZIP): desktop asks once for a folder, the mobile apps write to
 * "Dateien › HWR App › <folder>", the browser starts one download per file.
 */
export async function saveEach(
  ids: string[],
  folder: string,
  onProgress: (done: number, total: number) => void,
): Promise<{ saved: number; failed: string[]; where: string } | null> {
  let dir: string | null = null;
  const desktop = IS_TAURI && !["ios", "android"].includes((await nativePlatform()) ?? "");
  if (desktop) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({ directory: true, title: `Zielordner für ${ids.length} Datei(en)` });
    if (!picked || Array.isArray(picked)) return null;
    dir = picked;
  }
  const failed: string[] = [];
  let saved = 0;
  for (const [i, id] of ids.entries()) {
    onProgress(i, ids.length);
    try {
      const { file, blob } = await ensureCached(id);
      const name = sanitizeFilename(file.filename);
      if (dir) {
        const sep = dir.includes("\\") ? "\\" : "/";
        await invoke<string>("save_bytes", new Uint8Array(await blob.arrayBuffer()), {
          headers: { "x-filename": encodeURIComponent(name), "x-path": encodeURIComponent(`${dir}${sep}${name}`) },
        });
      } else if (IS_CAPACITOR) {
        const { Directory, Filesystem } = await import("@capacitor/filesystem");
        await Filesystem.writeFile({
          path: `HWR App/${sanitizeFilename(folder).slice(0, 80)}/${name}`,
          data: await blobToBase64(blob),
          directory: Directory.Documents,
          recursive: true,
        });
      } else {
        await saveBlob(blob, name);
        await new Promise((r) => setTimeout(r, 400)); // browsers drop downloads started too quickly
      }
      saved++;
    } catch {
      failed.push(id);
    }
  }
  onProgress(ids.length, ids.length);
  return { saved, failed, where: dir ?? (IS_CAPACITOR ? `Dateien › HWR App › ${folder}` : "Downloads") };
}

interface PageAnchor {
  href: string;
  download: string;
  rel: string;
  click(): void;
  remove(): void;
}
interface PageDocument {
  createElement(tag: "a"): PageAnchor;
  body: { appendChild(n: PageAnchor): void };
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Android / iOS app: writes the file to the cache and opens the system share sheet (save to Files, open in Calendar, …). */
async function shareOnDevice(blob: Blob, name: string): Promise<SaveResult | null> {
  const { Directory, Filesystem } = await import("@capacitor/filesystem");
  const { Share } = await import("@capacitor/share");
  const written = await Filesystem.writeFile({ path: name, data: await blobToBase64(blob), directory: Directory.Cache });
  try {
    await Share.share({ title: name, files: [written.uri], dialogTitle: `„${name}“ teilen oder speichern` });
  } catch (e) {
    // Closing the share sheet counts as cancel.
    if (/cancel/i.test(String(e))) return null;
    throw e;
  }
  return { path: written.uri, message: `„${name}“ bereitgestellt` };
}

/** Desktop app: opens the cached file with the system's default application. */
export async function openWithSystem(id: string): Promise<void> {
  const { file, blob } = await ensureCached(id);
  if (IS_CAPACITOR) {
    await shareOnDevice(blob, sanitizeFilename(file.filename));
    return;
  }
  if (!IS_TAURI) {
    (globalThis as unknown as { open: (u: string, t: string, f: string) => void }).open(URL.createObjectURL(blob), "_blank", "noopener");
    return;
  }
  await invoke("open_bytes", new Uint8Array(await blob.arrayBuffer()), {
    headers: { "x-filename": encodeURIComponent(sanitizeFilename(file.filename)) },
  });
}
