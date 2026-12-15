import { Bus, Settings2, TrainFront, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { CAMPUS_STOPS, departures, parseBvg, searchStops, type BvgConfig, type Departure, type Stop } from "../core/bvg";
import { fmtTime } from "../lib/format";
import { useData } from "../lib/store";
import { Button, Card, SectionTitle, cx, inputClass } from "./ui";

/** Live departures (BVG/VBB) at the campus stops, with delays and cancellations. */
export default function BvgDepartures() {
  const { settings, updateSetting } = useData();
  const cfg = useMemo(() => parseBvg(settings.bvg), [settings.bvg]);
  const [data, setData] = useState<Record<string, Departure[] | string>>({});
  const [edit, setEdit] = useState(false);
  const save = (patch: Partial<BvgConfig>) => void updateSetting("bvg", JSON.stringify({ ...cfg, ...patch }));

  useEffect(() => {
    let alive = true;
    const load = () => {
      if (document.visibilityState === "hidden") return;
      for (const s of cfg.stops)
        departures(s.id, { duration: 40, results: 8 }).then(
          (d) => alive && setData((p) => ({ ...p, [s.id]: d })),
          () => alive && setData((p) => ({ ...p, [s.id]: "offline" })),
        );
    };
    load();
    const id = window.setInterval(load, 60_000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [cfg.stops]);

  return (
    <>
      <SectionTitle
        right={
          <button onClick={() => setEdit((v) => !v)} className="flex items-center gap-1 text-xs font-medium text-blue-600" title="Haltestellen & Wecker">
            <Settings2 className="h-3.5 w-3.5" /> Anpassen
          </button>
        }
      >
        Abfahrten
      </SectionTitle>
      {edit && <BvgSettings cfg={cfg} save={save} />}
      <div className="space-y-2.5">
        {cfg.stops.map((s) => {
          const d = data[s.id];
          return (
            <Card key={s.id} className="p-3">
              <div className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold">
                <TrainFront className="h-4 w-4 text-yellow-600" /> {s.name}
              </div>
              {d === undefined ? (
                <div className="text-xs text-slate-500">Lädt …</div>
              ) : typeof d === "string" ? (
                <div className="text-xs text-slate-500">Keine Verbindung zur BVG-Auskunft.</div>
              ) : (
                <ul className="space-y-1 text-sm">
                  {d.slice(0, 5).map((x, i) => (
                    <li key={i} className={cx("flex items-center gap-2", x.cancelled && "text-slate-400 line-through")}>
                      <span className="w-11 shrink-0 tabular-nums">{fmtTime(x.ts ?? x.plannedTs)}</span>
                      <span className="flex w-12 shrink-0 items-center gap-1 font-semibold">
                        {x.product === "bus" && <Bus className="h-3 w-3" />}
                        {x.line}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-slate-600 dark:text-neutral-300">{x.direction}</span>
                      {x.cancelled ? (
                        <span className="text-xs font-semibold text-red-600 no-underline">fällt aus</span>
                      ) : x.delayMin > 0 ? (
                        <span className={cx("text-xs font-semibold", x.delayMin >= 5 ? "text-red-600" : "text-amber-600")}>+{x.delayMin}</span>
                      ) : null}
                    </li>
                  ))}
                  {d.length === 0 && <li className="text-xs text-slate-500">Keine Abfahrten in den nächsten 40 Minuten.</li>}
                </ul>
              )}
            </Card>
          );
        })}
      </div>
    </>
  );
}

function StopPicker({ onPick, placeholder }: { onPick: (s: Stop) => void; placeholder: string }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Stop[]>([]);
  useEffect(() => {
    if (q.trim().length < 3) return setHits([]);
    const t = window.setTimeout(() => searchStops(q).then(setHits, () => setHits([])), 350);
    return () => window.clearTimeout(t);
  }, [q]);
  return (
    <div>
      <input className={inputClass} placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)} />
      {hits.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {hits.map((h) => (
            <Button key={h.id} onClick={() => (onPick(h), setQ(""))}>
              {h.name}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

function BvgSettings({ cfg, save }: { cfg: BvgConfig; save: (p: Partial<BvgConfig>) => void }) {
  const has = (id: string) => cfg.stops.some((s) => s.id === id);
  return (
    <Card className="mb-2.5 space-y-3 p-3 text-sm">
      <div className="flex flex-wrap gap-1.5">
        {[...CAMPUS_STOPS, ...cfg.stops.filter((s) => !CAMPUS_STOPS.some((c) => c.id === s.id))].map((s) => (
          <button
            key={s.id}
            onClick={() => save({ stops: has(s.id) ? cfg.stops.filter((x) => x.id !== s.id) : [...cfg.stops, s] })}
            className={cx("rounded-full px-3 py-1 text-xs font-medium", has(s.id) ? "bg-blue-600 text-white" : "bg-slate-900/5 dark:bg-white/10")}
          >
            {s.name}
          </button>
        ))}
      </div>
      <StopPicker placeholder="Weitere Haltestelle suchen …" onPick={(s) => !has(s.id) && save({ stops: [...cfg.stops, s] })} />
      <div className="border-t border-slate-900/5 pt-3 dark:border-white/5">
        <label className="flex items-center justify-between gap-3">
          Wecker bei Verspätung/Ausfall vorverlegen
          <input type="checkbox" className="h-5 w-5 accent-blue-600" checked={cfg.dynamic} onChange={(e) => save({ dynamic: e.target.checked })} />
        </label>
        {cfg.dynamic && (
          <div className="mt-2 space-y-2">
            {cfg.home ? (
              <div className="flex items-center gap-2">
                Start: <b>{cfg.home.name}</b>
                <button onClick={() => save({ home: null })} title="Ändern">
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <StopPicker placeholder="Haltestelle, an der dein Weg beginnt" onPick={(home) => save({ home })} />
            )}
            <div className="flex flex-wrap items-center gap-2">
              Linien
              <input
                className={cx(inputClass, "w-40")}
                placeholder="z. B. U5, S7 (leer = alle)"
                defaultValue={cfg.lines.join(", ")}
                onBlur={(e) => save({ lines: e.target.value.split(/[,\s]+/).map((x) => x.trim().toUpperCase()).filter(Boolean) })}
              />
              Fahrzeit
              <input
                type="number"
                min={5}
                max={180}
                className={cx(inputClass, "w-20")}
                defaultValue={cfg.travelMin}
                onBlur={(e) => save({ travelMin: Math.min(180, Math.max(5, Number(e.target.value) || 40)) })}
              />
              min
            </div>
            <p className="text-xs text-slate-500">
              Fällt die Verbindung aus, mit der du pünktlich ankommst, oder ist sie verspätet, klingelt der Wecker entsprechend früher (max. 30 min). Geprüft wird, solange die App läuft – ab 3 Stunden vor dem Wecker alle 10 Minuten.
            </p>
          </div>
        )}
      </div>
    </Card>
  );
}
