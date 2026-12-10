import { MapPin, MonitorPlay } from "lucide-react";
import { useMemo } from "react";
import { dateDayKey, dayKey, fmtTime, minutesOfDay } from "../lib/format";
import type { LectureView } from "../core/types";
import { cx } from "./ui";

const HOUR_PX = 60;
const DEFAULT_FROM_H = 8;
const DEFAULT_TO_H = 18;

const weekdayFmt = new Intl.DateTimeFormat("de-DE", { weekday: "short" });
const dateFmt = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit" });

interface Placed {
  lecture: LectureView;
  top: number;
  height: number;
  lane: number;
  lanes: number;
}

/** Side-by-side lanes for overlapping lectures (greedy interval colouring per overlap cluster). */
function layoutDay(items: LectureView[], fromMin: number, toMin: number): Placed[] {
  const sorted = [...items].sort((a, b) => a.startTs - b.startTs || b.endTs - a.endTs);
  const placed: Placed[] = [];
  let cluster: Placed[] = [];
  let clusterEnd = -1;
  let laneEnds: number[] = [];

  const flush = () => {
    const lanes = Math.max(1, laneEnds.length);
    for (const p of cluster) p.lanes = lanes;
    placed.push(...cluster);
    cluster = [];
    laneEnds = [];
  };

  for (const l of sorted) {
    if (cluster.length > 0 && l.startTs >= clusterEnd) flush();
    let lane = laneEnds.findIndex((end) => end <= l.startTs);
    if (lane < 0) {
      lane = laneEnds.length;
      laneEnds.push(l.endTs);
    } else laneEnds[lane] = l.endTs;
    clusterEnd = Math.max(clusterEnd, l.endTs);

    const start = Math.max(fromMin, minutesOfDay(l.startTs));
    const durationMin = Math.max(15, Math.round((l.endTs - l.startTs) / 60));
    const end = Math.min(toMin, start + durationMin);
    cluster.push({
      lecture: l,
      top: ((start - fromMin) / 60) * HOUR_PX,
      height: Math.max(22, ((end - start) / 60) * HOUR_PX - 2),
      lane,
      lanes: 1,
    });
  }
  flush();
  return placed;
}

function blockTone(l: LectureView): string {
  if (l.effectiveCancelled) return "border-red-500 bg-red-500/10 text-red-900 dark:text-red-200 bg-stripes";
  if (l.moved) return "border-purple-500 bg-purple-500/15 text-purple-950 dark:text-purple-100";
  if (l.overrideInfo?.kind === "room") return "border-amber-500 bg-amber-400/20 text-amber-950 dark:text-amber-100";
  if (l.effectiveOnline) return "border-sky-500 bg-sky-500/15 text-sky-950 dark:text-sky-100";
  return "border-blue-600 bg-blue-600/12 text-slate-900 dark:text-blue-50";
}

