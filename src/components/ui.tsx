import { X } from "lucide-react";
import { useEffect, type ButtonHTMLAttributes, type ReactNode } from "react";

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function Card({ className, children, onClick }: { className?: string; children: ReactNode; onClick?: () => void }) {
  return (
    <div
      onClick={onClick}
      className={cx("glass rounded-2xl", onClick && "cursor-pointer transition active:scale-[0.99]", className)}
    >
      {children}
    </div>
  );
}

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

export function Button({
  variant = "secondary",
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  const styles: Record<ButtonVariant, string> = {
    primary: "bg-blue-600 text-white hover:bg-blue-500 active:bg-blue-700 shadow-sm",
    secondary:
      "bg-white/70 text-slate-800 hover:bg-white border border-slate-200/70 dark:bg-white/10 dark:text-neutral-100 dark:border-white/10 dark:hover:bg-white/15",
    ghost: "text-slate-600 hover:bg-slate-900/5 dark:text-neutral-300 dark:hover:bg-white/10",
    danger: "bg-red-600 text-white hover:bg-red-500 active:bg-red-700",
  };
  return (
    <button
      {...rest}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50",
        styles[variant],
        className,
      )}
    >
      {children}
    </button>
  );
}

export type BadgeTone = "red" | "amber" | "blue" | "purple" | "teal" | "slate" | "green";

export function Badge({ tone = "slate", children, className }: { tone?: BadgeTone; children: ReactNode; className?: string }) {
  const tones: Record<BadgeTone, string> = {
    red: "bg-red-500/12 text-red-700 ring-red-500/25 dark:text-red-300",
    amber: "bg-amber-500/15 text-amber-800 ring-amber-500/25 dark:text-amber-300",
    blue: "bg-blue-500/12 text-blue-700 ring-blue-500/25 dark:text-blue-300",
    purple: "bg-purple-500/12 text-purple-700 ring-purple-500/25 dark:text-purple-300",
    teal: "bg-teal-500/12 text-teal-700 ring-teal-500/25 dark:text-teal-300",
    green: "bg-green-500/12 text-green-700 ring-green-500/25 dark:text-green-300",
    slate: "bg-slate-500/10 text-slate-700 ring-slate-500/20 dark:text-neutral-300",
  };
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 backdrop-blur-sm sm:items-center sm:p-6" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className={cx(
          "glass-strong animate-fade-up pb-safe flex max-h-[92vh] w-full flex-col rounded-t-3xl border border-white/40 shadow-2xl sm:rounded-3xl dark:border-white/10",
          wide ? "sm:max-w-5xl" : "sm:max-w-xl",
        )}
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-900/5 px-5 py-4 dark:border-white/10">
          <div className="min-w-0 flex-1 text-base font-semibold">{title}</div>
          <button onClick={onClose} className="rounded-full p-1.5 text-slate-500 hover:bg-slate-900/5 dark:hover:bg-white/10" aria-label="Schließen">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="scroll-area flex-1 px-5 py-4">{children}</div>
      </div>
    </div>
  );
}

export function EmptyState({ icon, title, text, action }: { icon: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      <div className="mb-1 text-slate-400 dark:text-neutral-500">{icon}</div>
      <div className="font-semibold">{title}</div>
      {text && <div className="max-w-sm text-sm text-slate-500 dark:text-neutral-400">{text}</div>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: Array<{ value: T; label: string; count?: number }>;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex gap-1.5 overflow-x-auto pb-1">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            "whitespace-nowrap rounded-full px-3 py-1.5 text-sm font-medium transition",
            value === o.value
              ? "bg-slate-900 text-white dark:bg-white dark:text-neutral-900"
              : "bg-white/60 text-slate-600 hover:bg-white dark:bg-white/5 dark:text-neutral-300 dark:hover:bg-white/10",
          )}
        >
          {o.label}
          {o.count != null && <span className="ml-1.5 opacity-60">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-2 mt-6 flex items-center justify-between px-1 first:mt-0">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-neutral-400">{children}</h2>
      {right}
    </div>
  );
}

export const inputClass =
  "w-full rounded-xl border border-slate-200/80 bg-white/80 px-3 py-2 text-sm outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-white/10 dark:bg-white/5";
