import { Lock, QrCode, RotateCcw, Share2, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { renderSVG } from "uqr";
import { decodePatch, describeEdit, hm, matches, newEdit, parseEdits, patchLinks, type EditScope, type LectureEdit } from "../core/lectureEdits";
import type { LectureView } from "../core/types";
import { berlinDateKey, findMeeting, weekdayOfKey } from "../core/util";
import { useData } from "../lib/store";
import { Button, Modal, Segmented, cx, inputClass } from "./ui";

const WD = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

function useEdits() {
  const { settings, updateSetting, reload } = useData();
  const edits = useMemo(() => parseEdits(settings.lecture_edits), [settings.lecture_edits]);
  const save = async (next: LectureEdit[]) => {
    await updateSetting("lecture_edits", JSON.stringify(next));
    await reload();
  };
  return { edits, save };
}

/** Source state of a (possibly edited) view – what edits match against. */
const sourceOf = (l: LectureView): LectureView => (l.manualEdit ? { ...l, ...l.manualEdit.src } : l);

/** Manual override of a lecture (A1) for one date or the weekly series (A2), protected from syncs. */
export function LectureEditor({ lecture, onClose }: { lecture: LectureView | null; onClose: () => void }) {
  return (
    <Modal open={lecture != null} onClose={onClose} title="Termin bearbeiten">
      {lecture && <EditorBody key={lecture.uid} lecture={lecture} onClose={onClose} />}
    </Modal>
  );
}

function EditorBody({ lecture, onClose }: { lecture: LectureView; onClose: () => void }) {
  const { edits, save } = useEdits();
  const { showToast } = useData();
  const src = sourceOf(lecture);
  const init = {
    online: lecture.effectiveOnline,
    url: lecture.meetingLink ?? "",
    code: lecture.accessCode ?? "",
    date: berlinDateKey(lecture.startTs),
    start: hm(lecture.startTs),
    end: hm(lecture.endTs),
    room: lecture.effectiveRoom || lecture.room,
    cancelled: lecture.effectiveCancelled,
  };
  const [f, setF] = useState(init);
  const [scope, setScope] = useState<EditScope>("one");
  const [lock, setLock] = useState(true);
  const [shared, setShared] = useState<LectureEdit | null>(null);
  const set = (patch: Partial<typeof init>) => setF((x) => ({ ...x, ...patch }));
  const slot = `${WD[weekdayOfKey(berlinDateKey(src.startTs))]} ${hm(src.startTs)}`;

  function build(extra: Partial<LectureEdit> = {}): LectureEdit {
    const prev = edits.find((e) => e.scope === scope && matches(src, e) && (scope === "series" ? e.slot === hm(src.startTs) : true));
    const e: LectureEdit = { ...(prev ?? {}), ...newEdit(src, scope, lock), ...(prev ? { id: prev.id } : {}) };
    if (f.online !== init.online || f.url !== init.url || f.code !== init.code) {
      e.online = f.online;
      const found = f.url ? findMeeting(f.url) : null;
      e.meetingUrl = f.online ? (found?.url ?? (f.url.trim() || null)) : null;
      e.accessCode = f.online ? f.code.trim() || found?.accessCode || null : null;
    }
    if (f.start !== init.start) e.start = f.start;
    if (f.end !== init.end) e.end = f.end;
    if (scope === "one" && f.date !== init.date) e.date = f.date;
    if (f.room !== init.room) e.room = f.room.trim();
    if (f.cancelled !== init.cancelled) e.cancelled = f.cancelled;
    return { ...e, ...extra };
  }

  async function commit(e: LectureEdit) {
    if (e.meetingUrl && !/^https:\/\//i.test(e.meetingUrl)) {
      showToast("Meeting-Link muss mit https:// beginnen");
      return;
    }
    await save([...edits.filter((x) => x.id !== e.id), e]);
    showToast(e.deleted ? "Termin entfernt" : "Änderung gespeichert – Syncs überschreiben sie nicht");
    setShared(e);
  }

  async function reset() {
    const ids = new Set(lecture.manualEdit?.ids ?? []);
    await save(edits.filter((e) => !ids.has(e.id)));
    showToast("Auf Sync-Stand zurückgesetzt");
    onClose();
  }

  if (shared) return <ShareBody edit={shared} onClose={onClose} />;

  return (
    <div className="space-y-4 text-sm">
      <div>
        <div className="font-semibold">{lecture.title}</div>
        <div className="text-xs text-slate-500">Sync-Stand: {hm(src.startTs)}–{hm(src.endTs)} · {src.room || "kein Raum"}</div>
      </div>
      <Segmented value={f.online ? "online" : "praesenz"} options={[{ value: "praesenz", label: "Präsenz" }, { value: "online", label: "Online" }]} onChange={(v) => set({ online: v === "online" })} />
      {f.online ? (
        <div className="grid gap-2 sm:grid-cols-[1fr_9rem]">
          <input className={inputClass} placeholder="Teams-/BBB-Link (https://…)" value={f.url} onChange={(e) => set({ url: e.target.value })} />
          <input className={inputClass} placeholder="Zugangscode" value={f.code} onChange={(e) => set({ code: e.target.value })} />
        </div>
      ) : (
        <input className={inputClass} placeholder="Raum, z. B. 6B.2.01" value={f.room} onChange={(e) => set({ room: e.target.value })} />
      )}
      <div className="flex flex-wrap items-center gap-2">
        {scope === "one" && <input type="date" className={cx(inputClass, "w-40")} value={f.date} onChange={(e) => set({ date: e.target.value })} />}
        <input type="time" className={cx(inputClass, "w-28")} value={f.start} onChange={(e) => set({ start: e.target.value })} />–
        <input type="time" className={cx(inputClass, "w-28")} value={f.end} onChange={(e) => set({ end: e.target.value })} />
      </div>
      <label className="flex items-center justify-between gap-3">
        Entfällt
        <input type="checkbox" className="h-5 w-5 accent-red-600" checked={f.cancelled} onChange={(e) => set({ cancelled: e.target.checked })} />
      </label>
      <Segmented
        value={scope}
        options={[
          { value: "one", label: "Nur dieser Termin" },
          { value: "series", label: `Alle zukünftigen (${slot})` },
        ]}
        onChange={setScope}
      />
      <label className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-1.5">
          <Lock className="h-4 w-4" /> Vor Sync schützen
          <span className="text-xs text-slate-500">(sonst gewinnt eine spätere Änderung im Kalender)</span>
        </span>
        <input type="checkbox" className="h-5 w-5 accent-blue-600" checked={lock} onChange={(e) => setLock(e.target.checked)} />
      </label>
      <div className="flex flex-wrap gap-2 pt-1">
        <Button variant="primary" onClick={() => void commit(build())}>
          Speichern
        </Button>
        <Button variant="ghost" onClick={() => window.confirm(scope === "series" ? `Alle zukünftigen Termine (${slot}) ausblenden?` : "Diesen Termin ausblenden?") && void commit(build({ deleted: true }))}>
          <Trash2 className="h-4 w-4" /> Löschen
        </Button>
        {lecture.manualEdit && (
          <Button variant="ghost" onClick={() => void reset()} title={lecture.manualEdit.series ? "Entfernt auch die Serien-Regel" : undefined}>
            <RotateCcw className="h-4 w-4" /> Auf Sync-Stand zurücksetzen{lecture.manualEdit.series && " (Serie)"}
          </Button>
        )}
      </div>
    </div>
  );
}

/** A3: patch as deep link + QR code for classmates. */
function ShareBody({ edit, onClose }: { edit: LectureEdit; onClose: () => void }) {
  const { showToast } = useData();
  const links = patchLinks(edit);
  const link = links.web ?? links.app;
  const svg = useMemo(() => renderSVG(link, { border: 2 }), [link]);
  async function share() {
    const text = `HWR App – Änderung für ${edit.title}: ${describeEdit(edit)}\n${link}`;
    const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
    if (nav.share) return void nav.share({ title: "Kurs-Update", text }).catch(() => undefined);
    await navigator.clipboard?.writeText(text);
    showToast("Link kopiert");
  }
  return (
    <div className="space-y-3 text-sm">
      <p>{describeEdit(edit)}</p>
      <p className="text-xs text-slate-500">Kommilitonen scannen den Code oder öffnen den Link – die Änderung wird mit einem Tipp übernommen.</p>
      <div className="mx-auto w-56 rounded-xl bg-white p-2" dangerouslySetInnerHTML={{ __html: svg }} />
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => void share()}>
          <Share2 className="h-4 w-4" /> Teilen
        </Button>
        <Button variant="ghost" onClick={() => void navigator.clipboard?.writeText(links.code).then(() => showToast("Code kopiert"))}>
          <QrCode className="h-4 w-4" /> Code kopieren
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Fertig
        </Button>
      </div>
    </div>
  );
}

