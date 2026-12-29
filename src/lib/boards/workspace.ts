import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import {
  currentUserId,
  designMoodboardItemsQuery,
  designMoodboardsQuery,
  type DesignMoodboard,
  type DesignMoodboardItem,
} from "./backend";
import { fetchPlannerTasks, type PlannerPrefix, type PlannerTaskRef } from "./planner";
import { getMeta } from "./mindmap-node-meta";
import { loadBoard, saveBoardContent, versionOf, BoardConflict } from "./save";

/**
 * Connections between notes, boards and Planner tasks (docs/CONNECTED_WORKSPACE.md, section 3).
 * Rows hold ids only; titles and states are always read from the originals.
 */
type Tables = Database["public"]["Tables"];
export type WorkspaceLink = Tables["workspace_links"]["Row"];
export type BoardKind = "MOOD" | "MIND" | "MATRIX";

export const BOARD_KINDS: { key: BoardKind; label: string; element: string }[] = [
  { key: "MOOD", label: "Moodboard", element: "item" },
  { key: "MIND", label: "Mindmap", element: "node" },
  { key: "MATRIX", label: "Value Matrix", element: "card" },
];
export const boardKind = (kind: string) =>
  BOARD_KINDS.find((k) => k.key === kind) ?? BOARD_KINDS[0]!;

export interface WorkspaceData {
  links: WorkspaceLink[];
  boardThemes: Tables["design_board_themes"]["Row"][];
  boardTags: Tables["design_board_tags"]["Row"][];
  sourceThemes: Tables["thought_source_themes"]["Row"][];
}
const EMPTY: WorkspaceData = { links: [], boardThemes: [], boardTags: [], sourceThemes: [] };
export const WORKSPACE_KEY = ["workspace-links"] as const;

async function fetchWorkspace(): Promise<WorkspaceData> {
  const [links, boardThemes, boardTags, sourceThemes] = await Promise.all([
    supabase.from("workspace_links").select("*").order("created_at"),
    supabase.from("design_board_themes").select("*"),
    supabase.from("design_board_tags").select("*"),
    supabase.from("thought_source_themes").select("*"),
  ]);
  const error = links.error ?? boardThemes.error ?? boardTags.error ?? sourceThemes.error;
  if (error) throw error;
  return {
    links: links.data ?? [],
    boardThemes: boardThemes.data ?? [],
    boardTags: boardTags.data ?? [],
    sourceThemes: sourceThemes.data ?? [],
  };
}

/** All connections. `ready` is false while loading or when the tables are missing; notes and boards still work. */
export function useWorkspace() {
  const q = useQuery({
    queryKey: WORKSPACE_KEY,
    queryFn: fetchWorkspace,
    staleTime: 30_000,
    retry: 1,
  });
  const boards = useQuery(designMoodboardsQuery());
  const boardList = boards.data;
  return useMemo(() => {
    const data = q.data ?? EMPTY;
    const list = boardList ?? [];
    return {
      ...data,
      ready: !!q.data,
      error: q.error,
      boards: list,
      boardById: new Map(list.map((b) => [b.id, b])),
    };
  }, [q.data, q.error, boardList]);
}
export type Workspace = ReturnType<typeof useWorkspace>;

export function useRefreshWorkspace() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: WORKSPACE_KEY }),
      qc.invalidateQueries({ queryKey: ["design_moodboards"] }),
    ]);
}

/* ---------------- boards ---------------- */

/** Natural order by title: 01, 02 … 10, then titles without a number. */
export function sortBoards<T extends { title: string }>(rows: T[]): T[] {
  return [...rows].sort((x, y) =>
    x.title.localeCompare(y.title, undefined, { numeric: true, sensitivity: "base" }),
  );
}

/** The board on screen: the one in the address, or the first active one of this kind. */
export function pickBoard(boards: DesignMoodboard[], kind: string, id: string | null) {
  const rows = sortBoards(boards.filter((b) => b.kind === kind));
  return (id ? rows.find((b) => b.id === id) : rows.find((b) => !b.archived)) ?? null;
}

export async function createBoard(kind: BoardKind, title: string) {
  const { data, error } = await supabase
    .from("design_moodboards")
    .insert({ user_id: await currentUserId(), kind, title })
    .select("*")
    .single();
  if (error) throw error;
  return data;
}

export async function updateBoard(
  id: string,
  patch: Partial<Pick<DesignMoodboard, "title" | "pinned" | "archived" | "in_progress">>,
) {
  const { error } = await supabase
    .from("design_moodboards")
    .update({ ...patch, ...("title" in patch ? { updated_at: new Date().toISOString() } : {}) })
    .eq("id", id);
  if (error) throw error;
}

