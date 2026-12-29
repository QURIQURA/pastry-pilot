import { useEffect, useMemo, useRef, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import {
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
import {
  ArrowLeft,
  Check,
  GitFork,
  Grid2x2,
  Images,
  Maximize2,
  Minus,
  Plus,
  SlidersHorizontal,
  Square,
} from "lucide-react";
import { displayTitle } from "@/lib/thoughts/links";
import {
  NOTE_TYPES,
  UNTYPED_COLOR,
  noteColor,
  noteTypeMeta,
  relationshipLabel,
  themeDescendants,
  type ThoughtIndex,
} from "@/lib/thoughts/data";
import {
  GRAPH_KINDS,
  GRAPH_VIEWS,
  buildGraph,
  daysSince,
  filterGraph,
  isInProgress,
  noteNode,
  pickLabels,
  shorten,
  type GraphItem,
  type GraphKind,
  type GraphView as ViewKey,
  type LabelBox,
} from "@/lib/thoughts/graph";
import { graphMemory, type GraphSettings, type Pan } from "@/lib/thoughts/graph-state";
import { designMoodboardItemsQuery } from "@/lib/boards/backend";
import { plannerTaskHref } from "@/lib/boards/planner";
import {
  boardElements,
  boardKind,
  itemElements,
  useWorkspace,
  useWorkspaceTasks,
  type BoardElement,
  type BoardKind,
} from "@/lib/boards/workspace";
import type { OpenBoard } from "@/components/boards/BoardList";
import { TypeDot } from "./bits";
import { PeriodSelect, usePeriod } from "./PeriodSelect";

interface GNode extends SimulationNodeDatum {
  id: string;
  degree: number;
}
interface GLink extends SimulationLinkDatum<GNode> {
  id: string;
}

interface Props {
  index: ThoughtIndex;
  onOpenNote: (id: string) => void;
  onOpenBoard?: OpenBoard | undefined;
  /** Start with the local graph around this note id, or board as "b:<id>". */
  focus?: string | null;
  /** Lock to a theme (and its subthemes). */
  themeId?: string | null;
  height?: number | string;
  compact?: boolean;
}

const KIND_ICON = { MOOD: Images, MIND: GitFork, MATRIX: Grid2x2 } as const;
const kindMeta = (k: GraphKind) => GRAPH_KINDS.find((x) => x.key === k);
const itemColor = (i: GraphItem) =>
  i.kind === "NOTE"
    ? noteColor(i.noteType)
    : (kindMeta(i.kind === "ELEMENT" ? (i.boardKind as GraphKind) : i.kind)?.color ??
      UNTYPED_COLOR);
const kindLabel = (i: GraphItem) =>
  i.kind === "NOTE"
    ? (noteTypeMeta(i.noteType)?.label ?? "Note")
    : i.kind === "TASK"
      ? `Planner task · ${i.done ? "done" : "open"}`
      : i.kind === "ELEMENT"
        ? `${boardKind(i.boardKind ?? "").label} ${boardKind(i.boardKind ?? "").element}`
        : boardKind(i.kind).label;
const radius = (i: GraphItem, degree: number) =>
  i.kind === "ELEMENT"
    ? 4
    : i.kind === "TASK"
      ? 6
      : i.kind === "NOTE"
        ? 5 + Math.sqrt(degree) * 2.2
        : 10 + Math.sqrt(degree) * 1.5;
const ago = (iso: string) => {
  const d = Math.floor(daysSince(iso, Date.now()));
  return d < 1 ? "today" : d === 1 ? "yesterday" : `${d} days ago`;
};
const MIN_ZOOM = 0.15;
const zoomed = (v: Pan, factor: number): Pan => {
  const k = Math.min(4, Math.max(MIN_ZOOM, v.k * factor));
  return { k, x: (v.x * k) / v.k, y: (v.y * k) / v.k };
};
const toggled = (list: string[], key: string) =>
  list.includes(key) ? list.filter((x) => x !== key) : [...list, key];

const ctl = "border border-border bg-card px-1 py-0.5";

export function GraphView({
  index,
  onOpenNote,
  onOpenBoard,
  focus: focusId = null,
  themeId: lockedTheme,
  height = "100%",
  compact,
}: Props) {
  const router = useRouter();
  const focus = focusId ? (focusId.startsWith("b:") ? focusId : noteNode(focusId)) : null;
  const mem = graphMemory(lockedTheme ? `theme:${lockedTheme}` : "library", focus);
  const [, redraw] = useState(0);
  const s = mem.settings;
  const set = (p: Partial<GraphSettings>) => {
    mem.settings = { ...mem.settings, ...p };
    redraw((x) => x + 1);
  };
  const mode = s.center ? "local" : "all";
  const pan = mem.pan[mode] ?? { x: 0, y: 0, k: 1 };
  /** Any move by the person stops the graph from fitting itself to the screen again. */
  const setPan = (p: Pan) => {
    mem.pan[mode] = p;
    redraw((x) => x + 1);
  };

  const [recentDays, setRecentDays] = usePeriod("recent");
  const [forgottenDays, setForgottenDays] = usePeriod("forgotten");
  const [q, setQ] = useState("");
  const [showFilters, setShowFilters] = useState(
    () => typeof window !== "undefined" && window.innerWidth >= 900,
  );
  const [hover, setHover] = useState<string | null>(null);
  const [hoverEdge, setHoverEdge] = useState<string | null>(null);

  /* ---------- the whole graph ---------- */
  const ws = useWorkspace();
  const { tasks, error: taskError } = useWorkspaceTasks(ws);
  const expandedMood = ws.boards.filter((b) => b.kind === "MOOD" && s.expanded.includes(b.id));
  const moodItems = useQueries({
    queries: expandedMood.map((b) => designMoodboardItemsQuery(b.id)),
    combine: (r) => r.map((x) => x.data),
  });
  const moodElements = useMemo(() => {
    const m = new Map<string, BoardElement[]>();
    expandedMood.forEach((b, i) => {
      const rows = moodItems[i];
      if (rows) m.set(b.id, itemElements(rows));
    });
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moodItems, s.expanded]);
  const whole = useMemo(
    () =>
      buildGraph({
        index,
        boards: onOpenBoard ? ws.boards : [],
        links: ws.links,
        boardThemes: ws.boardThemes,
        boardTags: ws.boardTags,
        tasks,
        expanded: new Set(s.expanded),
        elementsOf: (b) => (b.kind === "MOOD" ? moodElements.get(b.id) : boardElements(b)),
        titleOf: displayTitle,
      }),
    [index, ws, tasks, s.expanded, moodElements, onOpenBoard],
  );

  /* ---------- what is visible ---------- */
  const themeKey = lockedTheme ?? s.theme;
  const shown = useMemo(
    () =>
      filterGraph(
        whole,
        {
          ...s,
          themes: themeKey ? themeDescendants(themeKey, index.themes) : null,
          tag: s.tag || null,
          recentDays,
          forgottenDays,
        },
        Date.now(),
      ),
    [whole, s, themeKey, index.themes, recentDays, forgottenDays],
  );
  const degree = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of shown.edges) {
      m.set(e.a, (m.get(e.a) ?? 0) + 1);
      m.set(e.b, (m.get(e.b) ?? 0) + 1);
    }
    return m;
  }, [shown]);
  /** The layout only starts again when items or connections really changed. */
  const shape = useMemo(
    () => JSON.stringify([[...shown.items.keys()], shown.edges.map((e) => [e.id, e.a, e.b])]),
    [shown],
  );

  /* ---------- layout ---------- */
  const svgRef = useRef<SVGSVGElement>(null);
  const simRef = useRef<Simulation<GNode, GLink> | null>(null);
  const [nodes, setNodes] = useState<GNode[]>([]);

  const fitTo = (ns: GNode[]): Pan | null => {
    const el = svgRef.current;
    if (!el || !ns.length) return null;
    const xs = ns.map((n) => n.x ?? 0);
    const ys = ns.map((n) => n.y ?? 0);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const r = el.getBoundingClientRect();
    const k = Math.min(
      1.4,
      Math.max(MIN_ZOOM, Math.min(r.width / (x1 - x0 + 140), r.height / (y1 - y0 + 110))),
    );
    return { k, x: (-(x0 + x1) / 2) * k, y: (-(y0 + y1) / 2) * k };
  };
  const autoFit = useRef(!mem.pan[mode]);
  const fittedFor = useRef(`${mode}:${s.center}`);

  useEffect(() => {
    const [keys, links] = JSON.parse(shape) as [string[], [string, string, string][]];
    const saved = mem.positions[mode];
    const ns: GNode[] = keys.map((id) => ({ id, degree: degree.get(id) ?? 0, ...saved.get(id) }));
    const fresh = ns.filter((n) => n.x === undefined).length;
    // A new item starts next to something it is connected to, not in the middle of the graph.
    const byId = new Map(ns.map((n) => [n.id, n]));
    if (fresh < ns.length)
      for (const [, a, b] of links)
        for (const [x, y] of [
          [byId.get(a)!, byId.get(b)!],
          [byId.get(b)!, byId.get(a)!],
        ] as const)
          if (x.x === undefined && y.x !== undefined) {
            x.x = y.x + 20 * Math.cos(ns.indexOf(x));
            x.y = y.y! + 20 * Math.sin(ns.indexOf(x));
          }
    const ls: GLink[] = links.map(([id, source, target]) => ({ id, source, target }));
    const sim = forceSimulation<GNode>(ns)
      .force(
        "link",
        forceLink<GNode, GLink>(ls)
          .id((d) => d.id)
          .distance((l) => ((l.target as GNode).id.startsWith("e:") ? 45 : 80))
          .strength(0.6),
      )
      .force("charge", forceManyBody().strength(-220).distanceMax(600))
      .force("x", forceX(0).strength(0.05))
      .force("y", forceY(0).strength(0.05))
      .force(
        "collide",
        forceCollide<GNode>((d) => 14 + Math.sqrt(d.degree) * 3),
      )
      .stop();
    const save = () => {
      for (const n of ns) saved.set(n.id, { x: n.x ?? 0, y: n.y ?? 0 });
    };
    // Settle before drawing, so the graph does not swim around on arrival.
    if (fresh) {
      if (fresh < ns.length / 3) sim.alpha(0.3);
      sim.tick(ns.length > 500 ? 90 : 220);
      save();
    }
    let raf = 0;
    sim.on("tick", () => {
      save();
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          redraw((t) => t + 1);
        });
    });
    simRef.current = sim;
    setNodes(ns);
    const place = `${mode}:${s.center}`;
    if (fittedFor.current !== place) {
      fittedFor.current = place;
      autoFit.current = !mem.pan[mode];
    }
    if (autoFit.current || !mem.pan[mode]) {
      mem.pan[mode] = fitTo(ns);
      redraw((t) => t + 1);
    }
    return () => {
      sim.stop();
      if (raf) cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape, mode, s.center]);

  /* ---------- zoom / pan / drag ---------- */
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

  const move = (p: Pan) => {
    autoFit.current = false;
    setPan(p);
  };
  const wheel = useRef<(e: WheelEvent) => void>(() => undefined);
  wheel.current = (e) => {
    e.preventDefault();
    const r = svgRef.current!.getBoundingClientRect();
    const px = e.clientX - r.left - r.width / 2;
    const py = e.clientY - r.top - r.height / 2;
    const k = Math.min(4, Math.max(MIN_ZOOM, pan.k * Math.exp(-e.deltaY * 0.0015)));
    move({ k, x: px - ((px - pan.x) * k) / pan.k, y: py - ((py - pan.y) * k) / pan.k });
  };
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const on = (e: WheelEvent) => wheel.current(e);
    el.addEventListener("wheel", on, { passive: false });
    return () => el.removeEventListener("wheel", on);
  }, []);
  const fit = () => {
    mem.pan[mode] = fitTo(nodes);
    redraw((x) => x + 1);
  };

  /* ---------- open, select, local graph ---------- */
  const openedAt = useRef(0);
  const open = (i: GraphItem) => {
    // The second half of a double-click must not open it twice.
    if (Date.now() - openedAt.current < 700) return;
    openedAt.current = Date.now();
    if (i.kind === "NOTE") onOpenNote(i.id);
    else if (i.kind === "TASK") {
      const href = plannerTaskHref(i.id);
      if (href.startsWith("/")) router.history.push(href);
      else window.open(href, "_blank", "noopener");
    } else if (i.kind === "ELEMENT") onOpenBoard?.(i.boardKind as BoardKind, i.boardId!, i.id);
    else onOpenBoard?.(i.kind, i.id);
  };
  const goLocal = (key: string) => {
    if (key === s.center) return;
    mem.pan.local = null;
    set({ center: key, selected: key, trail: s.center ? [...s.trail, s.center] : [] });
  };
  const leaveLocal = () => set({ center: null, trail: [] });
  const backLocal = () => {
    const prev = s.trail.at(-1);
    if (!prev) return leaveLocal();
    mem.pan.local = null;
    set({ center: prev, selected: prev, trail: s.trail.slice(0, -1) });
  };
  /** Select an item and bring it to the middle. */
  const reveal = (key: string) => {
    const p = mem.positions[mode].get(key);
    if (p) {
      const k = Math.max(pan.k, 0.9);
      move({ k, x: -p.x * k, y: -p.y * k });
    }
    set({ selected: key });
  };

  const onPointerDownBg = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    drag.current = {
      kind: "pan",
      sx: e.clientX,
      sy: e.clientY,
      vx: pan.x,
      vy: pan.y,
      moved: false,
    };
  };
  const onPointerDownNode = (e: React.PointerEvent, node: GNode) => {
    e.stopPropagation();
    svgRef.current?.setPointerCapture?.(e.pointerId);
    drag.current = { kind: "node", node, moved: false, sx: e.clientX, sy: e.clientY };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const far = Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) > 4;
    if (!d.moved && !far) return;
    if (d.kind === "pan") {
      d.moved = true;
      move({ ...pan, x: d.vx + e.clientX - d.sx, y: d.vy + e.clientY - d.sy });
    } else {
      if (!d.moved) simRef.current?.alphaTarget(0.3).restart();
      d.moved = true;
      autoFit.current = false;
      const r = svgRef.current!.getBoundingClientRect();
      d.node.fx = (e.clientX - r.left - r.width / 2 - pan.x) / pan.k;
      d.node.fy = (e.clientY - r.top - r.height / 2 - pan.y) / pan.k;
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
      if (d.moved) return;
      const i = shown.items.get(d.node.id);
      if (i && s.selected === i.key) open(i);
      else set({ selected: d.node.id });
    } else if (!d.moved) set({ selected: null });
  };

  /* ---------- highlight and labels ---------- */
  const selected = s.selected ? (shown.items.get(s.selected) ?? null) : null;
  const active = (hover && shown.items.has(hover) ? hover : null) ?? selected?.key ?? null;
  const near = useMemo(() => {
    if (!active) return null;
    const out = new Set([active]);
    for (const e of shown.edges) {
      if (e.a === active) out.add(e.b);
      if (e.b === active) out.add(e.a);
    }
    return out;
  }, [active, shown]);
  const term = q.trim().toLowerCase();
  const matches = useMemo(
    () =>
      term ? [...shown.items.values()].filter((i) => i.title.toLowerCase().includes(term)) : null,
    [term, shown],
  );
  const matchKeys = matches && new Set(matches.map((i) => i.key));
  const lit = matchKeys ?? near;

  const at = new Map(nodes.map((n) => [n.id, n]));
  const fontSize = 11 * Math.min(1.4, Math.max(0.85, Math.sqrt(pan.k)));
  const labels = (() => {
    if (!size.w) return new Set<string>();
    const rank = (n: GNode) =>
      n.id === active
        ? 1e6
        : n.id === selected?.key
          ? 1e5
          : near?.has(n.id) || matchKeys?.has(n.id)
            ? 1e4 + n.degree
            : n.degree +
              (shown.items.get(n.id)?.pinned ? 3 : 0) +
              (n.id.startsWith("b:") ? 3 : 0) -
              (shown.items.get(n.id)?.kind === "ELEMENT" ? 2 : 0);
    const boxes: (LabelBox & { rank: number })[] = [];
    for (const n of nodes) {
      const i = shown.items.get(n.id);
      if (!i || n.x == null) continue;
      const force = n.id === active || n.id === selected?.key;
      if (!s.labels && !force && !near?.has(n.id)) continue;
      if (lit && !lit.has(n.id) && !force) continue;
      boxes.push({
        key: n.id,
        x: size.w / 2 + pan.x + n.x * pan.k,
        y: size.h / 2 + pan.y + n.y! * pan.k + radius(i, n.degree) * pan.k + 3,
        text: shorten(i.title),
        size: fontSize,
        force,
        rank: rank(n),
      });
    }
    return pickLabels(
      boxes.sort((a, b) => b.rank - a.rank),
      size.w,
      size.h,
      nodes.map((n) => ({
        x: size.w / 2 + pan.x + (n.x ?? 0) * pan.k,
        y: size.h / 2 + pan.y + (n.y ?? 0) * pan.k,
      })),
    );
  })();

  const edgeInfo = hoverEdge ? shown.edges.find((e) => e.id === hoverEdge) : null;
  const connected = selected
    ? [
        ...new Set(
          whole.edges.flatMap((e) =>
            e.a === selected.key ? [e.b] : e.b === selected.key ? [e.a] : [],
          ),
        ),
      ]
        .map((k) => whole.items.get(k)!)
        .filter((i) => s.archived || !i.archived)
    : [];
  const isBoard = selected && selected.kind in KIND_ICON;
  const usedTypes = new Set(index.notes.map((n) => n.note_type ?? "__none"));
  const typeChips = [
    ...NOTE_TYPES.map((t) => ({ key: t.key as string, label: t.label, color: t.color })),
    { key: "__none", label: "No type", color: UNTYPED_COLOR },
  ].filter((t) => usedTypes.has(t.key));
  const viewMeta = GRAPH_VIEWS.find((v) => v.key === s.view)!;
  const centerItem = s.center ? whole.items.get(s.center) : null;
  const period =
    s.center || lockedTheme ? null : s.view === "recent" || s.view === "forgotten" ? s.view : null;

  const check = (label: string, key: "unlinked" | "labels" | "relationships" | "archived") => (
    <label className="flex items-center gap-1 text-muted-foreground">
      <input
        type="checkbox"
        className="accent-foreground"
        checked={s[key]}
        onChange={(e) => set({ [key]: e.target.checked })}
      />
      {label}
    </label>
  );
  const chip = (
    key: string,
    label: string,
    color: string,
    off: boolean,
    onClick: () => void,
    square = false,
  ) => (
    <button
      key={key}
      type="button"
      aria-pressed={!off}
      onClick={onClick}
      className={`flex items-center gap-1 border px-1.5 py-0.5 ${off ? "border-dashed border-border text-muted-foreground/60" : "border-border"}`}
    >
      <span
        className={`h-1.5 w-1.5 ${square ? "" : "rounded-full"}`}
        style={{ background: off ? "transparent" : color, border: `1px solid ${color}` }}
      />
      {label}
    </button>
  );

  return (
    <div className="relative flex flex-col h-full min-h-0" style={{ height }}>
      <div className="space-y-1.5 border-b border-border px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          {centerItem ? (
            <>
              {s.trail.length > 0 && (
                <button
                  type="button"
                  onClick={backLocal}
                  className={`${ctl} flex items-center`}
                  aria-label="Previous local graph"
                  title="Previous local graph"
                >
                  <ArrowLeft size={13} />
                </button>
              )}
              <button type="button" onClick={leaveLocal} className={`${ctl} px-2 hover:bg-muted`}>
                Whole graph
              </button>
              <span className="min-w-0 max-w-56 truncate" title={centerItem.title}>
                Around {centerItem.title}
              </span>
              <label className="flex items-center gap-1 text-muted-foreground">
                Steps
                <select
                  value={s.depth}
                  onChange={(e) => set({ depth: Number(e.target.value) })}
                  className={ctl}
                >
                  <option value={1}>1</option>
                  <option value={2}>2</option>
                  <option value={3}>3</option>
                </select>
              </label>
            </>
          ) : (
            <>
              <select
                aria-label="Graph view"
                value={s.view}
                onChange={(e) => {
                  autoFit.current = true;
                  set({ view: e.target.value as ViewKey, selected: null });
                }}
                className={ctl}
              >
                {GRAPH_VIEWS.map((v) => (
                  <option key={v.key} value={v.key}>
                    {v.label}
                  </option>
                ))}
              </select>
              {period === "recent" && (
                <PeriodSelect name="recent" value={recentDays} onChange={setRecentDays} />
              )}
              {period === "forgotten" && (
                <PeriodSelect name="forgotten" value={forgottenDays} onChange={setForgottenDays} />
              )}
              {!lockedTheme && (
                <select
                  aria-label="Theme"
                  value={s.theme}
                  onChange={(e) => set({ theme: e.target.value })}
                  className={`${ctl} max-w-36`}
                >
                  <option value="">All themes</option>
                  {index.themes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              )}
              {index.tags.length > 0 && (
                <select
                  aria-label="Tag"
                  value={s.tag}
                  onChange={(e) => set({ tag: e.target.value })}
                  className={`${ctl} max-w-32`}
                >
                  <option value="">All tags</option>
                  {index.tags.map((t) => (
                    <option key={t.id} value={t.id}>
                      #{t.name}
                    </option>
                  ))}
                </select>
              )}
            </>
          )}
          <div className="relative">
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && matches?.[0]) {
                  reveal(matches[0].key);
                  setQ("");
                }
                if (e.key === "Escape") setQ("");
              }}
              placeholder="Search titles"
              aria-label="Search titles"
              className={`${ctl} w-36 px-2 outline-none focus:border-foreground`}
            />
            {matches && (
              <div className="absolute left-0 top-full z-10 mt-1 max-h-56 w-64 overflow-y-auto border border-border bg-card py-1">
                {matches.slice(0, 12).map((i) => (
                  <button
                    key={i.key}
                    type="button"
                    onClick={() => {
                      reveal(i.key);
                      setQ("");
                    }}
                    className="flex w-full items-center gap-2 px-2 py-1 text-left hover:bg-muted"
                  >
                    <KindMark item={i} />
                    <span className="truncate">{i.title}</span>
                  </button>
                ))}
                {!matches.length && (
                  <p className="px-2 py-1 text-muted-foreground">No titles match in this view.</p>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setShowFilters(!showFilters)}
            aria-expanded={showFilters}
            className={`${ctl} flex items-center gap-1 px-2 hover:bg-muted`}
          >
            <SlidersHorizontal size={12} /> Filters
          </button>
          <span className="text-muted-foreground">{shown.items.size} shown</span>
        </div>
        {showFilters && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <div className="flex flex-wrap gap-1">
              {GRAPH_KINDS.map((k) =>
                chip(
                  k.key,
                  k.label,
                  k.color,
                  s.hiddenKinds.includes(k.key),
                  () => set({ hiddenKinds: toggled(s.hiddenKinds, k.key) }),
                  k.key !== "NOTE",
                ),
              )}
            </div>
            {!compact && !s.hiddenKinds.includes("NOTE") && (
              <div className="flex flex-wrap gap-1">
                {typeChips.map((t) =>
                  chip(t.key, t.label, t.color, s.hiddenTypes.includes(t.key), () =>
                    set({ hiddenTypes: toggled(s.hiddenTypes, t.key) }),
                  ),
                )}
              </div>
            )}
            {check("Unlinked", "unlinked")}
            {check("Labels", "labels")}
            {check("Relationship labels", "relationships")}
            {check("Archived", "archived")}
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
          onPointerCancel={() => (drag.current = null)}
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
          <g transform={`translate(${size.w / 2 + pan.x},${size.h / 2 + pan.y}) scale(${pan.k})`}>
            {shown.edges.map((e) => {
              const a = at.get(e.a);
              const b = at.get(e.b);
              const bi = shown.items.get(e.b);
              if (!a || !b || !bi || a.x == null || b.x == null) return null;
              const touches = e.a === active || e.b === active;
              const dim = matchKeys
                ? !(matchKeys.has(e.a) && matchKeys.has(e.b))
                : near && !touches;
              const dx = b.x - a.x;
              const dy = b.y! - a.y!;
              const len = Math.hypot(dx, dy) || 1;
              const gap = radius(bi, b.degree) + 2;
              const rel = relationshipLabel(e.relationship);
              return (
                <g key={e.id} opacity={dim ? 0.12 : 1}>
                  <line
                    x1={a.x}
                    y1={a.y}
                    x2={b.x - (dx / len) * gap}
                    y2={b.y! - (dy / len) * gap}
                    stroke={
                      hoverEdge === e.id
                        ? "var(--foreground)"
                        : touches
                          ? "var(--muted-foreground)"
                          : "var(--border)"
                    }
                    strokeWidth={(rel ? 1.4 : 1) / Math.sqrt(pan.k)}
                    strokeDasharray={
                      rel === "Contradicts" ? "4 3" : bi.kind === "TASK" ? "2 3" : undefined
                    }
                    markerEnd={e.directed ? "url(#thought-arrow)" : undefined}
                  />
                  <line
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke="transparent"
                    strokeWidth={10 / pan.k}
                    onPointerEnter={() => setHoverEdge(e.id)}
                    onPointerLeave={() => setHoverEdge(null)}
                  />
                  {rel && (s.relationships || hoverEdge === e.id || touches) && (
                    <text
                      x={(a.x + b.x) / 2}
                      y={(a.y! + b.y!) / 2 - 3}
                      textAnchor="middle"
                      fontSize={9 / Math.sqrt(pan.k)}
                      className="fill-muted-foreground pointer-events-none"
                      style={{ paintOrder: "stroke", stroke: "var(--background)", strokeWidth: 3 }}
                    >
                      {rel}
                    </text>
                  )}
                </g>
              );
            })}
            {nodes.map((n) => {
              const i = shown.items.get(n.id);
              if (!i || n.x == null) return null;
              const r = radius(i, n.degree);
              const color = itemColor(i);
              const isSel = i.key === selected?.key;
              const stroke = isSel ? "var(--foreground)" : "var(--background)";
              const width = isSel ? 2 : 1.2;
              const Icon = i.kind in KIND_ICON ? KIND_ICON[i.kind as BoardKind] : null;
              return (
                <g
                  key={n.id}
                  data-node={i.key}
                  data-kind={i.kind}
                  transform={`translate(${n.x},${n.y})`}
                  opacity={lit && !lit.has(i.key) ? 0.18 : i.archived ? 0.5 : 1}
                  className="cursor-pointer"
                  onPointerDown={(e) => onPointerDownNode(e, n)}
                  onPointerEnter={() => setHover(n.id)}
                  onPointerLeave={() => setHover(null)}
                >
                  <title>{`${i.title}\n${kindLabel(i)}`}</title>
                  {/* Small items stay easy to hit with a finger. */}
                  <circle r={Math.max(r, 12 / pan.k)} fill="transparent" />
                  {isInProgress(i) && (
                    <circle
                      r={r * (Icon ? 1.35 : 1) + 3}
                      fill="none"
                      stroke={color}
                      strokeDasharray="3 2"
                    />
                  )}
                  {Icon ? (
                    <>
                      <rect
                        x={-r}
                        y={-r}
                        width={r * 2}
                        height={r * 2}
                        rx={3}
                        fill={color}
                        stroke={stroke}
                        strokeWidth={width}
                      />
                      <Icon x={-r * 0.6} y={-r * 0.6} size={r * 1.2} color="#fff" />
                    </>
                  ) : i.kind === "TASK" ? (
                    <>
                      <rect
                        x={-r}
                        y={-r}
                        width={r * 2}
                        height={r * 2}
                        fill={i.done ? "var(--foreground)" : "var(--background)"}
                        stroke="var(--foreground)"
                        strokeWidth={isSel ? 2.4 : 1.2}
                      />
                      {i.done && (
                        <Check
                          x={-r * 0.8}
                          y={-r * 0.8}
                          size={r * 1.6}
                          strokeWidth={3}
                          color="var(--background)"
                        />
                      )}
                    </>
                  ) : (
                    <circle
                      r={r}
                      fill={i.kind === "ELEMENT" ? "var(--background)" : color}
                      stroke={i.kind === "ELEMENT" ? color : stroke}
                      strokeWidth={i.kind === "ELEMENT" ? (isSel ? 3 : 1.6) : width}
                    />
                  )}
                  {labels.has(i.key) && (
                    <text
                      y={r + (3 + fontSize) / pan.k}
                      textAnchor="middle"
                      fontSize={fontSize / pan.k}
                      className="fill-foreground pointer-events-none"
                      style={{
                        paintOrder: "stroke",
                        stroke: "var(--background)",
                        strokeWidth: 3 / pan.k,
                      }}
                    >
                      {shorten(i.title)}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>

        {!shown.items.size && (
          <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-muted-foreground pointer-events-none">
            {s.view === "forgotten" && !s.center
              ? "Nothing has been left unopened that long."
              : "Nothing matches these filters."}
          </div>
        )}

        <div className="absolute right-2 top-2 flex flex-col border border-border bg-card">
          <button
            type="button"
            className="p-1.5 hover:bg-muted"
            onClick={() => move(zoomed(pan, 1.25))}
            aria-label="Zoom in"
          >
            <Plus size={13} />
          </button>
          <button
            type="button"
            className="p-1.5 hover:bg-muted"
            onClick={() => move(zoomed(pan, 1 / 1.25))}
            aria-label="Zoom out"
          >
            <Minus size={13} />
          </button>
          <button
            type="button"
            className="p-1.5 hover:bg-muted"
            onClick={fit}
            aria-label="Fit to screen"
            title="Fit to screen"
          >
            <Maximize2 size={13} />
          </button>
        </div>

        {edgeInfo && (
          <div className="absolute left-2 top-2 max-w-xs card-flat px-3 py-2 text-xs pointer-events-none">
            <p>
              {shown.items.get(edgeInfo.a)?.title} {edgeInfo.directed ? "→" : "·"}{" "}
              {shown.items.get(edgeInfo.b)?.title}
            </p>
            <p className="label-caps text-muted-foreground mt-0.5">
              {relationshipLabel(edgeInfo.relationship) ?? "Linked"}
            </p>
            {edgeInfo.description && (
              <p className="mt-1 text-muted-foreground">{edgeInfo.description}</p>
            )}
          </div>
        )}

        {selected && (
          <div
            data-testid="graph-card"
            className="absolute left-2 bottom-2 flex max-h-[55%] w-64 max-w-[80%] flex-col card-flat px-3 py-2 text-xs"
          >
            <p className="flex items-center gap-1.5 text-muted-foreground">
              <KindMark item={selected} /> {kindLabel(selected)}
              {selected.inProgress && " · In progress"}
              {selected.archived && " · Archived"}
            </p>
            <p className="mt-0.5 break-words text-sm">{selected.title}</p>
            {selected.seen && (
              <p className="mt-0.5 text-muted-foreground">
                Last looked at {ago(selected.seen)}
                {selected.tasksTotal > 0 &&
                  ` · ${selected.tasksTotal - selected.tasksOpen} of ${selected.tasksTotal} tasks done`}
              </p>
            )}
            {connected.length > 0 && (
              <ul className="mt-1.5 min-h-0 overflow-y-auto border-t border-border pt-1">
                {connected.map((i) => (
                  <li key={i.key}>
                    <button
                      type="button"
                      onClick={() => (shown.items.has(i.key) ? reveal(i.key) : goLocal(i.key))}
                      className="flex w-full items-center gap-1.5 py-0.5 text-left hover:bg-muted"
                    >
                      <KindMark item={i} />
                      <span className="truncate">{i.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 border-t border-border pt-1.5">
              <button type="button" onClick={() => open(selected)} className="label-caps underline">
                Open
              </button>
              {selected.key !== s.center && (
                <button
                  type="button"
                  onClick={() => goLocal(selected.key)}
                  className="label-caps underline"
                >
                  Local graph
                </button>
              )}
              {isBoard && (
                <button
                  type="button"
                  onClick={() => set({ expanded: toggled(s.expanded, selected.id) })}
                  className="label-caps underline"
                >
                  {s.expanded.includes(selected.id) ? "Hide" : "Show"}{" "}
                  {boardKind(selected.kind).element}s
                </button>
              )}
            </div>
          </div>
        )}
      </div>
      <p className="px-3 py-1 text-[10px] text-muted-foreground border-t border-border">
        {taskError
          ? "Planner tasks could not load, so they are missing here. "
          : !s.center && s.view !== "workspace"
            ? `${viewMeta.hint} `
            : ""}
        Click to highlight connections, double-click to open. Scroll to zoom, drag to move.
      </p>
    </div>
  );
}

function KindMark({ item }: { item: GraphItem }) {
  if (item.kind === "NOTE") return <TypeDot type={item.noteType} />;
  if (item.kind === "TASK")
    return item.done ? (
      <Check size={11} className="shrink-0" />
    ) : (
      <Square size={10} className="shrink-0" />
    );
  if (item.kind === "ELEMENT")
    return (
      <span
        className="h-2 w-2 shrink-0 rounded-full border"
        style={{ borderColor: itemColor(item) }}
      />
    );
  const Icon = KIND_ICON[item.kind];
  return <Icon size={12} color={itemColor(item)} className="shrink-0" />;
}
