import { Plus, Trash2 } from "lucide-react";
import { useMemo } from "react";
import { parseDual, type DualConfig } from "../core/dualStudy";
import { useData } from "../lib/store";
import { Button, cx, inputClass } from "./ui";

/** Dual study mode: theory/practice phases, practice report deadlines, Moodle mute. */
export default function DualStudySettings() {
  const { settings, updateSetting } = useData();
  const cfg = useMemo(() => parseDual(settings.dual_mode), [settings.dual_mode]);
  const save = (patch: Partial<DualConfig>) => void updateSetting("dual_mode", JSON.stringify({ ...cfg, ...patch }));
  const today = new Date().toISOString().slice(0, 10);
  const check = (label: string, checked: boolean, onChange: (v: boolean) => void) => (
    <label className="flex items-center justify-between gap-3 text-sm">
      {label}
      <input type="checkbox" className="h-5 w-5 accent-blue-600" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
  return (
    <div className="space-y-3 p-4">
      {check("Duales Studium (Theorie-/Praxisphasen)", cfg.on, (on) => save({ on }))}
      {cfg.on && (
        <>
          {check("Moodle-Mitteilungen in Praxisphasen stummschalten", cfg.mute, (mute) => save({ mute }))}
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Phasen</div>
          {cfg.phases.map((p, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <select
                className={cx(inputClass, "w-32")}
                value={p.kind}
                onChange={(e) => save({ phases: cfg.phases.map((x, j) => (j === i ? { ...x, kind: e.target.value as "theorie" | "praxis" } : x)) })}
              >
                <option value="theorie">Theorie</option>
                <option value="praxis">Praxis</option>
              </select>
              <input type="date" className={cx(inputClass, "w-40")} value={p.from} onChange={(e) => save({ phases: cfg.phases.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)) })} />
              –
              <input type="date" className={cx(inputClass, "w-40")} value={p.to} onChange={(e) => save({ phases: cfg.phases.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)) })} />
              <Button variant="ghost" title="Entfernen" onClick={() => save({ phases: cfg.phases.filter((_, j) => j !== i) })}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
          <Button onClick={() => save({ phases: [...cfg.phases, { kind: cfg.phases.at(-1)?.kind === "theorie" ? "praxis" : "theorie", from: today, to: today }] })}>
            <Plus className="h-4 w-4" /> Phase hinzufügen
          </Button>
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Abgabefristen Praxisberichte</div>
          {cfg.deadlines.map((d, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <input className={cx(inputClass, "min-w-0 flex-1")} value={d.title} onChange={(e) => save({ deadlines: cfg.deadlines.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })} />
              <input type="date" className={cx(inputClass, "w-40")} value={d.date} onChange={(e) => save({ deadlines: cfg.deadlines.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)) })} />
              <Button variant="ghost" title="Entfernen" onClick={() => save({ deadlines: cfg.deadlines.filter((_, j) => j !== i) })}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
          <Button onClick={() => save({ deadlines: [...cfg.deadlines, { title: `Praxisbericht ${cfg.deadlines.length + 1}`, date: today }] })}>
            <Plus className="h-4 w-4" /> Frist hinzufügen
          </Button>
        </>
      )}
    </div>
  );
}
