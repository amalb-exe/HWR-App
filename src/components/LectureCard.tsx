import { joinMeeting } from "../lib/meeting";
import { CardExtras, RoomButton } from "./LectureExtras";
import { Check, ChevronDown, Copy, Mail, MapPin, MonitorPlay, User, Video } from "lucide-react";
import { useState } from "react";
import { fmtTime } from "../lib/format";
import type { LectureView, OverrideInfo } from "../core/types";
import { Badge, Button, cx, type BadgeTone } from "./ui";

export function overrideTone(kind: string): BadgeTone {
  switch (kind) {
    case "cancelled":
      return "red";
    case "room":
      return "amber";
    case "moved":
      return "purple";
    default:
      return "blue";
  }
}

export function meetingLabel(url: string): string {
  const u = url.toLowerCase();
  if (u.includes("zoom")) return "Zoom beitreten";
  if (u.includes("teams")) return "Teams beitreten";
  if (u.includes("webex")) return "Webex beitreten";
  if (u.includes("bbb") || u.includes("bigbluebutton") || u.includes("/b/") || u.includes("/rooms/")) return "BBB beitreten";
  return "Meeting beitreten";
}

/** Access code/PIN of a meeting – copied with one tap. */
export function AccessCodeBadge({ code, className }: { code: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      title="Zugangscode kopieren"
      onClick={(e) => {
        e.stopPropagation();
        void navigator.clipboard?.writeText(code).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        });
      }}
      className={cx(
        "inline-flex items-center gap-1.5 rounded-lg border border-slate-900/10 bg-white/60 px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-700 dark:border-white/15 dark:bg-white/10 dark:text-neutral-200",
        className,
      )}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-green-600" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? "Kopiert" : `Code: ${code}`}
    </button>
  );
}

export default function LectureCard({
  lecture,
  now,
  onShowMail,
}: {
  lecture: LectureView;
  now: number;
  onShowMail: (info: OverrideInfo) => void;
}) {
  const [open, setOpen] = useState(false);
  const running = now >= lecture.startTs && now < lecture.endTs && !lecture.effectiveCancelled;
  const past = now >= lecture.endTs;
  const o = lecture.overrideInfo;
  const curRoom = lecture.manualEdit ? lecture.effectiveRoom : lecture.room;
  const icsRoom = !(o?.kind === "room") && lecture.prevRoom != null && lecture.prevRoom !== curRoom;
  const roomChanged = (o?.kind === "room" && o.newRoom && o.newRoom !== lecture.room) || icsRoom;
  const fromRoom = icsRoom ? lecture.prevRoom || "–" : lecture.room;
  const toRoom = icsRoom ? curRoom : lecture.effectiveRoom;

  return (
    <div
      className={cx(
        "glass relative overflow-hidden rounded-2xl p-4 transition",
        lecture.effectiveCancelled && "opacity-70",
        past && !running && "opacity-60",
      )}
    >
      <div
        className={cx(
          "absolute inset-y-0 left-0 w-1",
          lecture.effectiveCancelled
            ? "bg-red-500"
            : lecture.moved
              ? "bg-purple-500"
              : o?.kind === "room" || icsRoom
                ? "bg-amber-500"
                : lecture.effectiveOnline
                  ? "bg-blue-500"
                  : "bg-slate-300 dark:bg-neutral-600",
        )}
      />
      <div className="flex gap-4">
        <div className="w-14 shrink-0 text-sm tabular-nums">
          <div className="font-semibold">{fmtTime(lecture.startTs)}</div>
          <div className="text-slate-500 dark:text-neutral-400">{fmtTime(lecture.endTs)}</div>
          {running && <div className="mt-1 text-[10px] font-semibold uppercase text-green-600">läuft</div>}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
            <h3 className={cx("min-w-0 font-semibold leading-snug", lecture.effectiveCancelled && "line-through")}>
              {lecture.title}
            </h3>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {o && (
              <button onClick={() => onShowMail(o)} title="Auslösende Nachricht anzeigen">
                <Badge tone={overrideTone(o.kind)} className="cursor-pointer hover:brightness-110">
                  <Mail className="h-3 w-3" />
                  {o.label}
                </Badge>
              </button>
            )}
            {!o && lecture.cancelled && <Badge tone="red">Entfällt (Stundenplan)</Badge>}
            {lecture.manualEdit && lecture.effectiveCancelled && !lecture.cancelled && <Badge tone="red">Entfällt (manuell)</Badge>}
            {icsRoom && <Badge tone="amber">Raumwechsel</Badge>}
            {lecture.prevStart != null && <Badge tone="purple">Verschoben (vorher {fmtTime(lecture.prevStart)})</Badge>}
            {!o && (lecture.online || (lecture.manualEdit && lecture.effectiveOnline)) && (
              <Badge tone="teal">
                <MonitorPlay className="h-3 w-3" /> Online
              </Badge>
            )}
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-600 dark:text-neutral-300">
            {(lecture.effectiveRoom || lecture.room) && !(lecture.effectiveOnline && !lecture.effectiveRoom) && (
              <RoomButton room={toRoom || lecture.effectiveRoom || lecture.room}>
                <MapPin className="h-3.5 w-3.5" />
                {roomChanged ? (
                  <>
                    <span className="text-slate-400 line-through">{fromRoom}</span>
                    <span className="text-slate-400">→</span>
                    <span className="font-semibold text-amber-700 dark:text-amber-300">{toRoom}</span>
                  </>
                ) : (
                  lecture.effectiveRoom || lecture.room
                )}
              </RoomButton>
            )}
            {lecture.lecturer && (
              <span className="flex items-center gap-1">
                <User className="h-3.5 w-3.5" />
                {lecture.lecturer}
              </span>
            )}
          </div>
          {lecture.meetingLink && !lecture.effectiveCancelled && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                onClick={(e) => {
                  e.stopPropagation();
                  void joinMeeting(lecture.meetingLink!, lecture.accessCode, lecture.title);
                }}
              >
                <Video className="h-4 w-4" />
                {meetingLabel(lecture.meetingLink)}
              </Button>
              {lecture.accessCode && <AccessCodeBadge code={lecture.accessCode} />}
            </div>
          )}
          <CardExtras lecture={lecture} now={now} />
          {(lecture.info || o?.snippet) && (
            <button
              onClick={() => setOpen((v) => !v)}
              className="mt-2 flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-700 dark:text-neutral-400"
            >
              Details
              <ChevronDown className={cx("h-3.5 w-3.5 transition", open && "rotate-180")} />
            </button>
          )}
          {open && (
            <div className="selectable mt-2 space-y-2 whitespace-pre-wrap break-words text-xs text-slate-600 dark:text-neutral-400">
              {o?.snippet && <div className="rounded-lg bg-amber-400/10 px-2 py-1.5">„{o.snippet}“</div>}
              {lecture.info && <div>{lecture.info}</div>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
