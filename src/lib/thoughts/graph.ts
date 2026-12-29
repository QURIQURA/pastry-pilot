import type { ThoughtIndex } from "./data";
import type { DesignMoodboard } from "@/lib/boards/backend";
import type { PlannerTaskRef } from "@/lib/boards/planner";
import type { BoardElement, WorkspaceLink } from "@/lib/boards/workspace";

/**
 * The whole workspace as one graph (docs/CONNECTED_WORKSPACE.md, section 9). Pure functions with
 * type-only imports: no database, no React. Titles and states come from the originals.
 */
export type GraphKind = "NOTE" | "MOOD" | "MIND" | "MATRIX" | "TASK" | "ELEMENT";

/** Colour and icon tell the kinds apart; notes keep the colour of their note type. */
export const GRAPH_KINDS: { key: GraphKind; label: string; color: string }[] = [
  { key: "NOTE", label: "Notes", color: "#8A8A84" },
  { key: "MOOD", label: "Moodboards", color: "#B5577B" },
  { key: "MIND", label: "Mindmaps", color: "#2F7F79" },
  { key: "MATRIX", label: "Value Matrices", color: "#4C5DA8" },
  { key: "TASK", label: "Planner tasks", color: "#3F3F3B" },
];

export interface GraphItem {
  key: string;
  kind: GraphKind;
  /** Id of the original note, board, task or board element. */
  id: string;
  title: string;
  noteType: string | null;
  /** The board an element is inside of. */
  boardId: string | null;
  boardKind: string | null;
  archived: boolean;
  pinned: boolean;
  /** Set by the person. Never guessed from dates. */
  inProgress: boolean;
  created: string;
  /** Last time it was opened or edited. */
  seen: string;
  themes: string[];
  tags: string[];
  /** Linked Planner tasks that could be read. */
  tasksTotal: number;
  tasksOpen: number;
  /** Tasks only. */
  done: boolean;
}

export interface GraphEdge {
  id: string;
  a: string;
  b: string;
  directed: boolean;
  relationship: string | null;
  description: string;
}

export interface WorkspaceGraph {
  items: Map<string, GraphItem>;
  edges: GraphEdge[];
}

export const noteNode = (id: string) => `n:${id}`;
export const boardNode = (id: string) => `b:${id}`;
export const taskNode = (id: string) => `t:${id}`;
export const elementNode = (boardId: string, id: string) => `e:${boardId}:${id}`;

/** Opened, or edited (which is also being looked at); a thing never opened counts from its creation. */
export const lastSeen = (r: {
  created_at: string;
  updated_at: string;
  last_opened_at?: string | null;
}) =>
  [r.created_at, r.updated_at, r.last_opened_at ?? ""].reduce((a, b) =>
    (Date.parse(b) || 0) > (Date.parse(a) || 0) ? b : a,
  );

const DAY = 86_400_000;
export const daysSince = (iso: string, now: number) => (now - Date.parse(iso)) / DAY;

export interface GraphInput {
  index: Pick<ThoughtIndex, "notes" | "links" | "themesOfNote" | "tagsOfNote">;
  boards: DesignMoodboard[];
  links: WorkspaceLink[];
  boardThemes: { board_id: string; theme_id: string }[];
  boardTags: { board_id: string; tag_id: string }[];
  /** Tasks the Planner returned. A linked task missing here is not drawn. */
  tasks: Map<string, PlannerTaskRef>;
  /** Boards whose nodes, items or cards are shown. */
  expanded: Set<string>;
  /** Elements of a board; undefined while they load. */
  elementsOf: (board: DesignMoodboard) => BoardElement[] | undefined;
  titleOf: (note: ThoughtIndex["notes"][number]) => string;
}

