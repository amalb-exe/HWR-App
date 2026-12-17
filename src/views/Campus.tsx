import { AlarmClock, Briefcase, DoorOpen, Download, ExternalLink, Loader2, MapPin, Plus, Printer, RefreshCw, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import CampusMap3D from "../components/CampusMap3D";
import { compose } from "../components/MailComposer";
import { Badge, Button, Card, SectionTitle, Segmented, cx, inputClass } from "../components/ui";
import { CAMPUSES, mapsLinks, roomInfo, type CampusId } from "../core/campus";
import { parseDual } from "../core/dualStudy";
import { hm } from "../core/lectureEdits";
import { freeRooms, roomSlots, type RoomSlot } from "../core/samWatch";
import { samFetch } from "../core/scrapers/sam";
import { berlinDateKey, weekdayOfKey } from "../core/util";
import { api, errorMessage } from "../lib/api";
import { fmtDateTime } from "../lib/format";
import { openUrl } from "../lib/open";
import { textPdf } from "../lib/pdfText";
import { balance, fmtMin, monthCsv, monthRows, parseWork, workedMin, type WorkDay } from "../lib/praxis";
import { useNow } from "../lib/platform";
import { useData } from "../lib/store";
import { todayKey } from "../lib/studyPlan";
import { parseDeadlines, refreshSamDeadlines } from "../lib/watchers";

type Tab = "map" | "rooms" | "deadlines" | "print" | "praxis";

const VVZ_KEY = "hwr-vvz-slots";

export default function Campus() {
  const { lectures, showToast } = useData();
  const [tab, setTab] = useState<Tab>("map");
  const [campus, setCampus] = useState<CampusId>("lichtenberg");
  const [busy, setBusy] = useState(false);
  const [focusRoom, setFocusRoom] = useState<string | null>(null);
  const [cache, setCache] = useState<{ ts: number; slots: RoomSlot[] } | null>(() => JSON.parse(localStorage.getItem(VVZ_KEY) ?? "null"));

  async function loadVvz() {
    setBusy(true);
    try {
      const first = await samFetch("/de/vorlesungsverzeichnis.php");
      const pages = [first];
      for (const p of (first.pagination?.pages ?? []).filter((p) => p.href && !p.active).slice(0, 25)) pages.push(await samFetch(p.href!));
      const next = { ts: Date.now() / 1000, slots: roomSlots(pages) };
      localStorage.setItem(VVZ_KEY, JSON.stringify(next));
      setCache(next);
      showToast(next.slots.length ? `${new Set(next.slots.map((s) => s.room)).size} Räume aus ${pages.length} VVZ-Seiten` : "Im Vorlesungsverzeichnis keine Raumzeiten gefunden");
    } catch (e) {
      showToast(`Vorlesungsverzeichnis: ${errorMessage(e)}`);
    } finally {
      setBusy(false);
    }
  }

  const slots = useMemo(() => {
    const own: RoomSlot[] = lectures
      .filter((l) => l.effectiveRoom && !l.online && !l.effectiveCancelled)
      .map((l) => {
        const [h1, m1] = hm(l.startTs).split(":").map(Number);
        const [h2, m2] = hm(l.endTs).split(":").map(Number);
        return { room: l.effectiveRoom, campus: roomInfo(l.effectiveRoom).campus, weekday: weekdayOfKey(berlinDateKey(l.startTs)), from: h1 * 60 + m1, to: h2 * 60 + m2 };
      });
    return [...(cache?.slots ?? []), ...own];
  }, [cache, lectures]);

  return (
    <div className="animate-fade-up space-y-3">
      <Segmented<Tab>
        value={tab}
        onChange={setTab}
        options={[
          { value: "map", label: "3D-Karte" },
          { value: "rooms", label: "Freie Räume" },
          { value: "deadlines", label: "Fristen" },
          { value: "print", label: "Drucken" },
          { value: "praxis", label: "Praxis" },
        ]}
      />
      {tab === "map" && (
        <CampusMap3D
          campus={campus}
          onCampusChange={(c) => {
            setCampus(c);
            setFocusRoom(null);
          }}
          slots={slots}
          lectures={lectures}
          cacheTs={cache?.ts ?? null}
          busy={busy}
          onLoadVvz={loadVvz}
          initialRoomCode={focusRoom}
        />
      )}
      {tab === "rooms" && (
        <Rooms
          campus={campus}
          onCampusChange={setCampus}
          slots={slots}
          cacheTs={cache?.ts ?? null}
          busy={busy}
          onLoad={loadVvz}
          onSelectRoom={(room) => {
            setFocusRoom(room);
            setTab("map");
          }}
        />
      )}
      {tab === "deadlines" && <Deadlines />}
      {tab === "print" && <Print />}
      {tab === "praxis" && <Praxis />}
    </div>
  );
}

// ------------------------------------------------------------------ free rooms

function Rooms({
  campus,
  onCampusChange,
  slots,
  cacheTs,
  busy,
  onLoad,
  onSelectRoom,
}: {
  campus: CampusId;
  onCampusChange: (c: CampusId) => void;
  slots: RoomSlot[];
  cacheTs: number | null;
  busy: boolean;
  onLoad: () => void;
  onSelectRoom: (room: string) => void;
}) {
  const now = useNow(60_000);
  const [h, m] = hm(now).split(":").map(Number);
  const free = freeRooms(slots, weekdayOfKey(berlinDateKey(now)), h * 60 + m, campus);

  return (
    <Card className="space-y-3 p-4">
      <SectionTitle right={<Button variant="ghost" className="px-2 py-1 text-xs" onClick={onLoad} disabled={busy}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} VVZ laden</Button>}>
        Freier Lernraum jetzt
      </SectionTitle>
      <Segmented<CampusId> value={campus} onChange={onCampusChange} options={(Object.keys(CAMPUSES) as CampusId[]).map((c) => ({ value: c, label: CAMPUSES[c].name.replace("Campus ", "") }))} />
      <p className="text-xs text-slate-500">
        Abgleich der Belegung aus dem S.A.M.-Vorlesungsverzeichnis {cacheTs ? `(Stand ${fmtDateTime(cacheTs)})` : "(noch nicht geladen)"} und deinem Stundenplan. Räume ohne Eintrag dort fehlen – vor Ort kurz prüfen.
      </p>
      {free.length === 0 ? (
        <p className="text-sm text-slate-400">{slots.length ? "Gerade kein freier Raum bekannt." : "Erst „VVZ laden“ tippen."}</p>
      ) : (
        <ul className="divide-y divide-slate-900/5 dark:divide-white/5">
          {free.slice(0, 40).map((r) => {
            const info = roomInfo(r.room);
            return (
              <li key={r.room}>
                <button
                  onClick={() => onSelectRoom(r.room)}
                  className="flex w-full items-center gap-2 py-2 text-left text-sm hover:bg-slate-900/[0.03] dark:hover:bg-white/5"
                >
                  <DoorOpen className="h-4 w-4 text-green-400" />
                  <span className="font-medium">{r.room}</span>
                  <span className="text-xs text-slate-400">{[info.house && `Haus ${info.house}`, info.floor].filter(Boolean).join(" · ")}</span>
                  <Badge tone={r.freeMin === null ? "green" : r.freeMin < 30 ? "amber" : "teal"} className="ml-auto">
                    {r.freeMin === null ? "heute frei" : `noch ${r.freeMin} min`}
                  </Badge>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ S.A.M. deadlines

function Deadlines() {
  const { settings, updateSetting, showToast } = useData();
  const store = parseDeadlines(settings.sam_deadlines);
  const [busy, setBusy] = useState(false);
  const [label, setLabel] = useState("");
  const [at, setAt] = useState("");
  const list = [...store.auto, ...store.manual].filter((d) => d.ts > Date.now() / 1000 - 86_400).sort((a, b) => a.ts - b.ts);

  async function refresh() {
    setBusy(true);
    try {
      await updateSetting("sam_deadlines", JSON.stringify(await refreshSamDeadlines(settings.sam_deadlines)));
    } catch (e) {
      showToast(`S.A.M.: ${errorMessage(e)}`);
    } finally {
      setBusy(false);
    }
  }
  const save = (manual: typeof store.manual) => void updateSetting("sam_deadlines", JSON.stringify({ ...store, manual }));

  return (
    <Card className="space-y-3 p-4">
      <SectionTitle right={<Button variant="ghost" className="px-2 py-1 text-xs" onClick={refresh} disabled={busy}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Prüfen</Button>}>
        Anmelde- & Rücktrittsfristen
      </SectionTitle>
      <p className="text-xs text-slate-500">
        Wird alle 6 h aus S.A.M. (Prüfungen, Kursbelegung) gelesen{store.checkedTs ? `, zuletzt ${fmtDateTime(store.checkedTs)}` : ""}. Erinnerung 72 h, 24 h und 6 h vor Ablauf.
      </p>
      {store.open.length > 0 && (
        <div className="rounded-lg bg-red-500/10 p-2 text-sm text-red-800 dark:text-red-200">
          <b>Offene Pflichtmodul-Anmeldungen:</b>
          <ul className="list-disc pl-5">
            {store.open.map((o) => (
              <li key={o}>{o}</li>
            ))}
          </ul>
        </div>
      )}
      <ul className="divide-y divide-slate-900/5 dark:divide-white/5">
        {list.map((d) => {
          const h = (d.ts - Date.now() / 1000) / 3600;
          return (
            <li key={d.id} className="flex items-start gap-2 py-2 text-sm">
              <AlarmClock className={cx("mt-0.5 h-4 w-4 shrink-0", h < 24 ? "text-red-400" : h < 72 ? "text-amber-400" : "text-slate-400")} />
              <div className="min-w-0 flex-1">
                <div>{d.label}</div>
                <div className="text-xs text-slate-400">
                  {fmtDateTime(d.ts)} · {d.source}
                </div>
              </div>
              {d.source === "manuell" && (
                <button aria-label="Frist löschen" onClick={() => save(store.manual.filter((x) => x.id !== d.id))}>
                  <Trash2 className="h-4 w-4 text-slate-500" />
                </button>
              )}
            </li>
          );
        })}
        {list.length === 0 && <li className="py-2 text-sm text-slate-400">Keine Fristen gefunden.</li>}
      </ul>
      <div className="flex flex-wrap gap-2">
        <input className={cx(inputClass, "flex-1")} placeholder="Eigene Frist, z. B. Rücktritt Statistik" value={label} onChange={(e) => setLabel(e.target.value)} />
        <input type="datetime-local" className={cx(inputClass, "w-auto")} value={at} onChange={(e) => setAt(e.target.value)} />
        <Button
          onClick={() => {
            const ts = Math.floor(new Date(at).getTime() / 1000);
            if (!label || !ts) return;
            save([...store.manual, { id: `manuell:${ts}:${label}`, kind: /rücktritt/i.test(label) ? "ruecktritt" : "frist", label, ts, source: "manuell" }]);
            setLabel("");
            setAt("");
          }}
        >
          <Plus className="h-4 w-4" /> Frist
        </Button>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ printing (FollowMe)

/** Student print stations per HWR IT service (it.hwr-berlin.de, FollowMe) – may change, list is editable. */
const DEFAULT_PRINTERS: Array<{ campus: CampusId; place: string }> = [
  { campus: "lichtenberg", place: "Haus 5, Raum 5.4005" },
  { campus: "lichtenberg", place: "Haus 6A, Raum 6A.409" },
  { campus: "lichtenberg", place: "Bibliothek, Haus 6B" },
  { campus: "schoeneberg", place: "Bibliothek, Haus A" },
  { campus: "schoeneberg", place: "Haus B, Raum 1.41" },
  { campus: "schoeneberg", place: "Haus C, 1. OG (BPS)" },
  { campus: "schoeneberg", place: "Haus E, Pförtner (E1.09)" },
];
const FOLLOWME_INFO = "https://it.hwr-berlin.de/servicekatalog/drucken-scannen-digitalisieren/drucken-scannen-kopieren-followme/";

function Print() {
  const { files, settings, updateSetting } = useData();
  const printers: typeof DEFAULT_PRINTERS = settings.printer_locations ? JSON.parse(settings.printer_locations) : DEFAULT_PRINTERS;
  const [place, setPlace] = useState("");
  const [campus, setCampus] = useState<CampusId>("lichtenberg");
  const pdfs = files.filter((f) => /\.pdf$/i.test(f.filename));
  const save = (list: typeof printers) => void updateSetting("printer_locations", JSON.stringify(list));

  async function send(id: string) {
    const { file, blob } = await api.fileObjectUrl(id);
    const stars = JSON.parse(settings.pdf_marks || "{}")[id]?.stars ?? [];
    compose({
      to: settings.print_email ? [settings.print_email] : [],
      subject: file.filename,
      html: stars.length ? `<p>Kernfolien: Seiten ${[...stars].sort((a: number, b: number) => a - b).join(", ")}</p>` : "",
      files: [new File([blob], file.filename, { type: "application/pdf" })],
    });
  }

  return (
    <div className="space-y-3">
      <Card className="space-y-2 p-4">
        <SectionTitle right={<Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => openUrl(FOLLOWME_INFO)}><ExternalLink className="h-3.5 w-3.5" /> HWR-IT</Button>}>FollowMe-Drucker</SectionTitle>
        <p className="text-xs text-slate-500">
          Drucken auf die Warteschlange „HWR FollowMe“, abrufen an jedem FollowMe-Gerät mit der CampusCard (Guthaben, Aufträge 14 Tage gespeichert). Die ServiceCard ist für Mitarbeitende.
        </p>
        {(Object.keys(CAMPUSES) as CampusId[]).map((c) => (
          <div key={c}>
            <div className="mt-2 flex items-center gap-2 text-sm font-medium">
              <MapPin className="h-4 w-4 text-blue-700 dark:text-blue-300" /> {CAMPUSES[c].name}
              <button className="text-xs text-blue-700 dark:text-blue-300" onClick={() => openUrl(mapsLinks(c).google)}>
                Karte
              </button>
            </div>
            <ul className="ml-6 text-sm text-slate-700 dark:text-slate-300">
              {printers.map((p, i) =>
                p.campus === c ? (
                  <li key={i} className="flex items-center gap-2">
                    <Printer className="h-3.5 w-3.5 text-slate-500" /> {p.place}
                    <button aria-label="Standort entfernen" className="ml-auto" onClick={() => save(printers.filter((_, j) => j !== i))}>
                      <Trash2 className="h-3.5 w-3.5 text-slate-600" />
                    </button>
                  </li>
                ) : null,
              )}
            </ul>
          </div>
        ))}
        <div className="flex flex-wrap gap-2 pt-1">
          <select className={cx(inputClass, "w-auto")} value={campus} onChange={(e) => setCampus(e.target.value as CampusId)}>
            {(Object.keys(CAMPUSES) as CampusId[]).map((c) => (
              <option key={c} value={c}>
                {CAMPUSES[c].name}
              </option>
            ))}
          </select>
          <input className={cx(inputClass, "flex-1")} placeholder="Weiterer Standort" value={place} onChange={(e) => setPlace(e.target.value)} />
          <Button onClick={() => place && (save([...printers, { campus, place }]), setPlace(""))}>
            <Plus className="h-4 w-4" />
          </Button>
        </div>
      </Card>
      <Card className="space-y-2 p-4">
        <SectionTitle>Skript drucken</SectionTitle>
        <p className="text-xs text-slate-500">
          Am Laptop im HWR-Netz: Skript öffnen und auf „HWR FollowMe“ drucken. Unterwegs: per E-Mail an eine Druck-Adresse senden (falls du eine nutzt) – markierte Kernfolien stehen als Seitenauswahl in der Mail.
        </p>
        <input className={inputClass} type="email" placeholder="Druck-E-Mail-Adresse (optional)" defaultValue={settings.print_email ?? ""} onBlur={(e) => void updateSetting("print_email", e.target.value.trim())} />
        <select className={inputClass} value="" onChange={(e) => e.target.value && void send(e.target.value)}>
          <option value="">PDF wählen und per Mail senden …</option>
          {pdfs.map((f) => (
            <option key={f.id} value={f.id}>
              {f.courseName} – {f.filename}
            </option>
          ))}
        </select>
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ practice phase hub

function Praxis() {
  const { settings, updateSetting, showToast } = useData();
  const log = parseWork(settings.work_log);
  const target = Number(settings.work_target) || 8;
  const [day, setDay] = useState(todayKey());
  const [month, setMonth] = useState(todayKey().slice(0, 7));
  const cur: WorkDay = log[day] ?? { start: "08:00", end: "16:30", pause: 30, note: "" };
  const dual = parseDual(settings.dual_mode);
  const upcoming = dual.deadlines.filter((d) => d.date >= todayKey()).sort((a, b) => a.date.localeCompare(b.date));
  const setDayEntry = (d: WorkDay | null) => {
    const next = { ...log };
    if (d) next[day] = d;
    else delete next[day];
    void updateSetting("work_log", JSON.stringify(next));
  };

  async function exportPdf() {
    const rows = monthRows(log, month);
    const lines = ["Datum       Beginn  Ende   Pause  Stunden  Tätigkeit", "-".repeat(92), ...rows.map((r) => `${r[0].padEnd(11)} ${r[1].padEnd(7)} ${r[2].padEnd(6)} ${r[3].padStart(5)}  ${r[4].padStart(7)}  ${r[5]}`.slice(0, 110)), "-".repeat(92), `Summe: ${fmtMin(rows.reduce((s, r) => s + workedMin(log[r[0].split(".").reverse().join("-")]), 0))} h · Saldo (Soll ${target} h/Tag): ${fmtMin(balance(log, target, month))} h`, "", "", "Unterschrift Studierende/r: ____________________     Unterschrift Betrieb: ____________________"];
    const res = await api.saveBlobFile(textPdf(`Tätigkeitsnachweis ${month.split("-").reverse().join("/")}`, lines), `Taetigkeitsnachweis-${month}.pdf`);
    if (res) showToast("Tätigkeitsnachweis gespeichert");
  }

  return (
    <div className="space-y-3">
      <Card className="space-y-3 p-4">
        <SectionTitle>Arbeitszeit</SectionTitle>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          <input type="date" className={inputClass} value={day} onChange={(e) => setDay(e.target.value)} />
          <input type="time" className={inputClass} value={cur.start} onChange={(e) => setDayEntry({ ...cur, start: e.target.value })} />
          <input type="time" className={inputClass} value={cur.end} onChange={(e) => setDayEntry({ ...cur, end: e.target.value })} />
          <input type="number" min={0} className={inputClass} value={cur.pause} onChange={(e) => setDayEntry({ ...cur, pause: Number(e.target.value) || 0 })} title="Pause in Minuten" />
          <div className="flex items-center text-sm">= {fmtMin(workedMin(cur))} h</div>
        </div>
        <input className={inputClass} placeholder="Tätigkeit (für den Nachweis)" value={cur.note} onChange={(e) => setDayEntry({ ...cur, note: e.target.value })} />
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge tone={balance(log, target) >= 0 ? "green" : "amber"}>Gleitzeit-Saldo {fmtMin(balance(log, target))} h</Badge>
          <label className="flex items-center gap-1 whitespace-nowrap text-xs text-slate-400">
            Soll/Tag <input type="number" step={0.5} className={cx(inputClass, "w-20")} defaultValue={target} onBlur={(e) => void updateSetting("work_target", e.target.value)} /> h
          </label>
          {log[day] && (
            <Button variant="ghost" className="ml-auto px-2 py-1 text-xs" onClick={() => setDayEntry(null)}>
              <Trash2 className="h-3.5 w-3.5" /> Tag löschen
            </Button>
          )}
        </div>
      </Card>
      <Card className="space-y-2 p-4">
        <SectionTitle>Monatlicher Tätigkeitsnachweis</SectionTitle>
        <div className="flex flex-wrap gap-2">
          <input type="month" className={cx(inputClass, "w-auto")} value={month} onChange={(e) => setMonth(e.target.value)} />
          <Button onClick={() => void exportPdf()}>
            <Download className="h-4 w-4" /> PDF
          </Button>
          <Button onClick={() => void api.saveText(monthCsv(log, month), `Taetigkeitsnachweis-${month}.csv`, "text/csv")}>
            <Download className="h-4 w-4" /> CSV
          </Button>
        </div>
        <p className="text-xs text-slate-500">
          {monthRows(log, month).length} Tage erfasst · Saldo im Monat {fmtMin(balance(log, target, month))} h
        </p>
      </Card>
      <Card className="space-y-2 p-4">
        <SectionTitle>
          <Briefcase className="mr-1 inline h-4 w-4" /> Praxisberichte & Projektarbeiten
        </SectionTitle>
        {upcoming.length === 0 ? (
          <p className="text-sm text-slate-400">Fristen trägst du unter Einstellungen › Duales Studium ein – sie erscheinen hier und im Stundenplan.</p>
        ) : (
          upcoming.map((d) => (
            <div key={d.title + d.date} className="flex justify-between text-sm">
              <span>{d.title}</span>
              <span className="text-slate-400">{d.date.split("-").reverse().join(".")}</span>
            </div>
          ))
        )}
      </Card>
    </div>
  );
}
