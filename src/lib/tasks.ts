import { dayKey, endOfWeekTs } from "./format";
import type { Task } from "../core/types";

export type TaskBucket = "overdue" | "today" | "week" | "upcoming" | "submitted";

export const BUCKET_LABELS: Record<TaskBucket, string> = {
  overdue: "Überfällig",
  today: "Heute",
  week: "Diese Woche",
  upcoming: "Demnächst",
  submitted: "Abgegeben",
};

export const BUCKET_ORDER: TaskBucket[] = ["overdue", "today", "week", "upcoming", "submitted"];

export function bucketOf(task: Task, now: number): TaskBucket {
  if (task.submitted) return "submitted";
  if (task.dueTs == null) return "upcoming";
  if (task.dueTs < now) return "overdue";
  if (dayKey(task.dueTs) === dayKey(now)) return "today";
  if (task.dueTs <= endOfWeekTs(new Date(now * 1000))) return "week";
  return "upcoming";
}

/** Urgency order: overdue (oldest first), then by due date, tasks without a deadline last. */
export function sortByUrgency(a: Task, b: Task): number {
  const ad = a.dueTs ?? Number.MAX_SAFE_INTEGER;
  const bd = b.dueTs ?? Number.MAX_SAFE_INTEGER;
  return ad - bd || a.name.localeCompare(b.name, "de");
}

export const KIND_LABELS: Record<string, string> = {
  assign: "Abgabe",
  quiz: "Test",
  workshop: "Workshop",
  lesson: "Lektion",
  h5pactivity: "H5P",
  event: "Termin",
  forum: "Forum",
  choice: "Abstimmung",
  feedback: "Feedback",
};
