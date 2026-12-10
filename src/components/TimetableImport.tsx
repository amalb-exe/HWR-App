import { CheckCircle2, FileUp, Link2, Loader2 } from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import type { IcsAnalysis } from "../core/icsImport";
import { api, errorMessage, type TimetableSource } from "../lib/api";
import { fmtDate } from "../lib/format";
import { Button, Segmented, cx, inputClass } from "./ui";

const MAX_FILE_BYTES = 10 * 1024 * 1024;

/**
 * Universal timetable import: .ics URL (auto-sync on every refresh) or .ics file upload.
 * When the calendar contains several course groups, a filter lets the user keep only theirs.
 */
export default function TimetableImport({
  initial,
  onChange,
}: {
  initial: TimetableSource | null;
  /** Called with a ready-to-save source, or null while nothing valid is selected. */
  onChange: (src: TimetableSource | null) => void;
}) {
  const [mode, setMode] = useState<"url" | "file">(initial && !initial.url ? "file" : "url");
  const [url, setUrl] = useState(initial?.url ?? "");
  const [fileName, setFileName] = useState(initial?.fileName ?? null);
  const [text, setText] = useState<string | null>(initial?.data ?? null);
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(initial?.url ?? null);
  const [label, setLabel] = useState(initial?.label ?? "");
  const [analysis, setAnalysis] = useState<IcsAnalysis | null>(null);
  const [filter, setFilter] = useState<string[]>(initial?.filter ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  // Re-analyse an existing source so the filter shows the current groups.
  useEffect(() => {
    if (!initial) return;
    if (initial.url) void loadUrl(initial.url, initial.filter);
    else if (initial.data) {
      try {
        setAnalysis(api.analyzeIcsText(initial.data));
      } catch (e) {
        setError(errorMessage(e));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!analysis) return onChange(null);
    const multi = analysis.groups.length >= 2;
    const keep = multi ? filter.filter((f) => analysis.groups.some((g) => g.key === f)) : [];
    if (mode === "url" && resolvedUrl) onChange({ url: resolvedUrl, data: null, fileName: null, label: label.trim() || "Stundenplan", filter: keep });
    else if (mode === "file" && text) onChange({ url: null, data: text, fileName, label: label.trim() || fileName || "Stundenplan", filter: keep });
    else onChange(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysis, filter, label, mode, resolvedUrl, text, fileName]);

  async function loadUrl(raw: string, keepFilter?: string[]) {
    setBusy(true);
    setError(null);
    try {
      const r = await api.analyzeIcsUrl(raw);
      setResolvedUrl(r.url);
      setUrl(r.url);
      setAnalysis(r.analysis);
      setLabel((l) => l || r.label);
      setFilter(keepFilter ?? []);
    } catch (e) {
      setAnalysis(null);
      setResolvedUrl(null);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function readFile(file: File) {
    setError(null);
    if (file.size > MAX_FILE_BYTES) return setError("Die Datei ist größer als 10 MB.");
    try {
      const content = await file.text();
      const a = api.analyzeIcsText(content);
      if (a.eventCount === 0) throw new Error("Die Datei enthält keine Termine.");
      setText(content);
      setFileName(file.name);
      setAnalysis(a);
      setLabel(a.calendarName ?? file.name.replace(/\.(ics|ical)$/i, ""));
      setFilter([]);
    } catch (e) {
      setAnalysis(null);
      setText(null);
      setError(`„${file.name}“ ist keine gültige .ics-Datei: ${errorMessage(e)}`);
    }
  }

  function onFile(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) void readFile(f);
    e.target.value = "";
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) void readFile(f);
  }

  function switchMode(m: "url" | "file") {
    setMode(m);
    setAnalysis(null);
    setError(null);
    if (m === "url" && resolvedUrl) void loadUrl(resolvedUrl, filter);
    if (m === "file" && text) setAnalysis(api.analyzeIcsText(text));
  }

  const multi = (analysis?.groups.length ?? 0) >= 2;

  return (
    <div className="space-y-3">
      <Segmented
        value={mode}
        onChange={switchMode}
        options={[
          { value: "url", label: "Link (auto-aktuell)" },
          { value: "file", label: ".ics-Datei" },
        ]}
      />

      {mode === "url" ? (
        <div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              className={inputClass}
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="https://… oder webcal://… (.ics)"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && url.trim()) {
                  e.preventDefault();
                  void loadUrl(url);
                }
              }}
            />
            <Button variant="primary" onClick={() => loadUrl(url)} disabled={!url.trim() || busy} className="shrink-0">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />} Laden
            </Button>
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-neutral-400">
            Funktioniert mit jedem Kalender-Link (HWR-Stundenplan „ICS herunterladen/abonnieren“, Google, Outlook, Rapla …). Wird bei jeder
            Synchronisierung neu geladen.
          </p>
        </div>
      ) : (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cx(
            "flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed px-4 py-6 text-center transition",
            dragging ? "border-blue-500 bg-blue-500/5" : "border-slate-900/15 dark:border-white/15",
          )}
        >
          <FileUp className="h-7 w-7 text-slate-400" />
          <div className="text-sm">{fileName ? <b>{fileName}</b> : ".ics-Datei hierher ziehen oder auswählen"}</div>
          <Button onClick={() => fileInput.current?.click()}>Datei wählen</Button>
          <input ref={fileInput} type="file" accept=".ics,.ical,text/calendar" className="hidden" onChange={onFile} />
          <p className="text-xs text-slate-500 dark:text-neutral-400">Die Datei wird nur lokal gespeichert (und mit deinen Geräten synchronisiert).</p>
        </div>
      )}

      {error && <div className="rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</div>}

      {analysis && (
        <div className="space-y-3 rounded-2xl bg-green-500/10 p-3">
          <div className="flex items-start gap-2 text-sm text-green-900 dark:text-green-200">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <b>{analysis.eventCount} Termine</b>
              {analysis.firstTs != null && analysis.lastTs != null && (
                <>
                  {" "}
                  vom {fmtDate(analysis.firstTs)} bis {fmtDate(analysis.lastTs)}
                </>
              )}
              {multi && ` · ${analysis.groups.length} Kurse/Gruppen erkannt`}
            </div>
          </div>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-neutral-300">Name</span>
            <input className={inputClass} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="z. B. Semester 1 · Kurs B" />
          </label>
          {multi && (
            <div>
              <div className="mb-1 text-xs font-medium text-slate-600 dark:text-neutral-300">
                Nur diese Kurse importieren (optional) – gemeinsame Termine ohne Kursangabe ({analysis.ungrouped}) bleiben immer drin
              </div>
              <div className="flex flex-wrap gap-1.5">
                {analysis.groups.map((g) => {
                  const on = filter.includes(g.key);
                  return (
                    <button
                      type="button"
                      key={g.key}
                      onClick={() => setFilter((f) => (on ? f.filter((x) => x !== g.key) : [...f, g.key]))}
                      className={cx(
                        "rounded-full px-3 py-1.5 text-xs font-medium ring-1 ring-inset transition",
                        on ? "bg-blue-600 text-white ring-blue-600" : "bg-white/70 text-slate-700 ring-slate-900/10 dark:bg-white/5 dark:text-neutral-200 dark:ring-white/10",
                      )}
                    >
                      {g.key} <span className="opacity-60">{g.count}</span>
                    </button>
                  );
                })}
              </div>
              <div className="mt-1 text-xs text-slate-500">{filter.length === 0 ? "Keine Auswahl = alle Kurse." : `${filter.length} ausgewählt.`}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
