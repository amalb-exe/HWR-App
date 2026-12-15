import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { pdfjs } from "../lib/docText";

/**
 * PDF rendered page by page onto canvases with PDF.js – works where <iframe> shows nothing
 * (iOS Safari/WKWebView, Android WebView). Pages render lazily when scrolled into view.
 */
export default function PdfViewer({ blob, page: target }: { blob: Blob; page?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const docRef = useRef<Awaited<ReturnType<Awaited<ReturnType<typeof pdfjs>>["getDocument"]>["promise"]> | null>(null);

  useEffect(() => {
    let cancelled = false;
    let task: { destroy: () => Promise<void> } | null = null;
    (async () => {
      const lib = await pdfjs();
      const t = lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), verbosity: 0 });
      task = t;
      const doc = await t.promise;
      if (cancelled) return;
      docRef.current = doc;
      setPages(doc.numPages);
    })().catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
      docRef.current = null;
      void task?.destroy();
    };
  }, [blob]);

  useEffect(() => {
    const root = box.current;
    if (!root || pages === 0) return;
    const rendered = new Set<number>();
    const render = async (canvas: HTMLCanvasElement) => {
      const n = Number(canvas.dataset.page);
      const doc = docRef.current;
      if (!doc || rendered.has(n)) return;
      rendered.add(n);
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const width = Math.max(200, root.clientWidth - 2);
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const viewport = page.getViewport({ scale: (width / base.width) * dpr });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;
      await page.render({ canvas, viewport }).promise;
      page.cleanup();
    };
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && void render(e.target as HTMLCanvasElement)),
      { root, rootMargin: "600px 0px" },
    );
    const canvases = root.querySelectorAll<HTMLCanvasElement>("canvas");
    let alive = true;
    void (async () => {
      // Reserve page heights first so jumping to a page (search hit) lands on it.
      const doc = docRef.current;
      if (doc && target && target > 1) {
        const vp = (await doc.getPage(1)).getViewport({ scale: 1 });
        const h = Math.floor((Math.max(200, root.clientWidth - 2) / vp.width) * vp.height);
        canvases.forEach((c) => (c.style.height = `${h}px`));
        canvases[Math.min(target, canvases.length) - 1]?.scrollIntoView({ block: "start" });
      }
      if (alive) canvases.forEach((c) => io.observe(c));
    })();
    return () => {
      alive = false;
      io.disconnect();
    };
  }, [pages, target]);

  if (error) return <div className="p-4 text-sm text-red-600">PDF konnte nicht angezeigt werden: {error}</div>;
  return (
    <div ref={box} className="scroll-area h-full min-h-0 w-full space-y-2 rounded-xl bg-slate-900/5 p-px dark:bg-white/5">
      {pages === 0 ? (
        <div className="flex h-full items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> PDF wird geladen …
        </div>
      ) : (
        Array.from({ length: pages }, (_, i) => (
          <canvas key={i} data-page={i + 1} className="mx-auto block min-h-40 w-full rounded bg-white shadow-sm" aria-label={`Seite ${i + 1}`} />
        ))
      )}
    </div>
  );
}
