import { AlertTriangle, X } from "lucide-react";
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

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
    teal: "bg-teal-500/12 text-teal-800 ring-teal-500/25 dark:text-teal-300",
    green: "bg-green-500/12 text-green-800 ring-green-500/25 dark:text-green-300",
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

/** Drag-down-to-dismiss for sheets: returns the current offset and pointer handlers for the grab area. */
export function useSheetDrag(onClose: () => void) {
  const [dy, setDy] = useState(0);
  const start = useRef<number | null>(null);
  return {
    dy,
    handlers: {
      onPointerDown: (e: ReactPointerEvent) => {
        start.current = e.clientY;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      },
      onPointerMove: (e: ReactPointerEvent) => {
        if (start.current != null) setDy(Math.max(0, e.clientY - start.current));
      },
      onPointerUp: () => {
        if (start.current != null && dy > 110) onClose();
        start.current = null;
        setDy(0);
      },
      onPointerCancel: () => {
        start.current = null;
        setDy(0);
      },
    },
  };
}

/**
 * Dialog / bottom sheet. Rendered into <body> (portal) so transformed or blurred ancestors cannot
 * clip or shift it; max 90dvh with internal scrolling, safe-area padding, drag-down to dismiss.
 */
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
  const { dy, handlers } = useSheetDrag(onClose);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
  // Keyboard users land inside the dialog and return to where they were when it closes.
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 backdrop-blur-sm sm:items-center sm:p-6" onClick={onClose}>
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        style={dy ? { transform: `translate3d(0, ${dy}px, 0)`, transition: "none" } : undefined}
        className={cx(
          "glass-strong animate-fade-up flex max-h-[90dvh] w-full min-w-0 flex-col overflow-hidden rounded-t-2xl outline-none border border-white/40 shadow-2xl transition-transform sm:rounded-2xl dark:border-white/10",
          wide ? "sm:max-w-5xl" : "sm:max-w-xl",
        )}
      >
        <div {...handlers} className="touch-none select-none pt-2 sm:hidden">
          <div className="mx-auto h-1 w-10 rounded-full bg-slate-900/20 dark:bg-white/25" />
        </div>
        <div className="flex items-center justify-between gap-3 border-b border-slate-900/5 px-5 py-3.5 dark:border-white/10">
          <div className="min-w-0 flex-1 truncate text-base font-semibold">{title}</div>
          <button onClick={onClose} className="shrink-0 rounded-full p-1.5 text-slate-500 hover:bg-slate-900/5 dark:hover:bg-white/10" aria-label="Schließen">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="scroll-area min-h-0 min-w-0 flex-1 px-5 pt-4 pb-[calc(16px+env(safe-area-inset-bottom))]">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

/** Placeholder rows while a list loads. */
export function Skeleton({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={cx("space-y-2", className)} aria-busy="true" aria-label="Wird geladen">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-9 animate-pulse rounded-xl bg-slate-900/5 motion-reduce:animate-none dark:bg-white/5" style={{ width: `${100 - (i % 3) * 12}%` }} />
      ))}
    </div>
  );
}

/** Inline error with optional retry – one look in every view. */
export function ErrorBanner({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-800 dark:text-red-200">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
      {onRetry && (
        <button onClick={onRetry} className="shrink-0 font-medium underline">
          Erneut versuchen
        </button>
      )}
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
    <div className="flex min-w-0 flex-wrap gap-1.5">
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
          {o.count != null && <span className="ml-1.5 font-normal tabular-nums">{o.count}</span>}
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