export default function WeekGrid({
  days,
  byDay,
  now,
  onSelect,
}: {
  /** Monday … Friday (local noon dates). */
  days: Date[];
  byDay: Map<string, LectureView[]>;
  now: number;
  onSelect: (l: LectureView) => void;
}) {
  const todayKey = dayKey(now);

  const { fromH, toH } = useMemo(() => {
    let lo = DEFAULT_FROM_H * 60;
    let hi = DEFAULT_TO_H * 60;
    for (const d of days) {
      for (const l of byDay.get(dateDayKey(d)) ?? []) {
        const s = minutesOfDay(l.startTs);
        lo = Math.min(lo, s);
        hi = Math.max(hi, Math.min(24 * 60, s + Math.round((l.endTs - l.startTs) / 60)));
      }
    }
    return { fromH: Math.floor(lo / 60), toH: Math.min(24, Math.ceil(hi / 60)) };
  }, [days, byDay]);

  const fromMin = fromH * 60;
  const toMin = toH * 60;
  const hours = Array.from({ length: toH - fromH }, (_, i) => fromH + i);
  const bodyHeight = (toH - fromH) * HOUR_PX;
  const nowMin = minutesOfDay(now);
  const nowVisible = nowMin >= fromMin && nowMin <= toMin;

  return (
    <div className="glass overflow-hidden rounded-2xl">
      {/* Day headers */}
      <div className="grid grid-cols-[3.25rem_repeat(5,minmax(0,1fr))] border-b border-slate-900/5 dark:border-white/10">
        <div />
        {days.map((d) => {
          const key = dateDayKey(d);
          const isToday = key === todayKey;
          const count = byDay.get(key)?.length ?? 0;
          return (
            <div key={key} className="border-l border-slate-900/5 px-2 py-2.5 text-center dark:border-white/10">
              <div className={cx("text-xs font-medium uppercase tracking-wide", isToday ? "text-blue-600 dark:text-blue-400" : "text-slate-500 dark:text-neutral-400")}>
                {weekdayFmt.format(d)}
              </div>
              <div
                className={cx(
                  "mx-auto mt-0.5 inline-flex min-w-[3.25rem] justify-center rounded-full px-2 py-0.5 text-sm font-semibold tabular-nums",
                  isToday && "bg-blue-600 text-white",
                )}
              >
                {dateFmt.format(d)}
              </div>
              <div className="mt-0.5 text-[10px] text-slate-400">{count === 0 ? "frei" : `${count} Termin${count === 1 ? "" : "e"}`}</div>
            </div>
          );
        })}
      </div>

      {/* Time grid */}
      <div className="grid grid-cols-[3.25rem_repeat(5,minmax(0,1fr))]">
        <div className="relative" style={{ height: bodyHeight }}>
          {hours.map((h) => (
            <div key={h} className="absolute right-2 -translate-y-1/2 text-[11px] tabular-nums text-slate-400" style={{ top: (h - fromH) * HOUR_PX }}>
              {h > fromH && `${String(h).padStart(2, "0")}:00`}
            </div>
          ))}
        </div>
        {days.map((d) => {
          const key = dateDayKey(d);
          const isToday = key === todayKey;
          const placed = layoutDay(byDay.get(key) ?? [], fromMin, toMin);
          return (
            <div key={key} className={cx("relative border-l border-slate-900/5 dark:border-white/10", isToday && "bg-blue-600/[0.04]")} style={{ height: bodyHeight }}>
              {hours.map((h) => (
                <div key={h} className="absolute inset-x-0 border-t border-slate-900/5 dark:border-white/5" style={{ top: (h - fromH) * HOUR_PX }} />
              ))}
              {placed.map(({ lecture: l, top, height, lane, lanes }) => {
                const running = now >= l.startTs && now < l.endTs && !l.effectiveCancelled;
                const past = now >= l.endTs;
                const compact = height < 48;
                return (
                  <button
                    key={l.uid}
                    onClick={() => onSelect(l)}
                    title={`${l.title}\n${fmtTime(l.startTs)}–${fmtTime(l.endTs)}${l.effectiveRoom ? `\n${l.effectiveRoom}` : ""}`}
                    className={cx(
                      "absolute overflow-hidden rounded-lg border-l-[3px] px-1.5 py-1 text-left text-[11px] leading-tight shadow-sm transition hover:z-10 hover:brightness-105 focus:z-10 focus:outline-none focus:ring-2 focus:ring-blue-500",
                      blockTone(l),
                      past && !running && "opacity-55",
                      running && "ring-2 ring-green-500",
                    )}
                    style={{
                      top,
                      height,
                      left: `calc(${(lane / lanes) * 100}% + 2px)`,
                      width: `calc(${100 / lanes}% - 4px)`,
                    }}
                  >
                    <div className={cx("font-semibold", compact ? "truncate" : "line-clamp-2", l.effectiveCancelled && "line-through")}>{l.title}</div>
                    {!compact && (
                      <>
                        <div className="mt-0.5 tabular-nums opacity-75">
                          {fmtTime(l.startTs)}–{fmtTime(l.endTs)}
                        </div>
                        {(l.effectiveRoom || l.effectiveOnline) && height >= 70 && (
                          <div className="mt-0.5 flex items-center gap-1 truncate opacity-80">
                            {l.effectiveOnline && !l.effectiveRoom ? <MonitorPlay className="h-3 w-3 shrink-0" /> : <MapPin className="h-3 w-3 shrink-0" />}
                            <span className="truncate">{l.effectiveRoom || "Online"}</span>
                          </div>
                        )}
                        {l.overrideInfo && height >= 88 && <div className="mt-0.5 truncate font-medium">{l.overrideInfo.label}</div>}
                      </>
                    )}
                  </button>
                );
              })}
              {isToday && nowVisible && (
                <div className="pointer-events-none absolute inset-x-0 z-20" style={{ top: ((nowMin - fromMin) / 60) * HOUR_PX }}>
                  <div className="relative h-0.5 bg-red-500">
                    <span className="absolute -left-1 -top-[3px] h-2 w-2 rounded-full bg-red-500" />
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