export function buildGraph(input: GraphInput): WorkspaceGraph {
  const items = new Map<string, GraphItem>();
  const edges = new Map<string, GraphEdge>();
  const base = {
    noteType: null,
    boardId: null,
    boardKind: null,
    archived: false,
    pinned: false,
    inProgress: false,
    created: "",
    seen: "",
    themes: [],
    tags: [],
    tasksTotal: 0,
    tasksOpen: 0,
    done: false,
  };
  const join = (a: string, b: string) => {
    if (a === b || !items.has(a) || !items.has(b)) return;
    const id = `${a}|${b}`;
    if (!edges.has(id))
      edges.set(id, { id, a, b, directed: false, relationship: null, description: "" });
  };
  const counted = new Set<string>();
  /** Draw the task at `at`, and count it once for the note or board it belongs to. */
  const joinTask = (owner: string, at: string, taskId: string) => {
    const t = input.tasks.get(taskId);
    const o = items.get(owner);
    if (!t || !o) return;
    const key = taskNode(taskId);
    if (!items.has(key))
      items.set(key, { ...base, key, kind: "TASK", id: taskId, title: t.title, done: t.completed });
    join(at, key);
    if (counted.has(`${owner}|${taskId}`)) return;
    counted.add(`${owner}|${taskId}`);
    o.tasksTotal++;
    if (!t.completed) o.tasksOpen++;
  };

  for (const n of input.index.notes) {
    const key = noteNode(n.id);
    items.set(key, {
      ...base,
      key,
      kind: "NOTE",
      id: n.id,
      title: input.titleOf(n),
      noteType: n.note_type,
      archived: n.archived,
      pinned: n.pinned,
      inProgress: !!n.in_progress,
      created: n.created_at,
      seen: lastSeen(n),
      themes: input.index.themesOfNote.get(n.id) ?? [],
      tags: input.index.tagsOfNote.get(n.id) ?? [],
    });
  }

  const elements = new Map<string, Set<string>>();
  for (const b of input.boards) {
    const key = boardNode(b.id);
    items.set(key, {
      ...base,
      key,
      kind: b.kind as GraphKind,
      id: b.id,
      title: b.title,
      boardKind: b.kind,
      archived: !!b.archived,
      pinned: !!b.pinned,
      inProgress: !!b.in_progress,
      created: b.created_at,
      seen: lastSeen(b),
      themes: input.boardThemes.filter((r) => r.board_id === b.id).map((r) => r.theme_id),
      tags: input.boardTags.filter((r) => r.board_id === b.id).map((r) => r.tag_id),
    });
    const open = input.expanded.has(b.id);
    const inside = input.elementsOf(b);
    if (open && inside) elements.set(b.id, new Set(inside.map((e) => e.id)));
    for (const e of inside ?? []) {
      let at = key;
      if (open) {
        at = elementNode(b.id, e.id);
        items.set(at, {
          ...base,
          key: at,
          kind: "ELEMENT",
          id: e.id,
          title: e.title,
          boardId: b.id,
          boardKind: b.kind,
          archived: !!b.archived,
        });
        join(key, at);
      }
      for (const t of e.taskIds) joinTask(key, at, t);
    }
  }

  for (const l of input.index.links) {
    const a = noteNode(l.source_note_id);
    const b = noteNode(l.target_note_id);
    if (items.has(a) && items.has(b))
      edges.set(l.id, {
        id: l.id,
        a,
        b,
        directed: true,
        relationship: l.relationship_type,
        description: l.description,
      });
  }
  for (const l of input.links) {
    const note = l.note_id ? noteNode(l.note_id) : null;
    const board = l.board_id ? boardNode(l.board_id) : null;
    if (note && l.board_id && board)
      // A link to an element that left the board still belongs to the board.
      join(
        note,
        l.element_id && elements.get(l.board_id)?.has(l.element_id)
          ? elementNode(l.board_id, l.element_id)
          : board,
      );
    else if (l.task_id) {
      const owner = note ?? board;
      if (owner) joinTask(owner, owner, l.task_id);
    }
  }
  return { items, edges: [...edges.values()] };
}

/* ---------------- views ---------------- */

const VIEW_KEYS = [
  "workspace",
  "thoughts",
  "unlinked",
  "recent",
  "forgotten",
  "progress",
  "pinned",
] as const;
export type GraphView = (typeof VIEW_KEYS)[number];

export const GRAPH_VIEWS: { key: GraphView; label: string; hint: string }[] = [
  { key: "workspace", label: "All Workspace", hint: "Notes, boards and linked Planner tasks" },
  { key: "thoughts", label: "All Thoughts", hint: "Every active note" },
  { key: "unlinked", label: "Unlinked Thoughts", hint: "Notes not connected to anything yet" },
  { key: "recent", label: "Recent Thoughts", hint: "Written, edited or opened lately" },
  {
    key: "forgotten",
    label: "Forgotten Thoughts",
    hint: "Not opened for a while. Nothing here is overdue; it is here to be found again.",
  },
  { key: "progress", label: "In Progress", hint: "Marked by you, or with an open Planner task" },
  { key: "pinned", label: "Pinned Thoughts", hint: "Notes and boards you pinned" },
];

export const isInProgress = (i: GraphItem) => i.inProgress || i.tasksOpen > 0;

export interface GraphFilter {
  view: GraphView;
  /** Local graph: only what is within `depth` steps of this item. */
  center: string | null;
  depth: number;
  /** The chosen theme with its subthemes. */
  themes: Set<string> | null;
  tag: string | null;
  hiddenKinds: string[];
  /** Note types; "__none" = notes without a type. */
  hiddenTypes: string[];
  unlinked: boolean;
  archived: boolean;
  recentDays: number;
  forgottenDays: number;
}

