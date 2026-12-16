import { addDaysKey, todayKey } from "./studyPlan";

/** Learning minutes per day (setting "study_log", synced): trainer sessions, finished plan topics, manual entries. */
export type StudyLog = Record<string, number>;

export function parseLog(raw: string | null | undefined): StudyLog {
  try {
    const v = raw ? JSON.parse(raw) : {};
    return v && typeof v === "object" ? (v as StudyLog) : {};
  } catch {
    return {};
  }
}

export function addMinutes(raw: string | null | undefined, minutes: number, day = todayKey()): string {
  const log = parseLog(raw);
  log[day] = Math.max(0, Math.round((log[day] ?? 0) + minutes));
  return JSON.stringify(log);
}

/** Consecutive learning days up to today (today may still be open). */
export function streak(log: StudyLog, today = todayKey()): { current: number; best: number } {
  let current = 0;
  for (let d = (log[today] ?? 0) > 0 ? today : addDaysKey(today, -1); (log[d] ?? 0) > 0; d = addDaysKey(d, -1)) current++;
  let best = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of Object.keys(log).filter((k) => log[k] > 0).sort()) {
    run = prev && addDaysKey(prev, 1) === d ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  return { current, best: Math.max(best, current) };
}
