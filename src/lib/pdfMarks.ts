/** Slide annotations per file (setting "pdf_marks", synced): stars, highlights, notes, voice notes, read flag. */
export type PdfMarks = Record<
  string,
  {
    /** Pages marked "klausurrelevant". */
    stars: number[];
    /** Highlights per page: x, y, w, h (0..1 of the page) and colour. */
    hl: Record<number, Array<[number, number, number, number, string]>>;
    notes: Record<number, string>;
    /** Pages with a voice note (audio itself in db.blobs "audio:<file>:<page>", device-local). */
    audio: number[];
    read?: boolean;
  }
>;

export function parsePdfMarks(raw: string | null | undefined): PdfMarks {
  try {
    const v = raw ? JSON.parse(raw) : {};
    return v && typeof v === "object" && !Array.isArray(v) ? (v as PdfMarks) : {};
  } catch {
    return {};
  }
}
