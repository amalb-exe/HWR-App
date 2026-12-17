import { Building2, Clock, DoorOpen, Loader2, MapPin, Navigation, Printer, RefreshCw, RotateCcw, Search, Trees, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { CAMPUSES, mapsLinks, type CampusId } from "../core/campus";
import { hm } from "../core/lectureEdits";
import type { RoomSlot } from "../core/samWatch";
import type { LectureView } from "../core/types";
import { berlinDateKey, weekdayOfKey } from "../core/util";
import {
  computeCampusState,
  floorLabel,
  formatMinutes,
  type BuildingSummary,
  type CourtyardDef,
  type Room3D,
  type RoomStatus,
} from "../lib/campus3d";
import { openUrl } from "../lib/open";
import { IS_IOS, useNow } from "../lib/platform";
import { Badge, Button, Card, Segmented, cx, inputClass } from "./ui";

type Selection =
  | { kind: "room"; id: string }
  | { kind: "building"; id: string }
  | { kind: "courtyard"; id: string }
  | null;

interface HitTarget {
  kind: "room" | "building" | "courtyard";
  id: string;
  label: string;
  sublabel: string;
  poly: Array<[number, number]>;
}

const WEEKDAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa"] as const;

const STATUS_META: Record<RoomStatus, { label: string; tone: "green" | "amber" | "red" | "blue" | "slate"; fill: string; top: string }> = {
  free: { label: "Frei", tone: "green", fill: "#16a34a", top: "#22c55e" },
  soon: { label: "Gleich belegt", tone: "amber", fill: "#d97706", top: "#f59e0b" },
  occupied: { label: "Belegt", tone: "red", fill: "#dc2626", top: "#ef4444" },
  mine: { label: "Deine Vorlesung", tone: "blue", fill: "#2563eb", top: "#3b82f6" },
  facility: { label: "Einrichtung", tone: "slate", fill: "#64748b", top: "#94a3b8" },
  unknown: { label: "Keine VVZ-Daten", tone: "slate", fill: "#64748b", top: "#94a3b8" },
};

function shadeHex(hex: string, factor: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, Math.round(((n >> 16) & 255) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(((n >> 8) & 255) * factor)));
  const b = Math.max(0, Math.min(255, Math.round((n & 255) * factor)));
  return `rgb(${r},${g},${b})`;
}

