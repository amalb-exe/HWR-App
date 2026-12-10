import { openUrl } from "../lib/open";
import { ExternalLink, Loader2, Mail, Megaphone } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorMessage } from "../lib/api";
import { fmtDateTime } from "../lib/format";
import type { MailItem, OverrideInfo } from "../core/types";
import { Badge, Button, Modal } from "./ui";

function highlight(body: string, snippet: string) {
  const needle = snippet.trim().slice(0, 80);
  if (!needle) return body;
  const idx = body.indexOf(needle.slice(0, Math.min(needle.length, 40)));
  if (idx < 0) return body;
  const end = Math.min(body.length, idx + snippet.length);
  return (
    <>
      {body.slice(0, idx)}
      <mark className="rounded bg-amber-300/50 px-0.5 text-inherit dark:bg-amber-400/30">{body.slice(idx, end)}</mark>
      {body.slice(end)}
    </>
  );
}

export default function MailPreview({ info, onClose }: { info: OverrideInfo | null; onClose: () => void }) {
  const [mail, setMail] = useState<MailItem | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMail(null);
    setError(null);
    if (!info) return;
    api
      .mail(info.mailId)
      .then((m) => (m ? setMail(m) : setError("Die Nachricht ist nicht mehr im Cache.")))
      .catch((e) => setError(errorMessage(e)));
  }, [info]);

  const isMoodle = info?.source === "moodle";

  return (
    <Modal
      open={!!info}
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          {isMoodle ? <Megaphone className="h-4 w-4 text-purple-500" /> : <Mail className="h-4 w-4 text-blue-500" />}
          <span className="truncate">{info?.subject || "Nachricht"}</span>
        </span>
      }
    >
      {info && (
        <div className="selectable space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-500 dark:text-neutral-400">
            <Badge tone={info.kind === "cancelled" ? "red" : info.kind === "room" ? "amber" : info.kind === "moved" ? "purple" : "blue"}>
              {info.label}
            </Badge>
            <span>{info.sender}</span>
            <span>·</span>
            <span>{fmtDateTime(info.receivedTs)}</span>
            {mail?.courseName && (
              <>
                <span>·</span>
                <span>{mail.courseName}</span>
              </>
            )}
          </div>
          {info.snippet && (
            <blockquote className="rounded-xl border-l-4 border-amber-400 bg-amber-400/10 px-3 py-2 text-sm">
              {info.snippet}
            </blockquote>
          )}
          {error && <div className="text-sm text-red-600">{error}</div>}
          {!mail && !error && <Loader2 className="h-5 w-5 animate-spin text-slate-400" />}
          {mail && (
            <div className="whitespace-pre-wrap break-words rounded-xl bg-white/50 p-4 text-sm leading-relaxed dark:bg-white/5">
              {mail.body ? highlight(mail.body, info.snippet) : "(kein Textinhalt)"}
            </div>
          )}
          {mail?.url && (
            <Button onClick={() => openUrl(mail.url!)}>
              <ExternalLink className="h-4 w-4" />
              {isMoodle ? "In Moodle öffnen" : "In Webmail öffnen"}
            </Button>
          )}
        </div>
      )}
    </Modal>
  );
}