export function filterGraph(g: WorkspaceGraph, f: GraphFilter, now: number): WorkspaceGraph {
  const all = [...g.items.values()];
  const linked = new Set(g.edges.flatMap((e) => [e.a, e.b]));
  const allowed = (i: GraphItem) =>
    (f.archived || !i.archived) &&
    !f.hiddenKinds.includes(i.kind) &&
    !(i.kind === "ELEMENT" && f.hiddenKinds.includes(i.boardKind ?? "")) &&
    !(i.kind === "NOTE" && f.hiddenTypes.includes(i.noteType ?? "__none"));

  let keep = new Set<string>();
  const center = f.center ? g.items.get(f.center) : undefined;
  if (center) {
    const near = new Map<string, { key: string; free: boolean }[]>();
    for (const e of g.edges) {
      // A board and its own nodes, items or cards count as one step.
      const free = [e.a, e.b].some((k) => k.startsWith("e:")) && e.a.startsWith("b:");
      near.set(e.a, [...(near.get(e.a) ?? []), { key: e.b, free }]);
      near.set(e.b, [...(near.get(e.b) ?? []), { key: e.a, free }]);
    }
    const add = (key: string) => {
      const i = g.items.get(key);
      if (!i || keep.has(key) || (key !== center.key && !allowed(i))) return;
      keep.add(key);
      for (const n of near.get(key) ?? []) if (n.free) add(n.key);
    };
    add(center.key);
    for (let d = 0; d < f.depth; d++)
      for (const k of [...keep]) for (const n of near.get(k) ?? []) add(n.key);
  } else {
    const inView = (i: GraphItem) => {
      switch (f.view) {
        case "workspace":
          return true;
        case "thoughts":
          return i.kind === "NOTE";
        case "unlinked":
          return i.kind === "NOTE" && !linked.has(i.key);
        case "recent":
          return daysSince(i.seen, now) <= f.recentDays;
        case "forgotten":
          return daysSince(i.seen, now) > f.forgottenDays;
        case "progress":
          return isInProgress(i);
        case "pinned":
          return i.pinned;
      }
    };
    for (const i of all)
      if (
        i.kind !== "TASK" &&
        i.kind !== "ELEMENT" &&
        allowed(i) &&
        inView(i) &&
        (!f.themes || i.themes.some((t) => f.themes!.has(t))) &&
        (!f.tag || i.tags.includes(f.tag))
      )
        keep.add(i.key);
    if (f.view !== "thoughts" && f.view !== "unlinked")
      for (const i of all)
        if (i.kind === "ELEMENT" && allowed(i) && keep.has(boardNode(i.boardId!))) keep.add(i.key);
    // Tasks appear next to what they are linked to, never on their own.
    if (f.view === "workspace" || f.view === "progress") {
      const tasks = new Set<string>();
      for (const e of g.edges)
        for (const [x, y] of [
          [e.a, e.b],
          [e.b, e.a],
        ] as const) {
          const t = g.items.get(y);
          if (t?.kind === "TASK" && keep.has(x) && allowed(t) && !(f.view === "progress" && t.done))
            tasks.add(y);
        }
      for (const t of tasks) keep.add(t);
    }
  }

  const edges = g.edges.filter((e) => keep.has(e.a) && keep.has(e.b));
  if (!f.unlinked && f.view !== "unlinked") {
    const used = new Set(edges.flatMap((e) => [e.a, e.b]));
    keep = new Set([...keep].filter((k) => used.has(k) || k === center?.key));
  }
  const order = [...keep].sort((a, b) => Number(b === center?.key) - Number(a === center?.key));
  return { items: new Map(order.map((k) => [k, g.items.get(k)!])), edges };
}

/* ---------------- labels ---------------- */

export interface LabelBox {
  key: string;
  /** Screen position of the label's top centre. */
  x: number;
  y: number;
  text: string;
  size: number;
  /** Always shown (selected, hovered). */
  force: boolean;
}

/** Korean, Chinese and Japanese characters are about twice as wide as Latin ones. */
export const textWidth = (text: string, size: number) => {
  let w = 0;
  for (const c of text) w += c > "\u2e80" ? 1 : 0.56;
  return w * size;
};

export function shorten(title: string, max = 15): string {
  let w = 0;
  let out = "";
  for (const c of title) {
    w += c > "\u2e80" ? 1 : 0.56;
    if (w > max) return `${out.trimEnd()}…`;
    out += c;
  }
  return out;
}

/**
 * Labels that fit without covering each other or another item (`dots`, on screen). Earlier ones win,
 * so pass the important ones first.
 */
export function pickLabels(
  boxes: LabelBox[],
  width: number,
  height: number,
  dots: { x: number; y: number }[] = [],
): Set<string> {
  const placed: { l: number; r: number; t: number; b: number }[] = [];
  const out = new Set<string>();
  for (const b of boxes) {
    const w = textWidth(b.text, b.size) / 2 + 3;
    const box = { l: b.x - w, r: b.x + w, t: b.y, b: b.y + b.size + 2 };
    if (box.r < 0 || box.l > width || box.b < 0 || box.t > height) continue;
    if (
      !b.force &&
      (placed.some((p) => box.l < p.r && box.r > p.l && box.t < p.b && box.b > p.t) ||
        dots.some((d) => d.x > box.l && d.x < box.r && d.y > box.t && d.y < box.b))
    )
      continue;
    placed.push(box);
    out.add(b.key);
  }
  return out;
}
