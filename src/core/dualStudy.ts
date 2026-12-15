/** Dual study: theory/practice phases, practice report deadlines, Moodle mute in practice phases. */
export interface DualPhase {
  kind: "theorie" | "praxis";
  /** YYYY-MM-DD, inclusive. */
  from: string;
  to: string;
}
export interface DualDeadline {
  title: string;
  date: string;
}
export interface DualConfig {
  on: boolean;
  phases: DualPhase[];
  deadlines: DualDeadline[];
  /** Silence Moodle notifications during practice phases. */
  mute: boolean;
}

export const DUAL_DEFAULT: DualConfig = { on: false, phases: [], deadlines: [], mute: true };

export function parseDual(raw: string | null | undefined): DualConfig {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<DualConfig>) : {};
    return {
      on: !!v.on,
      phases: Array.isArray(v.phases) ? v.phases.filter((p) => p && p.from && p.to) : [],
      deadlines: Array.isArray(v.deadlines) ? v.deadlines.filter((d) => d && d.title && d.date) : [],
      mute: v.mute ?? true,
    };
  } catch {
    return DUAL_DEFAULT;
  }
}

export function phaseOn(cfg: DualConfig, dayKey: string): DualPhase | null {
  if (!cfg.on) return null;
  return cfg.phases.find((p) => p.from <= dayKey && dayKey <= p.to) ?? null;
}

export function deadlinesOn(cfg: DualConfig, dayKey: string): DualDeadline[] {
  return cfg.on ? cfg.deadlines.filter((d) => d.date === dayKey) : [];
}

export function moodleMuted(cfg: DualConfig, dayKey: string): boolean {
  return cfg.mute && phaseOn(cfg, dayKey)?.kind === "praxis";
}
