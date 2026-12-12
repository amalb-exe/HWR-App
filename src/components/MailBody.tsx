import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { MailItem } from "../core/types";
import { api, errorMessage } from "../lib/api";
import RichText from "./RichText";

/** Complete message: shows the stored text at once and replaces it with the full original when loaded. */
export default function MailBody({ mail }: { mail: MailItem }) {
  const [full, setFull] = useState<{ html: string | null; text: string | null } | null>(null);
  const [state, setState] = useState<"loading" | "done" | "error">("loading");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setFull(null);
    setState("loading");
    api
      .mailFull(mail)
      .then((r) => {
        if (cancelled) return;
        setFull(r);
        setState("done");
      })
      .catch((e) => {
        if (cancelled) return;
        setError(errorMessage(e));
        setState("error");
      });
    return () => {
      cancelled = true;
    };
  }, [mail]);

  return (
    <div className="min-w-0">
      {state === "loading" && mail.source === "ox" && (
        <div className="mb-2 flex items-center gap-2 text-xs text-slate-500">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Originalnachricht wird geladen …
        </div>
      )}
      {state === "error" && <div className="mb-2 text-xs text-amber-700 dark:text-amber-300">{error}</div>}
      <RichText html={full?.html} text={full?.html ? null : (full?.text ?? mail.body) || "(kein Text)"} />
    </div>
  );
}