export const PENDING_PATCH_KEY = "hwr-pending-patch";
export const PATCH_EVENT = "hwr-app:patch";

/** 1-tap import of a shared patch (link, QR or pasted code). */
export function PatchImport({ text, onClose }: { text: string | null; onClose: () => void }) {
  const { lectures, showToast } = useData();
  const { edits, save } = useEdits();
  const patch = useMemo(() => (text ? decodePatch(text) : null), [text]);
  const hits = patch ? lectures.filter((l) => matches(sourceOf(l), patch)).length : 0;
  return (
    <Modal open={text != null} onClose={onClose} title="Kurs-Update übernehmen">
      {!patch ? (
        <p className="text-sm">Der Link bzw. Code ist ungültig.</p>
      ) : (
        <div className="space-y-3 text-sm">
          <div className="font-semibold capitalize">{patch.title}</div>
          <p>{describeEdit(patch)}</p>
          <p className="text-xs text-slate-500">{hits ? `Betrifft ${hits} Termin${hits === 1 ? "" : "e"} in deinem Stundenplan.` : "Kein passender Termin in deinem Stundenplan gefunden."}</p>
          <div className="flex gap-2">
            <Button
              variant="primary"
              disabled={!hits}
              onClick={async () => {
                await save([...edits.filter((e) => e.id !== patch.id), patch]);
                showToast("Kurs-Update übernommen");
                onClose();
              }}
            >
              Übernehmen
            </Button>
            <Button variant="ghost" onClick={onClose}>
              Abbrechen
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