function pointInPoly(px: number, py: number, poly: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

interface CampusMap3DProps {
  campus: CampusId;
  onCampusChange: (c: CampusId) => void;
  slots: RoomSlot[];
  lectures: LectureView[];
  cacheTs: number | null;
  busy: boolean;
  onLoadVvz: () => void;
  initialRoomCode?: string | null;
}

export default function CampusMap3D({
  campus,
  onCampusChange,
  slots,
  lectures,
  cacheTs,
  busy,
  onLoadVvz,
  initialRoomCode,
}: CampusMap3DProps) {
  const now = useNow(60_000);
  const [liveH, liveM] = hm(now).split(":").map(Number);
  const liveWeekday = weekdayOfKey(berlinDateKey(now));
  const liveMinute = liveH * 60 + liveM;

  const [useLiveTime, setUseLiveTime] = useState(true);
  const [customWeekday, setCustomWeekday] = useState(() => Math.min(5, Math.max(0, liveWeekday)));
  const [customMinute, setCustomMinute] = useState(() => Math.min(20 * 60, Math.max(8 * 60, Math.round(liveMinute / 15) * 15)));
  const [selectedFloor, setSelectedFloor] = useState<number | "all">("all");
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<Selection>(null);

  // Camera state
  const [yaw, setYaw] = useState(-0.58);
  const [pitch, setPitch] = useState(0.66);
  const [zoom, setZoom] = useState(1);
  const [hover, setHover] = useState<{ x: number; y: number; label: string; sublabel: string } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const hitsRef = useRef<HitTarget[]>([]);
  const dragRef = useRef<{ active: boolean; x: number; y: number; yaw: number; pitch: number; moved: boolean }>({
    active: false,
    x: 0,
    y: 0,
    yaw: -0.58,
    pitch: 0.66,
    moved: false,
  });

  const activeWeekday = useLiveTime ? liveWeekday : customWeekday;
  const activeMinute = useLiveTime ? liveMinute : customMinute;

  const state = useMemo(
    () => computeCampusState(campus, slots, lectures, activeWeekday, activeMinute),
    [campus, slots, lectures, activeWeekday, activeMinute],
  );

  // Reset floor/selection when switching campus.
  useEffect(() => {
    setSelectedFloor("all");
    setSelection(null);
  }, [campus]);

  // Focus room passed from "Freie Räume" list.
  useEffect(() => {
    if (!initialRoomCode) return;
    const hit = state.rooms.find((r) => r.code.toLowerCase() === initialRoomCode.toLowerCase());
    if (hit) {
      setSelection({ kind: "room", id: hit.id });
      setSelectedFloor(hit.floor);
    }
  }, [initialRoomCode, state.rooms]);

  const searchHits = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const results: Array<{ kind: "room" | "building" | "courtyard"; id: string; title: string; sub: string; floor?: number }> = [];
    for (const r of state.rooms) {
      if (r.code.toLowerCase().includes(q) || (r.note ?? "").toLowerCase().includes(q)) {
        const b = state.buildings.find((x) => x.building.id === r.buildingId)?.building;
        results.push({
          kind: "room",
          id: r.id,
          title: r.code,
          sub: `${b?.name ?? ""} · ${floorLabel(r.floor)} · ${STATUS_META[r.status].label}`,
          floor: r.floor,
        });
      }
    }
    for (const s of state.buildings) {
      if (s.building.name.toLowerCase().includes(q) || s.building.house.toLowerCase().includes(q)) {
        results.push({
          kind: "building",
          id: s.building.id,
          title: s.building.name,
          sub: `${s.freeCount} frei · ${s.occupiedCount + s.mineCount} belegt`,
        });
      }
    }
    for (const c of state.layout.courtyards) {
      if (c.name.toLowerCase().includes(q) || c.subtitle.toLowerCase().includes(q)) {
        results.push({
          kind: "courtyard",
          id: c.id,
          title: c.name,
          sub: c.subtitle,
        });
      }
    }
    return results.slice(0, 8);
  }, [query, state]);

  // Draw 3D campus scene on canvas.
  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const render = () => {
      const rect = wrap.getBoundingClientRect();
      const width = Math.max(300, Math.round(rect.width));
      const height = Math.max(320, Math.round(rect.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);

      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const dark = document.documentElement.classList.contains("dark");
      ctx.clearRect(0, 0, width, height);

      const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
      if (dark) {
        bgGrad.addColorStop(0, "#0f172a");
        bgGrad.addColorStop(1, "#090d16");
      } else {
        bgGrad.addColorStop(0, "#eef2ff");
        bgGrad.addColorStop(1, "#e2e8f0");
      }
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, width, height);

      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const cosP = Math.cos(pitch);
      const sinP = Math.sin(pitch);
      const baseScale = Math.min(width / 32, height / 22) * zoom;
      const cx = width / 2;
      const cy = height * 0.56;
      const camDist = 52;

      const project = (wx: number, wy: number, wz: number): { x: number; y: number; depth: number } => {
        const x1 = wx * cosY - wz * sinY;
        const z1 = wx * sinY + wz * cosY;
        const y2 = wy * cosP - z1 * sinP;
        const z2 = wy * sinP + z1 * cosP;
        const persp = camDist / Math.max(10, camDist + z2);
        return {
          x: cx + x1 * baseScale * persp,
          y: cy - y2 * baseScale * persp,
          depth: z2,
        };
      };

      const hits: HitTarget[] = [];

      const drawPoly = (
        pts: Array<{ x: number; y: number }>,
        fill: string | CanvasGradient,
        stroke?: string,
        lineWidth = 1,
      ): Array<[number, number]> => {
        const coords: Array<[number, number]> = pts.map((p) => [p.x, p.y]);
        ctx.beginPath();
        ctx.moveTo(coords[0][0], coords[0][1]);
        for (let i = 1; i < coords.length; i++) ctx.lineTo(coords[i][0], coords[i][1]);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
        if (stroke) {
          ctx.strokeStyle = stroke;
          ctx.lineWidth = lineWidth;
          ctx.stroke();
        }
        return coords;
      };

      const drawBox = (
        bx: number,
        by: number,
        bz: number,
        bw: number,
        bh: number,
        bd: number,
        colors: { top: string; left: string; right: string; stroke: string },
        alpha = 1,
        hit?: { kind: HitTarget["kind"]; id: string; label: string; sublabel: string },
      ) => {
        const hx = bw / 2;
        const hz = bd / 2;
        const p000 = project(bx - hx, by, bz - hz);
        const p100 = project(bx + hx, by, bz - hz);
        const p101 = project(bx + hx, by, bz + hz);
        const p001 = project(bx - hx, by, bz + hz);
        const p010 = project(bx - hx, by + bh, bz - hz);
        const p110 = project(bx + hx, by + bh, bz - hz);
        const p111 = project(bx + hx, by + bh, bz + hz);
        const p011 = project(bx - hx, by + bh, bz + hz);

        const faces = [
          { pts: [p000, p100, p110, p010], color: colors.left, depth: (p000.depth + p100.depth + p110.depth + p010.depth) / 4, nx: 0, nz: -1 },
          { pts: [p100, p101, p111, p110], color: colors.right, depth: (p100.depth + p101.depth + p111.depth + p110.depth) / 4, nx: 1, nz: 0 },
          { pts: [p101, p001, p011, p111], color: colors.left, depth: (p101.depth + p001.depth + p011.depth + p111.depth) / 4, nx: 0, nz: 1 },
          { pts: [p001, p000, p010, p011], color: colors.right, depth: (p001.depth + p000.depth + p010.depth + p011.depth) / 4, nx: -1, nz: 0 },
        ];

        // Keep only camera-facing side walls.
        const visibleSides = faces
          .filter((f) => f.nx * -sinY + f.nz * -cosY < 0.15)
          .sort((a, b) => b.depth - a.depth);

        ctx.save();
        ctx.globalAlpha = alpha;
        for (const f of visibleSides) {
          const poly = drawPoly(f.pts, f.color, colors.stroke, 0.8);
          if (hit) hits.push({ ...hit, poly });
        }
        const topPoly = drawPoly([p010, p110, p111, p011], colors.top, colors.stroke, 0.9);
        if (hit) hits.push({ ...hit, poly: topPoly });
        ctx.restore();
      };

      // 1. Campus ground baseplate
      const groundPts = [
        project(-16, 0, -12.5),
        project(16, 0, -12.5),
        project(16, 0, 12.8),
        project(-16, 0, 12.8),
      ];
      drawPoly(groundPts, dark ? "#1e293b" : "#f8fafc", dark ? "#334155" : "#cbd5e1", 1.5);

      // Subtle campus grid lines
      ctx.save();
      ctx.strokeStyle = dark ? "rgba(148,163,184,0.08)" : "rgba(100,116,139,0.1)";
      ctx.lineWidth = 1;
      for (let gx = -12; gx <= 12; gx += 4) {
        const a = project(gx, 0.01, -12);
        const b = project(gx, 0.01, 12);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      for (let gz = -10; gz <= 10; gz += 4) {
        const a = project(-15, 0.01, gz);
        const b = project(15, 0.01, gz);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      ctx.restore();

      // Street strip at front
      const streetPts = [
        project(-16, 0.02, 11.4),
        project(16, 0.02, 11.4),
        project(16, 0.02, 12.8),
        project(-16, 0.02, 12.8),
      ];
      drawPoly(streetPts, dark ? "#0f172a" : "#cbd5e1");
      const streetMid = project(0, 0.04, 12.1);
      ctx.save();
      ctx.fillStyle = dark ? "#94a3b8" : "#475569";
      ctx.font = "600 10px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(state.layout.streetLabel, streetMid.x, streetMid.y + 3);
      ctx.restore();

      // 2. Courtyards
      const sortedCourts = [...state.layout.courtyards].sort((a, b) => project(b.x, 0, b.z).depth - project(a.x, 0, a.z).depth);
      for (const c of sortedCourts) {
        const isSel = selection?.kind === "courtyard" && selection.id === c.id;
        const fillTop =
          c.kind === "garden"
            ? dark
              ? "#14532d"
              : "#bbf7d0"
            : dark
              ? "#334155"
              : "#e2e8f0";
        const stroke = isSel ? "#2563eb" : c.kind === "garden" ? "#22c55e" : "#94a3b8";
        drawBox(
          c.x,
          0,
          c.z,
          c.w,
          0.12,
          c.d,
          {
            top: fillTop,
            left: shadeHex(fillTop, 0.8),
            right: shadeHex(fillTop, 0.72),
            stroke,
          },
          0.95,
          { kind: "courtyard", id: c.id, label: c.name, sublabel: c.subtitle },
        );

        // Stylized trees inside courtyards
        for (const [tx, tz] of c.trees) {
          drawBox(tx, 0.12, tz, 0.22, 0.45, 0.22, { top: "#92400e", left: "#78350f", right: "#713f12", stroke: "#451a03" });
          drawBox(tx, 0.56, tz, 0.76, 0.65, 0.76, {
            top: dark ? "#22c55e" : "#4ade80",
            left: dark ? "#16a34a" : "#22c55e",
            right: dark ? "#15803d" : "#16a34a",
            stroke: dark ? "#14532d" : "#15803d",
          });
        }

        const lbl = project(c.x, 0.25, c.z);
        ctx.save();
        ctx.font = "600 10px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillStyle = isSel ? "#2563eb" : dark ? "#cbd5e1" : "#334155";
        ctx.fillText(c.name.replace(" (Campusplatz)", ""), lbl.x, lbl.y);
        ctx.restore();
      }

      // 3. Buildings & 3D Rooms sorted back-to-front
      const FLOOR_H = 1.15;
      const sortedBuildings = [...state.buildings].sort(
        (a, b) => project(b.building.x, 0, b.building.z).depth - project(a.building.x, 0, a.building.z).depth,
      );

      for (const summary of sortedBuildings) {
        const b = summary.building;
        const isBuildingSel = selection?.kind === "building" && selection.id === b.id;
        const buildingRooms = state.rooms.filter((r) => r.buildingId === b.id);
        const maxDrawFloor = selectedFloor === "all" ? b.floors - 1 : Math.min(selectedFloor, b.floors - 1);

        for (let fl = 0; fl <= maxDrawFloor; fl++) {
          const yBase = fl * FLOOR_H;
          const isSlice = selectedFloor !== "all";
          const isActiveSlice = isSlice && fl === selectedFloor;
          const isBelowSlice = isSlice && fl < selectedFloor;

          const shellTop = dark ? "#334155" : "#f1f5f9";
          const shellLeft = dark ? "#1e293b" : "#cbd5e1";
          const shellRight = dark ? "#0f172a" : "#94a3b8";
          const shellStroke = isBuildingSel ? "#2563eb" : dark ? "rgba(148,163,184,0.35)" : "rgba(71,85,105,0.28)";

          // Floor plate / shell
          drawBox(
            b.x,
            yBase,
            b.z,
            b.w,
            isBelowSlice ? FLOOR_H * 0.85 : isActiveSlice ? 0.16 : FLOOR_H - 0.08,
            b.d,
            { top: shellTop, left: shellLeft, right: shellRight, stroke: shellStroke },
            isBelowSlice ? 0.35 : selectedFloor === "all" ? 0.28 : 0.92,
            {
              kind: "building",
              id: b.id,
              label: b.name,
              sublabel: `${summary.freeCount} frei · ${summary.occupiedCount + summary.mineCount} belegt`,
            },
          );

          // Draw rooms on this floor (in "all" mode or on active slice).
          if (!isBelowSlice) {
            const floorRooms = buildingRooms
              .filter((r) => r.floor === fl)
              .sort((a, z) => project(z.x, yBase, z.z).depth - project(a.x, yBase, a.z).depth);

            for (const r of floorRooms) {
              const isRoomSel = selection?.kind === "room" && selection.id === r.id;
              const meta = STATUS_META[r.status];
              const roomH = isActiveSlice ? FLOOR_H * 0.72 : FLOOR_H * 0.56;
              drawBox(
                r.x,
                yBase + 0.16,
                r.z,
                r.w,
                roomH,
                r.d,
                {
                  top: meta.top,
                  left: shadeHex(meta.fill, 0.86),
                  right: shadeHex(meta.fill, 0.72),
                  stroke: isRoomSel ? "#ffffff" : dark ? "rgba(15,23,42,0.7)" : "rgba(255,255,255,0.75)",
                },
                isRoomSel || selectedFloor !== "all" ? 0.96 : 0.85,
                {
                  kind: "room",
                  id: r.id,
                  label: `Raum ${r.code}`,
                  sublabel: `${b.name} · ${floorLabel(r.floor)} · ${meta.label}`,
                },
              );

              if (isActiveSlice || isRoomSel || r.status === "mine") {
                const rLbl = project(r.x, yBase + 0.16 + roomH + 0.12, r.z);
                ctx.save();
                ctx.font = isRoomSel ? "700 10px system-ui, sans-serif" : "600 9px system-ui, sans-serif";
                ctx.textAlign = "center";
                const text = r.code;
                const tw = ctx.measureText(text).width;
                ctx.fillStyle = isRoomSel ? "#2563eb" : dark ? "rgba(15,23,42,0.8)" : "rgba(255,255,255,0.85)";
                ctx.beginPath();
                ctx.roundRect(rLbl.x - tw / 2 - 4, rLbl.y - 9, tw + 8, 13, 4);
                ctx.fill();
                ctx.fillStyle = isRoomSel ? "#ffffff" : dark ? "#f8fafc" : "#0f172a";
                ctx.fillText(text, rLbl.x, rLbl.y + 1);
                ctx.restore();
              }
            }
          }
        }

        // Building floating badge label
        const topY = (selectedFloor === "all" ? b.floors : Math.min(selectedFloor + 1, b.floors)) * FLOOR_H + 0.45;
        const bLbl = project(b.x, topY, b.z);
        ctx.save();
        ctx.font = "700 11px system-ui, sans-serif";
        ctx.textAlign = "center";
        const badgeText = summary.freeCount > 0 ? `${b.house} (${summary.freeCount} frei)` : b.house;
        const bw = ctx.measureText(badgeText).width + 14;
        ctx.fillStyle = isBuildingSel ? "#2563eb" : dark ? "rgba(15,23,42,0.88)" : "rgba(255,255,255,0.92)";
        ctx.strokeStyle = isBuildingSel ? "#93c5fd" : dark ? "rgba(148,163,184,0.35)" : "rgba(15,23,42,0.12)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(bLbl.x - bw / 2, bLbl.y - 11, bw, 18, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = isBuildingSel ? "#ffffff" : dark ? "#f1f5f9" : "#0f172a";
        ctx.fillText(badgeText, bLbl.x, bLbl.y + 2);
        ctx.restore();
      }

      hitsRef.current = hits;
    };

    render();
    const ro = new ResizeObserver(render);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [state, yaw, pitch, zoom, selectedFloor, selection]);

  function findHit(clientX: number, clientY: number): HitTarget | null {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const hits = hitsRef.current;
    for (let i = hits.length - 1; i >= 0; i--) {
      if (pointInPoly(x, y, hits[i].poly)) return hits[i];
    }
    return null;
  }

  const selectedRoom: Room3D | null = selection?.kind === "room" ? state.rooms.find((r) => r.id === selection.id) ?? null : null;
  const selectedBuilding: BuildingSummary | null =
    selection?.kind === "building"
      ? state.buildings.find((b) => b.building.id === selection.id) ?? null
      : selectedRoom
        ? state.buildings.find((b) => b.building.id === selectedRoom.buildingId) ?? null
        : null;
  const selectedCourtyard: CourtyardDef | null =
    selection?.kind === "courtyard" ? state.layout.courtyards.find((c) => c.id === selection.id) ?? null : null;

  const totalFreeNow = state.buildings.reduce((s, b) => s + b.freeCount, 0);
  const totalOccupiedNow = state.buildings.reduce((s, b) => s + b.occupiedCount + b.mineCount, 0);
  const maps = mapsLinks(campus);

  return (
    <div className="space-y-3">
      {/* Top controls */}
      <Card className="space-y-3 p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Segmented<CampusId>
            value={campus}
            onChange={onCampusChange}
            options={(Object.keys(CAMPUSES) as CampusId[]).map((c) => ({ value: c, label: CAMPUSES[c].name.replace("Campus ", "") }))}
          />
          <div className="flex items-center gap-2">
            <span className="hidden text-xs text-slate-500 sm:inline">
              {cacheTs ? `VVZ geladen` : "VVZ noch nicht geladen"}
            </span>
            <Button variant="ghost" className="px-2.5 py-1.5 text-xs" onClick={onLoadVvz} disabled={busy}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} VVZ laden
            </Button>
          </div>
        </div>

        {/* Search + Floor Slicer */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
            <input
              className={cx(inputClass, "pl-9")}
              placeholder="Raum (z. B. 6B.2.01), Haus oder Hof suchen …"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {searchHits.length > 0 && (
              <div className="absolute right-0 left-0 z-20 mt-1 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg dark:border-white/10 dark:bg-neutral-900">
                {searchHits.map((h) => (
                  <button
                    key={`${h.kind}:${h.id}`}
                    className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-white/10"
                    onClick={() => {
                      setSelection({ kind: h.kind, id: h.id });
                      if (h.floor !== undefined) setSelectedFloor(h.floor);
                      setQuery("");
                    }}
                  >
                    <span className="font-medium">{h.title}</span>
                    <span className="text-xs text-slate-500 dark:text-neutral-400">{h.sub}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-1">
            <button
              onClick={() => setSelectedFloor("all")}
              className={cx(
                "rounded-lg px-2.5 py-1.5 text-xs font-medium transition",
                selectedFloor === "all"
                  ? "bg-blue-600 text-white"
                  : "bg-slate-900/5 text-slate-600 hover:bg-slate-900/10 dark:bg-white/10 dark:text-neutral-300",
              )}
            >
              Alle Etagen
            </button>
            {Array.from({ length: state.maxFloors }, (_, fl) => (
              <button
                key={fl}
                onClick={() => setSelectedFloor(fl)}
                className={cx(
                  "rounded-lg px-2.5 py-1.5 text-xs font-medium transition",
                  selectedFloor === fl
                    ? "bg-blue-600 text-white"
                    : "bg-slate-900/5 text-slate-600 hover:bg-slate-900/10 dark:bg-white/10 dark:text-neutral-300",
                )}
              >
                {floorLabel(fl)}
              </button>
            ))}
          </div>
        </div>

        {/* Time scrubber */}
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-900/5 pt-2.5 text-xs dark:border-white/5">
          <button
            onClick={() => setUseLiveTime(true)}
            className={cx(
              "flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium",
              useLiveTime ? "bg-blue-600 text-white" : "bg-slate-900/5 text-slate-600 dark:bg-white/10 dark:text-neutral-300",
            )}
          >
            <Clock className="h-3.5 w-3.5" /> Jetzt ({formatMinutes(liveMinute)})
          </button>
          <select
            className={cx(inputClass, "w-auto py-1 text-xs")}
            value={activeWeekday}
            onChange={(e) => {
              setUseLiveTime(false);
              setCustomWeekday(Number(e.target.value));
            }}
          >
            {WEEKDAYS.map((d, i) => (
              <option key={d} value={i}>
                {d}
              </option>
            ))}
          </select>
          <input
            type="range"
            min={8 * 60}
            max={20 * 60}
            step={15}
            value={Math.min(20 * 60, Math.max(8 * 60, activeMinute))}
            onChange={(e) => {
              setUseLiveTime(false);
              setCustomMinute(Number(e.target.value));
            }}
            className="min-w-[140px] flex-1 accent-blue-600"
          />
          <span className="w-12 text-right font-mono font-medium">{formatMinutes(activeMinute)}</span>
        </div>
      </Card>

      {/* 3D Canvas Viewport */}
      <Card className="relative overflow-hidden p-0">
        <div ref={wrapRef} className="relative h-[360px] w-full touch-none select-none sm:h-[440px]">
          <canvas
            ref={canvasRef}
            className="block h-full w-full"
            style={{ cursor: hover ? "pointer" : dragRef.current.active ? "grabbing" : "grab" }}
            onPointerDown={(e) => {
              (e.currentTarget as HTMLCanvasElement).setPointerCapture(e.pointerId);
              dragRef.current = { active: true, x: e.clientX, y: e.clientY, yaw, pitch, moved: false };
            }}
            onPointerMove={(e) => {
              if (dragRef.current.active) {
                const dx = e.clientX - dragRef.current.x;
                const dy = e.clientY - dragRef.current.y;
                if (Math.hypot(dx, dy) > 4) dragRef.current.moved = true;
                setYaw(dragRef.current.yaw + dx * 0.008);
                setPitch(Math.max(0.25, Math.min(1.38, dragRef.current.pitch + dy * 0.007)));
                setHover(null);
              } else {
                const hit = findHit(e.clientX, e.clientY);
                if (hit) {
                  const rect = wrapRef.current!.getBoundingClientRect();
                  setHover({ x: e.clientX - rect.left, y: e.clientY - rect.top, label: hit.label, sublabel: hit.sublabel });
                } else {
                  setHover(null);
                }
              }
            }}
            onPointerUp={(e) => {
              const wasClick = dragRef.current.active && !dragRef.current.moved;
              dragRef.current.active = false;
              if (wasClick) {
                const hit = findHit(e.clientX, e.clientY);
                setSelection(hit ? { kind: hit.kind, id: hit.id } : null);
              }
            }}
            onPointerLeave={() => {
              dragRef.current.active = false;
              setHover(null);
            }}
            onWheel={(e) => {
              e.preventDefault();
              setZoom((z) => Math.max(0.65, Math.min(2.2, z - e.deltaY * 0.001)));
            }}
          />

          {/* Hover Tooltip */}
          {hover && (
            <div
              className="pointer-events-none absolute z-10 rounded-lg bg-slate-900/90 px-2.5 py-1.5 text-xs text-white shadow-md backdrop-blur"
              style={{ left: Math.min(hover.x + 12, (wrapRef.current?.clientWidth ?? 300) - 180), top: Math.max(8, hover.y - 44) }}
            >
              <div className="font-semibold">{hover.label}</div>
              <div className="text-[11px] text-slate-300">{hover.sublabel}</div>
            </div>
          )}

          {/* Camera controls */}
          <div className="absolute right-3 bottom-3 flex flex-col gap-1">
            <button
              aria-label="Hineinzoomen"
              onClick={() => setZoom((z) => Math.min(2.2, z + 0.2))}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/90 text-slate-700 shadow hover:bg-white dark:bg-neutral-900/90 dark:text-neutral-200"
            >
              <ZoomIn className="h-4 w-4" />
            </button>
            <button
              aria-label="Herauszoomen"
              onClick={() => setZoom((z) => Math.max(0.65, z - 0.2))}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/90 text-slate-700 shadow hover:bg-white dark:bg-neutral-900/90 dark:text-neutral-200"
            >
              <ZoomOut className="h-4 w-4" />
            </button>
            <button
              aria-label="Ansicht zurücksetzen"
              onClick={() => {
                setYaw(-0.58);
                setPitch(0.66);
                setZoom(1);
              }}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/90 text-slate-700 shadow hover:bg-white dark:bg-neutral-900/90 dark:text-neutral-200"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          </div>

          {/* Hint + Legend */}
          <div className="pointer-events-none absolute top-3 left-3 flex flex-wrap gap-1.5 rounded-xl bg-white/85 px-2.5 py-1.5 text-[11px] font-medium shadow-sm backdrop-blur dark:bg-neutral-900/85">
            <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-green-500" /> Frei</span>
            <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-amber-500" /> Gleich</span>
            <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-red-500" /> Belegt</span>
            <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-blue-500" /> Deine VL</span>
            <span className="hidden text-slate-400 sm:inline">· Ziehen = Drehen · Klick = Details</span>
          </div>
        </div>
      </Card>

      {/* Detail Inspector */}
      {selectedRoom ? (
        <Card className="space-y-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <DoorOpen className="h-5 w-5 text-blue-600" />
                <h3 className="text-base font-semibold">Raum {selectedRoom.code}</h3>
                <Badge tone={STATUS_META[selectedRoom.status].tone}>
                  {selectedRoom.status === "free"
                    ? selectedRoom.freeMin === null
                      ? "Heute frei"
                      : `Frei · noch ${selectedRoom.freeMin} min`
                    : selectedRoom.status === "soon"
                      ? `Gleich belegt (in ${selectedRoom.freeMin} min)`
                      : STATUS_META[selectedRoom.status].label}
                </Badge>
                {selectedRoom.isPrinter && (
                  <Badge tone="teal">
                    <Printer className="mr-1 inline h-3 w-3" /> FollowMe
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                {selectedBuilding?.building.name} · {floorLabel(selectedRoom.floor)}
                {selectedRoom.note ? ` · ${selectedRoom.note}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {selectedFloor !== selectedRoom.floor && (
                <Button variant="ghost" className="px-2.5 py-1 text-xs" onClick={() => setSelectedFloor(selectedRoom.floor)}>
                  Etage {floorLabel(selectedRoom.floor)} zeigen
                </Button>
              )}
              <Button
                variant="ghost"
                className="px-2.5 py-1 text-xs"
                onClick={() => void openUrl(IS_IOS ? maps.apple : maps.google)}
              >
                <Navigation className="h-3.5 w-3.5" /> Route
              </Button>
            </div>
          </div>

          {selectedRoom.activeBooking && (
            <div className="rounded-xl bg-slate-900/[0.04] p-3 text-sm dark:bg-white/5">
              <div className="text-xs font-medium text-slate-500">Läuft gerade ({formatMinutes(selectedRoom.activeBooking.from)}–{formatMinutes(selectedRoom.activeBooking.to)})</div>
              <div className="font-medium">
                {selectedRoom.activeBooking.title ?? "Belegt laut S.A.M.-Vorlesungsverzeichnis"}
                {selectedRoom.activeBooking.lecturer ? ` · ${selectedRoom.activeBooking.lecturer}` : ""}
              </div>
            </div>
          )}

          {/* 08:00 - 20:00 Timeline */}
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] text-slate-400">
              <span>08:00</span>
              <span>Tagesbelegung ({WEEKDAYS[activeWeekday] ?? "Tag"})</span>
              <span>20:00</span>
            </div>
            <div className="relative h-5 overflow-hidden rounded-lg bg-green-500/20 dark:bg-green-500/15">
              {selectedRoom.bookings.map((bk, idx) => {
                const startPct = Math.max(0, ((bk.from - 8 * 60) / (12 * 60)) * 100);
                const endPct = Math.min(100, ((bk.to - 8 * 60) / (12 * 60)) * 100);
                if (endPct <= 0 || startPct >= 100) return null;
                return (
                  <div
                    key={idx}
                    title={`${formatMinutes(bk.from)}–${formatMinutes(bk.to)}${bk.title ? ` ${bk.title}` : ""}`}
                    className={cx("absolute top-0 bottom-0", bk.isMine ? "bg-blue-600" : "bg-red-500/80")}
                    style={{ left: `${startPct}%`, width: `${Math.max(1.5, endPct - startPct)}%` }}
                  />
                );
              })}
              {activeMinute >= 8 * 60 && activeMinute <= 20 * 60 && (
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-slate-900 dark:bg-white"
                  style={{ left: `${((activeMinute - 8 * 60) / (12 * 60)) * 100}%` }}
                />
              )}
            </div>
          </div>

          {selectedRoom.bookings.length > 0 ? (
            <ul className="divide-y divide-slate-900/5 text-xs dark:divide-white/5">
              {selectedRoom.bookings.map((bk, i) => (
                <li key={i} className="flex items-center justify-between py-1.5">
                  <span className="font-mono font-medium">
                    {formatMinutes(bk.from)} – {formatMinutes(bk.to)}
                  </span>
                  <span className="truncate pl-3 text-slate-600 dark:text-neutral-300">
                    {bk.title ?? "Belegt (VVZ)"}
                    {bk.lecturer ? ` · ${bk.lecturer}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-slate-500">
              {state.hasOccupancyData ? "Für diesen Wochentag keine Belegung eingetragen." : "Noch keine VVZ-Daten geladen – oben „VVZ laden“ drücken."}
            </p>
          )}
        </Card>
      ) : selectedBuilding ? (
        <Card className="space-y-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <Building2 className="h-5 w-5 text-blue-600" />
                <h3 className="text-base font-semibold">{selectedBuilding.building.name}</h3>
                <Badge tone="green">{selectedBuilding.freeCount} frei</Badge>
                <Badge tone="red">{selectedBuilding.occupiedCount + selectedBuilding.mineCount} belegt</Badge>
              </div>
              <p className="mt-0.5 text-xs text-slate-500">{selectedBuilding.building.subtitle}</p>
            </div>
            {selectedBuilding.building.printers.length > 0 && (
              <Badge tone="teal">
                <Printer className="mr-1 inline h-3 w-3" /> {selectedBuilding.building.printers.join(", ")}
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {Array.from({ length: selectedBuilding.building.floors }, (_, fl) => (
              <button
                key={fl}
                onClick={() => setSelectedFloor(fl)}
                className={cx(
                  "rounded-lg px-2.5 py-1 text-xs font-medium",
                  selectedFloor === fl ? "bg-blue-600 text-white" : "bg-slate-900/5 text-slate-600 dark:bg-white/10 dark:text-neutral-300",
                )}
              >
                {floorLabel(fl)}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {state.rooms
              .filter((r) => r.buildingId === selectedBuilding.building.id && (selectedFloor === "all" || r.floor === selectedFloor))
              .sort((a, z) => a.floor - z.floor || a.code.localeCompare(z.code, "de", { numeric: true }))
              .map((r) => (
                <button
                  key={r.id}
                  onClick={() => {
                    setSelection({ kind: "room", id: r.id });
                    setSelectedFloor(r.floor);
                  }}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-900/10 px-2.5 py-1 text-xs font-medium hover:bg-slate-900/5 dark:border-white/10 dark:hover:bg-white/10"
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: STATUS_META[r.status].top }}
                  />
                  {r.code}
                </button>
              ))}
          </div>
        </Card>
      ) : selectedCourtyard ? (
        <Card className="space-y-3 p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <Trees className="h-5 w-5 text-green-600" />
                <h3 className="text-base font-semibold">{selectedCourtyard.name}</h3>
              </div>
              <p className="mt-0.5 text-xs text-slate-500">{selectedCourtyard.subtitle}</p>
            </div>
            <Button variant="ghost" className="px-2.5 py-1 text-xs" onClick={() => void openUrl(IS_IOS ? maps.apple : maps.google)}>
              <MapPin className="h-3.5 w-3.5" /> Karte
            </Button>
          </div>
          <p className="text-sm text-slate-600 dark:text-neutral-300">{selectedCourtyard.description}</p>
          <div className="flex flex-wrap gap-1.5">
            {selectedCourtyard.amenities.map((a) => (
              <Badge key={a} tone="green">
                {a}
              </Badge>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
            <span>Angrenzend:</span>
            {selectedCourtyard.neighbors.map((nid) => {
              const b = state.buildings.find((x) => x.building.id === nid)?.building;
              if (!b) return null;
              return (
                <button
                  key={nid}
                  onClick={() => setSelection({ kind: "building", id: nid })}
                  className="rounded-lg bg-slate-900/5 px-2 py-1 font-medium text-slate-700 hover:bg-slate-900/10 dark:bg-white/10 dark:text-neutral-200"
                >
                  {b.name}
                </button>
              );
            })}
          </div>
        </Card>
      ) : (
        <Card className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
          <div>
            <div className="font-medium">
              {state.layout.name} · {formatMinutes(activeMinute)}
            </div>
            <div className="text-xs text-slate-500">
              {state.hasOccupancyData
                ? `${totalFreeNow} freie Räume · ${totalOccupiedNow} belegte Räume. Tippe auf ein Haus, einen Raum oder einen Hof.`
                : "Tippe auf „VVZ laden“, um die Live-Raumbelegung aller Häuser zu sehen, oder klicke direkt auf Gebäude und Höfe."}
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {state.buildings.map((s) => (
              <button
                key={s.building.id}
                onClick={() => setSelection({ kind: "building", id: s.building.id })}
                className="rounded-lg bg-slate-900/5 px-2.5 py-1 text-xs font-medium hover:bg-slate-900/10 dark:bg-white/10 dark:hover:bg-white/15"
              >
                {s.building.house}
              </button>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
