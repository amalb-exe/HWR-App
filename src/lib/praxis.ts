// Practice phase hub: daily working time, breaks, flexitime balance, monthly activity record.
export interface WorkDay {
  start: string;
  end: string;
  pause: number;
  note: string;
}
export type WorkLog = Record<string, WorkDay>;

export function parseWork(raw: string | null | undefined): WorkLog {
  try {
    const v = raw ? JSON.parse(raw) : {};
    return v && typeof v === "object" ? (v as WorkLog) : {};
  } catch {
    return {};
  }
}

const min = (hhmm: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  return m ? +m[1] * 60 + +m[2] : null;
};

/** Worked minutes of one day (end before start = over midnight). */
export function workedMin(d: WorkDay): number {
  const a = min(d.start);
  const b = min(d.end);
  if (a == null || b == null) return 0;
  return Math.max(0, ((b - a + 1440) % 1440) - (d.pause || 0));
}

/** Flexitime balance in minutes against the daily target (only logged days count). */
export function balance(log: WorkLog, targetH: number, month?: string): number {
  return Object.entries(log)
    .filter(([k]) => !month || k.startsWith(month))
    .reduce((s, [, d]) => s + workedMin(d) - targetH * 60, 0);
}

export const fmtMin = (m: number) => `${m < 0 ? "−" : ""}${Math.floor(Math.abs(m) / 60)}:${String(Math.round(Math.abs(m) % 60)).padStart(2, "0")}`;

/** Monthly record rows: date, from, to, break, hours, activity. */
export function monthRows(log: WorkLog, month: string): string[][] {
  return Object.keys(log)
    .filter((k) => k.startsWith(month))
    .sort()
    .map((k) => {
      const d = log[k];
      return [k.split("-").reverse().join("."), d.start, d.end, String(d.pause || 0), fmtMin(workedMin(d)), d.note];
    });
}

export function monthCsv(log: WorkLog, month: string): string {
  const cell = (s: string) => `"${s.replace(/"/g, '""')}"`;
  return ["Datum;Beginn;Ende;Pause (min);Stunden;Tätigkeit", ...monthRows(log, month).map((r) => r.map(cell).join(";"))].join("\n");
}
