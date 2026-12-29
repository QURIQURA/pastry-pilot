import { useEffect, useMemo, useRef, useState } from "react";
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { Maximize2, Minus, Plus } from "lucide-react";
import { displayTitle } from "@/lib/thoughts/links";
import {
  NOTE_TYPES,
  UNTYPED_COLOR,
  noteColor,
  relationshipLabel,
  themeDescendants,
  type ThoughtIndex,
} from "@/lib/thoughts/data";

interface GNode extends SimulationNodeDatum {
  id: string;
  label: string;
  type: string | null;
  degree: number;
}
interface GLink extends SimulationLinkDatum<GNode> {
  id: string;
  rel: string | null;
  description: string;
}

interface Props {
  index: ThoughtIndex;
  onOpenNote: (id: string) => void;
  /** Start in local mode around this note. */
  focusNoteId?: string | null;
  /** Lock to a theme (and its subthemes). */
  themeId?: string | null;
  height?: number | string;
  compact?: boolean;
}

export function GraphView({
  index,
  onOpenNote,
  focusNoteId,
  themeId: lockedTheme,
  height = "100%",
  compact,
}: Props) {
  const [mode, setMode] = useState<"all" | "local">(focusNoteId ? "local" : "all");
  const [depth, setDepth] = useState(1);
  const [themeFilter, setThemeFilter] = useState<string>(lockedTheme ?? "");
  const [hiddenTypes, setHiddenTypes] = useState<Set<string>>(new Set());
  const [showOrphans, setShowOrphans] = useState(true);
  const [showEdgeLabels, setShowEdgeLabels] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const [hoverEdge, setHoverEdge] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(focusNoteId ?? null);

  useEffect(() => setSelected(focusNoteId ?? null), [focusNoteId]);
  useEffect(() => setThemeFilter(lockedTheme ?? ""), [lockedTheme]);

  /* ---------- which notes and links are visible ---------- */
  const { nodes, links } = useMemo(() => {
    let ids = new Set(index.notes.filter((n) => !n.archived).map((n) => n.id));
    if (themeFilter) {
      const themes = themeDescendants(themeFilter, index.themes);
      ids = new Set(
        [...ids].filter((id) => (index.themesOfNote.get(id) ?? []).some((t) => themes.has(t))),
      );
    }
    ids = new Set(
      [...ids].filter((id) => !hiddenTypes.has(index.noteById.get(id)?.note_type ?? "__none")),
    );
    let ls = index.links.filter((l) => ids.has(l.source_note_id) && ids.has(l.target_note_id));
    if (mode === "local" && selected) {
      const keep = new Set([selected]);
      for (let d = 0; d < depth; d++) {
        for (const l of index.links) {
          if (keep.has(l.source_note_id)) keep.add(l.target_note_id);
          if (keep.has(l.target_note_id)) keep.add(l.source_note_id);
        }
      }
      ids = new Set(
        [...keep].filter((id) => index.noteById.get(id) && !index.noteById.get(id)!.archived),
      );
      if (themeFilter || hiddenTypes.size)
        ids = new Set(
          [...ids].filter(
            (id) =>
              id === selected || !hiddenTypes.has(index.noteById.get(id)?.note_type ?? "__none"),
          ),
        );
      ls = index.links.filter((l) => ids.has(l.source_note_id) && ids.has(l.target_note_id));
    }
    const degree = new Map<string, number>();
    for (const l of ls) {
      degree.set(l.source_note_id, (degree.get(l.source_note_id) ?? 0) + 1);
      degree.set(l.target_note_id, (degree.get(l.target_note_id) ?? 0) + 1);
    }
    if (!showOrphans) ids = new Set([...ids].filter((id) => degree.get(id) || id === selected));
    const ns: GNode[] = [...ids].map((id) => {
      const n = index.noteById.get(id)!;
      return { id, label: displayTitle(n), type: n.note_type, degree: degree.get(id) ?? 0 };
    });
    const gl: GLink[] = ls.map((l) => ({
      id: l.id,
      source: l.source_note_id,
      target: l.target_note_id,
      rel: l.relationship_type,
      description: l.description,
    }));
    return { nodes: ns, links: gl };
  }, [index, themeFilter, hiddenTypes, mode, selected, depth, showOrphans]);

  /* ---------- simulation ---------- */
  const simRef = useRef<Simulation<GNode, GLink> | null>(null);
  const posRef = useRef(new Map<string, { x: number; y: number }>());
  const [, setTick] = useState(0);
  const [simNodes, setSimNodes] = useState<GNode[]>([]);
  const [simLinks, setSimLinks] = useState<GLink[]>([]);

  useEffect(() => {
    const ns = nodes.map((n) => ({ ...n, ...(posRef.current.get(n.id) ?? {}) }));
    const ls = links.map((l) => ({ ...l }));
    const sim = forceSimulation<GNode>(ns)
      .force(
        "link",
        forceLink<GNode, GLink>(ls)
          .id((d) => d.id)
          .distance(80)
          .strength(0.6),
      )
      .force("charge", forceManyBody().strength(-220))
      .force("center", forceCenter(0, 0))
      .force("x", forceX(0).strength(0.04))
      .force("y", forceY(0).strength(0.04))
      .force(
        "collide",
        forceCollide<GNode>((d) => 10 + Math.sqrt(d.degree) * 3),
      );
    let raf = 0;
    sim.on("tick", () => {
      for (const n of ns) posRef.current.set(n.id, { x: n.x ?? 0, y: n.y ?? 0 });
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          setTick((t) => t + 1);
        });
    });
    simRef.current = sim;
    setSimNodes(ns);
    setSimLinks(ls);
    return () => {
      sim.stop();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [nodes, links]);

  /* ---------- zoom / pan / drag ---------- */
  const svgRef = useRef<SVGSVGElement>(null);
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const drag = useRef<
    | { kind: "pan"; sx: number; sy: number; vx: number; vy: number; moved: boolean }
    | { kind: "node"; node: GNode; moved: boolean; sx: number; sy: number }
    | null
  >(null);

  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const toGraph = (clientX: number, clientY: number) => {
    const r = svgRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    return {
      x: (clientX - r.left - r.width / 2 - v.x) / v.k,
      y: (clientY - r.top - r.height / 2 - v.y) / v.k,
    };
  };

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const px = e.clientX - r.left - r.width / 2;
      const py = e.clientY - r.top - r.height / 2;
      setView((v) => {
        const k = Math.min(4, Math.max(0.15, v.k * Math.exp(-e.deltaY * 0.0015)));
        return { k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k };
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const fit = () => {
    const el = svgRef.current;
    if (!el || !simNodes.length) return setView({ x: 0, y: 0, k: 1 });
    const xs = simNodes.map((n) => n.x ?? 0);
    const ys = simNodes.map((n) => n.y ?? 0);
    const w = Math.max(...xs) - Math.min(...xs) + 120;
    const h = Math.max(...ys) - Math.min(...ys) + 120;
    const r = el.getBoundingClientRect();
    const k = Math.min(2, Math.max(0.15, Math.min(r.width / w, r.height / h)));
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
    const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
    setView({ k, x: -cx * k, y: -cy * k });
  };

  const onPointerDownBg = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    drag.current = {
      kind: "pan",
      sx: e.clientX,
      sy: e.clientY,
      vx: view.x,
      vy: view.y,
      moved: false,
    };
  };
  const onPointerDownNode = (e: React.PointerEvent, n: GNode) => {
    e.stopPropagation();
    svgRef.current?.setPointerCapture?.(e.pointerId);
    drag.current = { kind: "node", node: n, moved: false, sx: e.clientX, sy: e.clientY };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (d.kind === "pan") {
      if (Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) > 3) d.moved = true;
      setView((v) => ({ ...v, x: d.vx + e.clientX - d.sx, y: d.vy + e.clientY - d.sy }));
    } else {
      if (!d.moved && Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) < 4) return;
      if (!d.moved) simRef.current?.alphaTarget(0.3).restart();
      d.moved = true;
      const p = toGraph(e.clientX, e.clientY);
      d.node.fx = p.x;
      d.node.fy = p.y;
    }
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.kind === "node") {
      simRef.current?.alphaTarget(0);
      d.node.fx = null;
      d.node.fy = null;
      if (!d.moved) {
        if (selected === d.node.id) onOpenNote(d.node.id);
        else setSelected(d.node.id);
      }
    } else if (!d.moved) {
      setSelected(null);
    }
  };

  /* ---------- highlight ---------- */
  const focus = hover ?? selected;
  const neighbors = useMemo(() => {
    if (!focus) return null;
    const s = new Set([focus]);
    for (const l of simLinks) {
      const a = typeof l.source === "object" ? (l.source as GNode).id : String(l.source);
      const b = typeof l.target === "object" ? (l.target as GNode).id : String(l.target);
      if (a === focus) s.add(b);
      if (b === focus) s.add(a);
    }
    return s;
  }, [focus, simLinks]);

  const showAllLabels = view.k > 0.9 || simNodes.length <= 40;
  const selectedNote = selected ? index.noteById.get(selected) : null;
  const usedTypes = new Set(index.notes.map((n) => n.note_type ?? "__none"));
  const typeChips = [
    ...NOTE_TYPES.map((t) => ({ key: t.key as string, label: t.label, color: t.color })),
    { key: "__none", label: "No type", color: UNTYPED_COLOR },
  ].filter((t) => usedTypes.has(t.key));

  const hoveredLink = hoverEdge ? simLinks.find((l) => l.id === hoverEdge) : null;

  return (
    <div className="relative flex flex-col h-full min-h-0" style={{ height }}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border px-3 py-2 text-xs">
        <div className="flex border border-border">
          <button
            type="button"
            onClick={() => setMode("all")}
            className={`px-2 py-0.5 ${mode === "all" ? "bg-foreground text-background" : ""}`}
          >
            All
          </button>
          <button
            type="button"
            onClick={() => setMode("local")}
            disabled={!selected}
            title={selected ? "Only notes near the selected note" : "Select a note first"}
            className={`px-2 py-0.5 disabled:opacity-40 ${mode === "local" ? "bg-foreground text-background" : ""}`}
          >
            Local
          </button>
        </div>
        {mode === "local" && (
          <label className="flex items-center gap-1 text-muted-foreground">
            Depth
            <select
              value={depth}
              onChange={(e) => setDepth(Number(e.target.value))}
              className="border border-border bg-card px-1"
            >
              <option value={1}>1</option>
              <option value={2}>2</option>
              <option value={3}>3</option>
            </select>
          </label>
        )}
        {!lockedTheme && (
          <select
            value={themeFilter}
            onChange={(e) => setThemeFilter(e.target.value)}
            className="border border-border bg-card px-1 py-0.5 max-w-40"
          >
            <option value="">All themes</option>
            {index.themes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        )}
        <label className="flex items-center gap-1 text-muted-foreground">
          <input
            type="checkbox"
            className="accent-foreground"
            checked={showOrphans}
            onChange={(e) => setShowOrphans(e.target.checked)}
          />
          Unlinked notes
        </label>
        <label className="flex items-center gap-1 text-muted-foreground">
          <input
            type="checkbox"
            className="accent-foreground"
            checked={showEdgeLabels}
            onChange={(e) => setShowEdgeLabels(e.target.checked)}
          />
          Relationship labels
        </label>
        {!compact && (
          <div className="flex flex-wrap gap-1">
            {typeChips.map((t) => {
              const off = hiddenTypes.has(t.key);
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() =>
                    setHiddenTypes((s) => {
                      const n = new Set(s);
                      if (off) n.delete(t.key);
                      else n.add(t.key);
                      return n;
                    })
                  }
                  className={`flex items-center gap-1 border px-1.5 py-0.5 ${off ? "border-dashed border-border text-muted-foreground/60" : "border-border"}`}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{
                      background: off ? "transparent" : t.color,
                      border: `1px solid ${t.color}`,
                    }}
                  />
                  {t.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="relative flex-1 min-h-0">
        <svg
          ref={svgRef}
          className="h-full w-full touch-none select-none cursor-grab active:cursor-grabbing"
          onPointerDown={onPointerDownBg}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <defs>
            <marker
              id="thought-arrow"
              viewBox="0 0 10 10"
              refX="10"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path
                d="M 0 0 L 10 5 L 0 10 z"
                fill="currentColor"
                className="text-muted-foreground"
              />
            </marker>
          </defs>
          <g
            transform={`translate(${size.w / 2 + view.x},${size.h / 2 + view.y}) scale(${view.k})`}
          >
            {simLinks.map((l) => {
              const s = l.source as GNode;
              const t = l.target as GNode;
              if (s.x == null || t.x == null) return null;
              const dim =
                neighbors &&
                !(neighbors.has(s.id) && neighbors.has(t.id) && (s.id === focus || t.id === focus));
              const dx = t.x! - s.x!;
              const dy = t.y! - s.y!;
              const len = Math.hypot(dx, dy) || 1;
              const rt = 5 + Math.sqrt(t.degree) * 2.2 + 2;
              const x2 = t.x! - (dx / len) * rt;
              const y2 = t.y! - (dy / len) * rt;
              const rel = relationshipLabel(l.rel);
              return (
                <g key={l.id} opacity={dim ? 0.12 : 1}>
                  <line
                    x1={s.x}
                    y1={s.y}
                    x2={x2}
                    y2={y2}
                    stroke={hoverEdge === l.id ? "var(--foreground)" : "var(--border)"}
                    strokeWidth={(rel ? 1.4 : 1) / Math.sqrt(view.k)}
                    strokeDasharray={rel === "Contradicts" ? "4 3" : undefined}
                    markerEnd="url(#thought-arrow)"
                  />
                  <line
                    x1={s.x}
                    y1={s.y}
                    x2={t.x}
                    y2={t.y}
                    stroke="transparent"
                    strokeWidth={10 / view.k}
                    onPointerEnter={() => setHoverEdge(l.id)}
                    onPointerLeave={() => setHoverEdge(null)}
                  />
                  {rel &&
                    (showEdgeLabels ||
                      hoverEdge === l.id ||
                      (!!focus && (s.id === focus || t.id === focus))) && (
                      <text
                        x={(s.x! + t.x!) / 2}
                        y={(s.y! + t.y!) / 2 - 3}
                        textAnchor="middle"
                        fontSize={9 / Math.sqrt(view.k)}
                        className="fill-muted-foreground pointer-events-none"
                        style={{
                          paintOrder: "stroke",
                          stroke: "var(--background)",
                          strokeWidth: 3,
                        }}
                      >
                        {rel}
                      </text>
                    )}
                </g>
              );
            })}
            {simNodes.map((n) => {
              if (n.x == null) return null;
              const r = 5 + Math.sqrt(n.degree) * 2.2;
              const dim = neighbors && !neighbors.has(n.id);
              const isSel = n.id === selected;
              const showLabel = showAllLabels || (neighbors?.has(n.id) ?? false);
              return (
                <g
                  key={n.id}
                  transform={`translate(${n.x},${n.y})`}
                  opacity={dim ? 0.18 : 1}
                  className="cursor-pointer"
                  onPointerDown={(e) => onPointerDownNode(e, n)}
                  onPointerEnter={() => setHover(n.id)}
                  onPointerLeave={() => setHover(null)}
                  onDoubleClick={() => onOpenNote(n.id)}
                >
                  <circle
                    r={r}
                    fill={noteColor(n.type)}
                    stroke={isSel ? "var(--foreground)" : "var(--background)"}
                    strokeWidth={isSel ? 2 : 1.2}
                  />
                  {showLabel && (
                    <text
                      y={r + 11 / Math.sqrt(view.k)}
                      textAnchor="middle"
                      fontSize={11 / Math.sqrt(view.k)}
                      className="fill-foreground pointer-events-none"
                      style={{ paintOrder: "stroke", stroke: "var(--background)", strokeWidth: 3 }}
                    >
                      {n.label.length > 28 ? `${n.label.slice(0, 28)}…` : n.label}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>

        {!simNodes.length && (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground pointer-events-none">
            No notes match these filters.
          </div>
        )}

        <div className="absolute right-2 top-2 flex flex-col border border-border bg-card">
          <button
            type="button"
            className="p-1.5 hover:bg-muted"
            onClick={() => setView((v) => ({ ...v, k: Math.min(4, v.k * 1.25) }))}
            aria-label="Zoom in"
          >
            <Plus size={13} />
          </button>
          <button
            type="button"
            className="p-1.5 hover:bg-muted"
            onClick={() => setView((v) => ({ ...v, k: Math.max(0.15, v.k / 1.25) }))}
            aria-label="Zoom out"
          >
            <Minus size={13} />
          </button>
          <button type="button" className="p-1.5 hover:bg-muted" onClick={fit} aria-label="Fit">
            <Maximize2 size={13} />
          </button>
        </div>

        {hoveredLink && (
          <div className="absolute left-2 top-2 max-w-xs card-flat px-3 py-2 text-xs pointer-events-none">
            <p>
              {(hoveredLink.source as GNode).label} → {(hoveredLink.target as GNode).label}
            </p>
            <p className="label-caps text-muted-foreground mt-0.5">
              {relationshipLabel(hoveredLink.rel) ?? "Linked"}
            </p>
            {hoveredLink.description && (
              <p className="mt-1 text-muted-foreground">{hoveredLink.description}</p>
            )}
          </div>
        )}

        {selectedNote && !hoveredLink && (
          <div className="absolute left-2 bottom-2 max-w-xs card-flat px-3 py-2 text-xs">
            <p className="truncate">{displayTitle(selectedNote)}</p>
            <p className="text-muted-foreground mt-0.5">
              {index.outgoing.get(selectedNote.id)?.length ?? 0} outgoing ·{" "}
              {index.incoming.get(selectedNote.id)?.length ?? 0} backlinks
            </p>
            <button
              type="button"
              onClick={() => onOpenNote(selectedNote.id)}
              className="mt-1 label-caps underline"
            >
              Open note
            </button>
          </div>
        )}
      </div>
      <p className="px-3 py-1 text-[10px] text-muted-foreground border-t border-border">
        Click a node to highlight its connections, click again or double-click to open. Drag nodes,
        scroll to zoom, drag the background to pan.
      </p>
    </div>
  );
}
