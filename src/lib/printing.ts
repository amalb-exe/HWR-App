import { compose } from "../components/MailComposer";
import type { FileItem } from "../core/types";

/**
 * E-Mail-to-Print: opens the composer with the script attached, addressed to the print address
 * from Campus › Drucken (empty when none is set). Starred slides are listed for the page selection.
 */
export function printFile(file: Pick<FileItem, "filename" | "mimetype">, blob: Blob, stars: number[], printEmail?: string): void {
  const pages = [...stars].sort((a, b) => a - b);
  compose({
    to: printEmail ? [printEmail] : [],
    subject: file.filename,
    html: pages.length ? `<p>Kernfolien (klausurrelevant): Seiten ${pages.join(", ")}</p>` : "",
    files: [new File([blob], file.filename, { type: file.mimetype || blob.type })],
  });
}