export interface BoardElement {
  id: string;
  title: string;
  taskIds: string[];
}

const arr = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? (v as Record<string, unknown>[]) : [];

/** Nodes or cards inside a Mindmap / Value Matrix. Moodboard items are rows of their own table. */
export function boardElements(
  board: Pick<DesignMoodboard, "kind" | "mindmap" | "matrix">,
): BoardElement[] {
  if (board.kind === "MIND") {
    return arr((board.mindmap as { nodes?: unknown } | null)?.nodes).map((n) => {
      const d = (n["data"] ?? {}) as Record<string, unknown>;
      const text = String(d["text"] ?? d["label"] ?? "")
        .replace(/\s+/g, " ")
        .trim();
      return {
        id: String(n["id"]),
        title: text || (n["type"] === "image" ? "Image" : "Untitled node"),
        taskIds: getMeta(d).taskIds ?? [],
      };
    });
  }
  if (board.kind === "MATRIX") {
    return arr((board.matrix as { cards?: unknown } | null)?.cards).map((c) => ({
      id: String(c["id"]),
      title: String(c["title"] ?? "").trim() || "Untitled card",
      taskIds: getMeta(c).taskIds ?? [],
    }));
  }
  return [];
}

/** Planner tasks of a board: linked to the whole board, or to one of its nodes / cards. */
export function boardTaskIds(board: DesignMoodboard, links: WorkspaceLink[]) {
  const whole = links
    .filter((l) => l.board_id === board.id && l.task_id)
    .map((l) => l.task_id as string);
  return {
    whole,
    inside: [...new Set(boardElements(board).flatMap((e) => e.taskIds))].filter(
      (id) => !whole.includes(id),
    ),
  };
}

/** Every Planner task linked to a note, a board, or something inside a board. */
export function useWorkspaceTasks(ws: Workspace, enabled = true) {
  const { links, boards } = ws;
  const ids = useMemo(
    () =>
      [
        ...new Set([
          ...links.flatMap((l) => l.task_id ?? []),
          ...boards.flatMap((b) => boardElements(b).flatMap((e) => e.taskIds)),
        ]),
      ].sort(),
    [links, boards],
  );
  const q = useQuery({
    queryKey: ["workspace-tasks", ids],
    // The Planner answers for at most 200 tasks at a time.
    queryFn: async () => {
      const parts: PlannerTaskRef[][] = [];
      for (let i = 0; i < ids.length; i += 200)
        parts.push(await fetchPlannerTasks(ids.slice(i, i + 200)));
      return new Map(parts.flat().map((t) => [t.id, t]));
    },
    enabled: enabled && ids.length > 0,
    refetchInterval: 60_000,
    staleTime: 15_000,
    retry: 1,
  });
  return { tasks: q.data ?? NO_TASKS, loading: q.isLoading, error: q.error };
}
const NO_TASKS = new Map<string, PlannerTaskRef>();

/**
 * Remember that a board was opened. Only this column is written, so the board's content, version
 * and "updated" date stay as they are.
 */
export async function markBoardOpened(id: string, at: string) {
  await supabase.from("design_moodboards").update({ last_opened_at: at }).eq("id", id);
}

