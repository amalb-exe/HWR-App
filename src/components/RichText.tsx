import { useMemo, type MouseEvent } from "react";
import { openUrl } from "../lib/open";
import { sanitizeHtml, textToHtml } from "../lib/sanitize";
import { cx } from "./ui";

/** Sanitised HTML (or plain text) with external links opened in the browser. */
export default function RichText({ html, text, base, className }: { html?: string | null; text?: string | null; base?: string; className?: string }) {
  const safe = useMemo(() => (html ? sanitizeHtml(html, base) : textToHtml(text ?? "")), [html, text, base]);
  const onClick = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    const href = a?.getAttribute("href");
    if (href) {
      e.preventDefault();
      void openUrl(href);
    }
  };
  return (
    <div
      onClick={onClick}
      className={cx(
        "selectable min-w-0 max-w-full break-words text-sm leading-relaxed [overflow-wrap:anywhere] [&_a]:text-blue-600 [&_a]:underline dark:[&_a]:text-blue-400 [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:opacity-80 [&_h1]:text-lg [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_h4]:font-semibold [&_li]:ml-5 [&_ol]:list-decimal [&_p]:my-1.5 [&_pre]:whitespace-pre-wrap [&_table]:block [&_table]:overflow-x-auto [&_td]:border [&_td]:border-slate-900/10 [&_td]:px-2 [&_td]:py-1 [&_ul]:list-disc dark:[&_td]:border-white/10",
        className,
      )}
      dangerouslySetInnerHTML={{ __html: safe }}
    />
  );
}
