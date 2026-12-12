// Horizontal swipe pager for touch: the content follows the finger (translate3d, no layout work),
// a swipe beyond 20 % of the width or a fast flick slides it out, switches the page and slides the
// next page in from the other side. Vertical scrolling stays native (touch-action: pan-y).

import { useCallback, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";

const SETTLE = "transform 190ms cubic-bezier(0.2, 0.8, 0.2, 1)";

export function useSwipePager(onStep: (dir: 1 | -1) => boolean | void, enabled = true) {
  const ref = useRef<HTMLDivElement>(null);
  const [x, setX] = useState(0);
  const [animate, setAnimate] = useState(false);
  const st = useRef<{ id: number; x0: number; y0: number; t0: number; axis: "x" | "y" | null; dx: number } | null>(null);
  const frame = useRef(0);

  const settle = useCallback(
    (dx: number, dt: number) => {
      const w = ref.current?.clientWidth || window.innerWidth;
      const fast = Math.abs(dx) / Math.max(dt, 1) > 0.5 && Math.abs(dx) > 30;
      if (Math.abs(dx) < w * 0.2 && !fast) {
        setAnimate(true);
        setX(0);
        return;
      }
      const dir: 1 | -1 = dx < 0 ? 1 : -1;
      setAnimate(true);
      setX(-dir * w);
      window.setTimeout(() => {
        const moved = onStep(dir) !== false;
        setAnimate(false);
        setX(moved ? dir * w * 0.35 : 0);
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            setAnimate(true);
            setX(0);
          }),
        );
      }, 170);
    },
    [onStep],
  );

  const handlers = {
    onPointerDown: (e: ReactPointerEvent) => {
      if (!enabled || e.pointerType === "mouse") return;
      st.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: performance.now(), axis: null, dx: 0 };
    },
    onPointerMove: (e: ReactPointerEvent) => {
      const s = st.current;
      if (!s || s.id !== e.pointerId) return;
      const dx = e.clientX - s.x0;
      const dy = e.clientY - s.y0;
      if (!s.axis) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        s.axis = Math.abs(dx) > Math.abs(dy) * 1.2 ? "x" : "y";
        if (s.axis === "x") {
          try {
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          } catch {
            // pointer already gone – the swipe still works without capture
          }
        }
      }
      if (s.axis !== "x") return;
      s.dx = dx;
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => {
        setAnimate(false);
        setX(dx);
      });
    },
    onPointerUp: () => {
      const s = st.current;
      st.current = null;
      cancelAnimationFrame(frame.current); // a pending finger frame must not undo the snap/slide
      if (s?.axis === "x") settle(s.dx, performance.now() - s.t0);
    },
    onPointerCancel: () => {
      st.current = null;
      cancelAnimationFrame(frame.current);
      setAnimate(true);
      setX(0);
    },
  };

  const style: CSSProperties = {
    transform: `translate3d(${x}px, 0, 0)`,
    transition: animate ? SETTLE : "none",
    willChange: "transform",
    touchAction: "pan-y",
  };
  return { ref, style, handlers };
}

/** Swipe from the left screen edge to the right = back (iOS/Android style). */
export function useEdgeSwipeBack(onBack: () => void) {
  const st = useRef<{ x0: number; y0: number } | null>(null);
  return {
    onPointerDown: (e: ReactPointerEvent) => {
      st.current = e.pointerType !== "mouse" && e.clientX < 24 ? { x0: e.clientX, y0: e.clientY } : null;
    },
    onPointerUp: (e: ReactPointerEvent) => {
      const s = st.current;
      st.current = null;
      if (s && e.clientX - s.x0 > 70 && Math.abs(e.clientY - s.y0) < 60) onBack();
    },
  };
}