const shortId = (p: string) =>
  `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/** Add one node, unassigned card or memo with this title to a board that is not open. Returns its id. */
export async function appendElement(boardId: string, title: string): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const board = await loadBoard(boardId);
    if (board.kind === "MOOD") {
      const { data: items, error: readError } = await supabase
        .from("design_moodboard_items")
        .select("x,y,height,z_index")
        .eq("board_id", boardId);
      if (readError) throw readError;
      const { data, error } = await supabase
        .from("design_moodboard_items")
        .insert({
          user_id: await currentUserId(),
          board_id: boardId,
          kind: "note",
          content: title,
          x: items.length ? Math.min(...items.map((i) => i.x)) : 40,
          y: items.length ? Math.max(...items.map((i) => i.y + i.height)) + 24 : 40,
          width: 180,
          height: 140,
          z_index: Math.max(0, ...items.map((i) => i.z_index)) + 1,
          color: "#fde68a",
        })
        .select("id")
        .single();
      if (error) throw error;
      return data.id;
    }
    const mind = board.kind === "MIND";
    const id = shortId(mind ? "n" : "c");
    const saved = ((mind ? board.mindmap : board.matrix) ?? {}) as Record<string, unknown>;
    let next: Record<string, unknown>;
    if (mind) {
      const nodes = arr(saved["nodes"]);
      const pos = nodes.map((n) => n["position"] as { x: number; y: number } | undefined);
      const node = {
        id,
        type: "note",
        position: {
          x: pos.length ? Math.min(...pos.map((p) => p?.x ?? 0)) : 0,
          y: pos.length ? Math.max(...pos.map((p) => p?.y ?? 0)) + 140 : 0,
        },
        data: { text: title, color: "" },
      };
      next = { ...saved, nodes: [...nodes, node] };
    } else {
      const cards = arr(saved["cards"]);
      // Old boards order cards by height on screen, so the new one goes below the rest.
      const y = Math.max(0, ...cards.map((c) => Number(c["y"] ?? 0))) + 1;
      next = {
        ...saved,
        ...(cards.length ? {} : { meta: { v: 2 } }),
        cards: [...cards, { id, quad: "unassigned", title, y }],
      };
    }
    try {
      await saveBoardContent(boardId, mind ? "mindmap" : "matrix", next, {
        current: versionOf(board),
      });
      return id;
    } catch (e) {
      if (!(e instanceof BoardConflict) || attempt >= 2) throw e;
    }
  }
}

/* ---------------- links ---------------- */

type LinkEnds = Partial<Pick<WorkspaceLink, "note_id" | "board_id" | "element_id" | "task_id">>;

/** Making the same link twice keeps one row. */
export async function addLink(ends: LinkEnds) {
  const { error } = await supabase
    .from("workspace_links")
    .upsert(
      { user_id: await currentUserId(), ...ends },
      { onConflict: "user_id,note_id,board_id,element_id,task_id", ignoreDuplicates: true },
    );
  if (error) throw error;
}

/** Removes the link only; the note, board or task stays. */
export async function removeLinks(ids: string[]) {
  if (!ids.length) return;
  const { error } = await supabase.from("workspace_links").delete().in("id", ids);
  if (error) throw error;
}

/* ---------------- themes and tags ---------------- */

export async function setBoardTheme(boardId: string, themeId: string, on: boolean) {
  const { error } = on
    ? await supabase
        .from("design_board_themes")
        .upsert({ board_id: boardId, theme_id: themeId }, { onConflict: "board_id,theme_id" })
    : await supabase
        .from("design_board_themes")
        .delete()
        .eq("board_id", boardId)
        .eq("theme_id", themeId);
  if (error) throw error;
}

export async function setBoardTag(boardId: string, tagId: string, on: boolean) {
  const { error } = on
    ? await supabase
        .from("design_board_tags")
        .upsert({ board_id: boardId, tag_id: tagId }, { onConflict: "board_id,tag_id" })
    : await supabase.from("design_board_tags").delete().eq("board_id", boardId).eq("tag_id", tagId);
  if (error) throw error;
}

export async function setSourceTheme(sourceId: string, themeId: string, on: boolean) {
  const { error } = on
    ? await supabase
        .from("thought_source_themes")
        .upsert({ source_id: sourceId, theme_id: themeId }, { onConflict: "source_id,theme_id" })
    : await supabase
        .from("thought_source_themes")
        .delete()
        .eq("source_id", sourceId)
        .eq("theme_id", themeId);
  if (error) throw error;
}

/* ---------------- elements and tasks for the side panels ---------------- */

export const itemElements = (rows: DesignMoodboardItem[]): BoardElement[] =>
  rows.map((i) => ({
    id: i.id,
    title: i.kind === "image" ? "Image" : i.content?.trim().split("\n")[0] || "Empty memo",
    taskIds: [],
  }));

/** Nodes, cards or items of one board. Moodboard items load on demand. */
export function useBoardElements(board: DesignMoodboard | null): BoardElement[] | null {
  const mood = board?.kind === "MOOD";
  const items = useQuery({ ...designMoodboardItemsQuery(board?.id ?? ""), enabled: mood });
  const rows = items.data;
  return useMemo(() => {
    if (!board) return null;
    if (!mood) return boardElements(board);
    return rows ? itemElements(rows) : null;
  }, [board, mood, rows]);
}

export const boardPrefix = (kind: string) => boardKind(kind).label as PlannerPrefix;

/** Boards of a theme (and its subthemes), without archived ones. */
export const boardsOfThemes = (ws: Workspace, themeIds: Set<string>) => {
  const ids = new Set(
    ws.boardThemes.filter((r) => themeIds.has(r.theme_id)).map((r) => r.board_id),
  );
  return sortBoards(ws.boards.filter((b) => ids.has(b.id) && !b.archived));
};
