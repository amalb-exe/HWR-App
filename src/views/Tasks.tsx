import { openUrl } from "../lib/open";
import { CheckCircle2, Circle, ExternalLink, ListChecks, Search, Timer } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge, Card, EmptyState, Segmented, cx, inputClass } from "../components/ui";
import { fmtDateTime, fmtDuration } from "../lib/format";
import { useNow } from "../lib/platform";
import { useData } from "../lib/store";
import { BUCKET_LABELS, BUCKET_ORDER, KIND_LABELS, bucketOf, sortByUrgency, type TaskBucket } from "../lib/tasks";
import type { Task } from "../core/types";

type Filter = "all" | TaskBucket;

function Countdown({ task, now }: { task: Task; now: number }) {
  if (task.dueTs == null) return <span className="text-xs text-slate-400">ohne Frist</span>;
  const diff = task.dueTs - now;
  if (task.submitted) return <span className="text-xs text-slate-500">{fmtDateTime(task.dueTs)}</span>;
  const tone = diff < 0 ? "text-red-600" : diff < 86400 ? "text-orange-600" : diff < 3 * 86400 ? "text-amber-600" : "text-slate-500 dark:text-neutral-400";
  return (
    <span className={cx("flex items-center gap-1 text-xs font-medium tabular-nums", tone)}>
      <Timer className="h-3.5 w-3.5" />
      {diff < 0 ? `seit ${fmtDuration(-diff)} überfällig` : `noch ${fmtDuration(diff)}`}
    </span>
  );
}

export default function Tasks() {
  const { tasks, courses } = useData();
  const now = useNow(15_000);
  const [filter, setFilter] = useState<Filter>("all");
  const [course, setCourse] = useState<number | "all">("all");
  const [query, setQuery] = useState("");

  const enriched = useMemo(() => tasks.map((t) => ({ task: t, bucket: bucketOf(t, now) })), [tasks, now]);
  const counts = useMemo(() => {
    const c: Record<TaskBucket, number> = { overdue: 0, today: 0, week: 0, upcoming: 0, submitted: 0 };
    for (const e of enriched) c[e.bucket]++;
    return c;
  }, [enriched]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return enriched.filter(
      (e) =>
        (filter === "all" || e.bucket === filter) &&
        (course === "all" || e.task.courseId === course) &&
        (!q || e.task.name.toLowerCase().includes(q) || e.task.courseName.toLowerCase().includes(q)),
    );
  }, [enriched, filter, course, query]);

  const courseOptions = useMemo(() => {
    const ids = new Set(tasks.map((t) => t.courseId));
    const known = courses.filter((c) => ids.has(c.id));
    const extra = tasks
      .filter((t) => !known.some((c) => c.id === t.courseId))
      .map((t) => ({ id: t.courseId, fullname: t.courseName || "Sonstige" }));
    const all = [...known.map((c) => ({ id: c.id, fullname: c.fullname })), ...extra];
    return all.filter((c, i) => all.findIndex((x) => x.id === c.id) === i);
  }, [tasks, courses]);

  return (
    <div className="animate-fade-up">
      <Segmented<Filter>
        value={filter}
        onChange={setFilter}
        options={[
          { value: "all", label: "Alle", count: tasks.length },
          ...BUCKET_ORDER.map((b) => ({ value: b as Filter, label: BUCKET_LABELS[b], count: counts[b] })),
        ]}
      />
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input className={cx(inputClass, "pl-9")} placeholder="Aufgaben durchsuchen" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <select
          className={cx(inputClass, "sm:w-64")}
          value={course}
          onChange={(e) => setCourse(e.target.value === "all" ? "all" : Number(e.target.value))}
        >
          <option value="all">Alle Kurse</option>
          {courseOptions.map((c) => (
            <option key={c.id} value={c.id}>
              {c.fullname}
            </option>
          ))}
        </select>
      </div>

      {visible.length === 0 ? (
        <Card className="mt-4">
          <EmptyState icon={<ListChecks className="h-8 w-8" />} title="Keine Aufgaben" text="Für diese Auswahl gibt es nichts zu erledigen." />
        </Card>
      ) : (
        BUCKET_ORDER.filter((b) => filter === "all" || filter === b).map((bucket) => {
          const items = visible.filter((e) => e.bucket === bucket).map((e) => e.task);
          if (items.length === 0) return null;
          items.sort(bucket === "submitted" ? (a, b) => (b.dueTs ?? 0) - (a.dueTs ?? 0) : sortByUrgency);
          return (
            <section key={bucket} className="mt-5">
              <h2
                className={cx(
                  "mb-2 px-1 text-xs font-semibold uppercase tracking-wide",
                  bucket === "overdue" ? "text-red-600" : "text-slate-500 dark:text-neutral-400",
                )}
              >
                {BUCKET_LABELS[bucket]} · {items.length}
              </h2>
              <Card className="divide-y divide-slate-900/5 dark:divide-white/5">
                {items.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => openUrl(t.url)}
                    className="group flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-slate-900/[0.03] dark:hover:bg-white/5"
                  >
                    {t.submitted ? (
                      <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-green-600" />
                    ) : (
                      <Circle className={cx("mt-0.5 h-5 w-5 shrink-0", bucket === "overdue" ? "text-red-500" : "text-slate-300")} />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className={cx("font-medium leading-snug", t.submitted && "text-slate-500 line-through dark:text-neutral-500")}>{t.name}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <Badge tone="slate">{KIND_LABELS[t.kind] ?? t.kind}</Badge>
                        {t.courseName && <Badge tone="blue" className="max-w-[16rem] truncate">{t.courseName}</Badge>}
                        {t.dueTs != null && <span className="text-xs text-slate-500 dark:text-neutral-400">{fmtDateTime(t.dueTs)}</span>}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <Countdown task={t} now={now} />
                      <ExternalLink className="h-3.5 w-3.5 text-slate-300 group-hover:text-slate-500" />
                    </div>
                  </button>
                ))}
              </Card>
            </section>
          );
        })
      )}
    </div>
  );
}
