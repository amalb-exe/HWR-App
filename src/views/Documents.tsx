import {
  Archive,
  CheckSquare,
  ChevronDown,
  CloudDownload,
  CloudOff,
  Download,
  Eye,
  File,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  FolderOpen,
  HardDriveDownload,
  Loader2,
  Presentation,
  Search,
  Square,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Badge, Button, Card, EmptyState, Modal, cx, inputClass } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { fileKind, fmtDate, fmtSize } from "../lib/format";
import { openUrl } from "../lib/open";
import { IS_MOBILE } from "../lib/platform";
import { useData } from "../lib/store";
import type { FileItem } from "../core/types";

interface ExportProgress {
  done: number;
  total: number;
}

const KIND_ICON = {
  pdf: FileText,
  image: FileImage,
  slides: Presentation,
  doc: FileText,
  sheet: FileSpreadsheet,
  archive: Archive,
  video: FileVideo,
  other: File,
} as const;

const KIND_COLOR = {
  pdf: "text-red-500",
  image: "text-pink-500",
  slides: "text-orange-500",
  doc: "text-blue-500",
  sheet: "text-green-600",
  archive: "text-amber-600",
  video: "text-purple-500",
  other: "text-slate-400",
} as const;

function FilePreview({
  preview,
  onClose,
  onExport,
  onOpenExternal,
}: {
  preview: { file: FileItem; url: string } | null;
  onClose: () => void;
  onExport: (f: FileItem) => void;
  onOpenExternal: (f: FileItem) => void;
}) {
  if (!preview) return null;
  const { file, url: src } = preview;
  const kind = fileKind(file.filename, file.mimetype);
  return (
    <Modal open wide onClose={onClose} title={<span className="truncate">{file.filename}</span>}>
      <div className="flex h-[70vh] flex-col gap-3">
        {kind === "pdf" ? (
          <iframe src={src} title={file.filename} className="h-full w-full flex-1 rounded-xl border-0 bg-white" />
        ) : kind === "image" ? (
          <div className="flex flex-1 items-center justify-center overflow-auto">
            <img src={src} alt={file.filename} className="max-h-full max-w-full rounded-xl object-contain" />
          </div>
        ) : kind === "video" ? (
          <video src={src} controls className="h-full w-full flex-1 rounded-xl bg-black" />
        ) : (
          <EmptyState
            icon={<Eye className="h-8 w-8" />}
            title="Keine integrierte Vorschau für dieses Format"
            text={IS_MOBILE ? "Exportiere die Datei, um sie in einer anderen App zu öffnen." : "Öffne die Datei mit der passenden Anwendung."}
          />
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {!IS_MOBILE && (
            <Button onClick={() => onOpenExternal(file)}>
              <FolderOpen className="h-4 w-4" />
              {api.isNative ? "Mit Standard-App öffnen" : "In neuem Tab öffnen"}
            </Button>
          )}
          <Button variant="primary" onClick={() => onExport(file)}>
            <Download className="h-4 w-4" />
            Exportieren
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export default function Documents() {
  const { files, replaceFile, showToast } = useData();
  const [query, setQuery] = useState("");
  const [course, setCourse] = useState<number | "all">("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<{ file: FileItem; url: string } | null>(null);
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);

  // Object URLs of previews must be released again.
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview.url);
  }, [preview]);

  const courses = useMemo(() => {
    const map = new Map<number, string>();
    for (const f of files) map.set(f.courseId, f.courseName);
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1], "de"));
  }, [files]);

  const filtered = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return files.filter((f) => {
      if (course !== "all" && f.courseId !== course) return false;
      if (terms.length === 0) return true;
      const hay = `${f.filename} ${f.moduleName} ${f.section} ${f.courseName}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }, [files, query, course]);

  const grouped = useMemo(() => {
    const byCourse = new Map<number, { name: string; sections: Map<string, FileItem[]> }>();
    for (const f of filtered) {
      const c = byCourse.get(f.courseId) ?? { name: f.courseName, sections: new Map() };
      const list = c.sections.get(f.section) ?? [];
      list.push(f);
      c.sections.set(f.section, list);
      byCourse.set(f.courseId, c);
    }
    return [...byCourse.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name, "de"));
  }, [filtered]);

  const setBusyFor = (id: string, on: boolean) =>
    setBusy((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  /** Runs a file action with a spinner; caches the file first if needed and updates the list. */
  async function withFile<T>(f: FileItem, action: () => Promise<T>): Promise<T | undefined> {
    setBusyFor(f.id, true);
    try {
      return await action();
    } catch (e) {
      showToast(errorMessage(e));
      return undefined;
    } finally {
      setBusyFor(f.id, false);
      if (!f.cachedTs) api.files().then((all) => all.filter((x) => x.id === f.id).forEach(replaceFile));
    }
  }

  const openPreview = (f: FileItem) =>
    withFile(f, async () => {
      const p = await api.fileObjectUrl(f.id);
      setPreview(p);
    });

  const makeOffline = (f: FileItem) =>
    withFile(f, async () => {
      replaceFile(await api.downloadFile(f.id));
      showToast(`„${f.filename}“ ist offline verfügbar`);
    });

  const removeOffline = (f: FileItem) =>
    withFile(f, async () => {
      await api.removeOffline(f.id);
      replaceFile({ ...f, cachedTs: null });
    });

  const exportSingle = (f: FileItem) =>
    withFile(f, async () => {
      const result = await api.exportFile(f.id);
      if (result) showToast(result.message);
    });

  const openExternal = (f: FileItem) => withFile(f, () => api.openWithSystem(f.id));

  async function exportZip(ids: string[], name: string) {
    if (ids.length === 0) return;
    try {
      setExportProgress({ done: 0, total: ids.length });
      const { result, failed } = await api.exportZip(ids, name, (done, total) => setExportProgress({ done, total }));
      if (result) {
        showToast(result.message + (failed.length > 0 ? ` (${failed.length} Datei(en) übersprungen)` : ""));
        setSelected(new Set());
      }
    } catch (e) {
      showToast(errorMessage(e));
    } finally {
      setExportProgress(null);
      api.files().then((all) => all.forEach(replaceFile));
    }
  }

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  if (files.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={<FolderOpen className="h-8 w-8" />}
          title="Noch keine Dokumente"
          text="Nach der ersten Synchronisierung erscheinen hier alle Dateien deiner Moodle-Kurse."
        />
      </Card>
    );
  }

  return (
    <div className="animate-fade-up">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            className={cx(inputClass, "pl-9")}
            placeholder={`${files.length} Dateien durchsuchen`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select
          className={cx(inputClass, "sm:w-72")}
          value={course}
          onChange={(e) => setCourse(e.target.value === "all" ? "all" : Number(e.target.value))}
        >
          <option value="all">Alle Kurse</option>
          {courses.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </div>

      {(selected.size > 0 || exportProgress) && (
        <div className="glass-strong sticky top-0 z-20 mt-3 flex flex-wrap items-center gap-2 rounded-2xl px-4 py-2.5 shadow-sm">
          {exportProgress ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span className="text-sm">
                Exportiere {exportProgress.done}/{exportProgress.total} …
              </span>
            </>
          ) : (
            <>
              <span className="text-sm font-medium">{selected.size} ausgewählt</span>
              <div className="flex-1" />
              <Button variant="ghost" onClick={() => setSelected(new Set())}>
                Auswahl aufheben
              </Button>
              <Button variant="primary" onClick={() => exportZip([...selected], "HWR-Dokumente")}>
                <Archive className="h-4 w-4" />
                Als ZIP exportieren
              </Button>
            </>
          )}
        </div>
      )}

      {grouped.length === 0 && (
        <Card className="mt-4">
          <EmptyState icon={<Search className="h-8 w-8" />} title="Keine Treffer" text="Versuche einen anderen Suchbegriff." />
        </Card>
      )}

      <div className="mt-4 space-y-4">
        {grouped.map(([courseId, c]) => {
          const ids = [...c.sections.values()].flat().map((f) => f.id);
          const isCollapsed = collapsed.has(courseId);
          const allSelected = ids.every((id) => selected.has(id));
          return (
            <Card key={courseId} className="overflow-hidden">
              <div className="flex items-center gap-2 px-4 py-3">
                <button
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  onClick={() =>
                    setCollapsed((prev) => {
                      const next = new Set(prev);
                      if (next.has(courseId)) next.delete(courseId);
                      else next.add(courseId);
                      return next;
                    })
                  }
                >
                  <ChevronDown className={cx("h-4 w-4 shrink-0 transition", isCollapsed && "-rotate-90")} />
                  <span className="truncate font-semibold">{c.name}</span>
                  <Badge tone="slate">{ids.length}</Badge>
                </button>
                <button
                  title={allSelected ? "Auswahl aufheben" : "Alle auswählen"}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-900/5 dark:hover:bg-white/10"
                  onClick={() =>
                    setSelected((prev) => {
                      const next = new Set(prev);
                      ids.forEach((id) => (allSelected ? next.delete(id) : next.add(id)));
                      return next;
                    })
                  }
                >
                  {allSelected ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4" />}
                </button>
                <Button variant="ghost" onClick={() => exportZip(ids, c.name)} disabled={!!exportProgress}>
                  <Archive className="h-4 w-4" />
                  <span className="hidden sm:inline">Kurs als ZIP</span>
                </Button>
              </div>
              {!isCollapsed &&
                [...c.sections.entries()].map(([section, items]) => (
                  <div key={section} className="border-t border-slate-900/5 dark:border-white/5">
                    <div className="px-4 pb-1 pt-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-neutral-400">
                      {section}
                    </div>
                    {items.map((f) => {
                      const kind = fileKind(f.filename, f.mimetype);
                      const Icon = KIND_ICON[kind];
                      const isBusy = busy.has(f.id);
                      return (
                        <div key={f.id} className="flex items-center gap-3 px-4 py-2 hover:bg-slate-900/[0.03] dark:hover:bg-white/5">
                          <button onClick={() => toggle(f.id)} className="text-slate-400" aria-label="Auswählen">
                            {selected.has(f.id) ? <CheckSquare className="h-4 w-4 text-blue-600" /> : <Square className="h-4 w-4" />}
                          </button>
                          <Icon className={cx("h-5 w-5 shrink-0", KIND_COLOR[kind])} />
                          <button className="min-w-0 flex-1 text-left" onClick={() => openPreview(f)}>
                            <div className="truncate text-sm font-medium">{f.filename}</div>
                            <div className="flex items-center gap-2 truncate text-xs text-slate-500 dark:text-neutral-400">
                              {f.moduleName !== f.filename && <span className="truncate">{f.moduleName}</span>}
                              {f.size > 0 && <span>{fmtSize(f.size)}</span>}
                              {f.timeModified > 0 && <span>{fmtDate(f.timeModified)}</span>}
                              {f.cachedTs && (
                                <span className="flex items-center gap-0.5 text-green-600">
                                  <HardDriveDownload className="h-3 w-3" /> offline
                                </span>
                              )}
                            </div>
                          </button>
                          {isBusy ? (
                            <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
                          ) : (
                            <div className="flex shrink-0 items-center">
                              <button title="Vorschau" onClick={() => openPreview(f)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-900/5 dark:hover:bg-white/10">
                                <Eye className="h-4 w-4" />
                              </button>
                              {f.cachedTs ? (
                                <button title="Offline-Kopie entfernen" onClick={() => removeOffline(f)} className="rounded-lg p-1.5 text-green-600 hover:bg-slate-900/5 dark:hover:bg-white/10">
                                  <CloudOff className="h-4 w-4" />
                                </button>
                              ) : (
                                <button title="Offline speichern" onClick={() => makeOffline(f)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-900/5 dark:hover:bg-white/10">
                                  <CloudDownload className="h-4 w-4" />
                                </button>
                              )}
                              <button title="Exportieren" onClick={() => exportSingle(f)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-900/5 dark:hover:bg-white/10">
                                <Download className="h-4 w-4" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ))}
            </Card>
          );
        })}
      </div>

      <FilePreview preview={preview} onClose={() => setPreview(null)} onExport={exportSingle} onOpenExternal={openExternal} />
      <div className="mt-6 text-center text-xs text-slate-400">
        Dateien stammen aus Moodle.{" "}
        <button className="underline" onClick={() => openUrl("https://moodle.hwr-berlin.de/my/courses.php")}>
          Kursübersicht öffnen
        </button>
      </div>
    </div>
  );
}
