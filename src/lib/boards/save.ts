import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";

/** Another window or device changed this board after it was loaded here. */
export class BoardConflict extends Error {
  constructor() {
    super("이 보드가 다른 창에서 바뀌었어요.");
  }
}

/** Version of the content this window holds; null = the database has no versions yet. */
export type BoardVersion = { current: number | null };

export async function loadBoard(boardId: string) {
  const { data, error } = await supabase
    .from("design_moodboards")
    .select("*")
    .eq("id", boardId)
    .single();
  if (error) throw error;
  return data;
}

export const versionOf = (row: { content_version?: number }): number | null =>
  row.content_version ?? null;

/**
 * Save a Mindmap or Value Matrix only if nobody changed it since `version`. The database raises the
 * version itself on every content change. `force` replaces a newer copy (the person chose that).
 */
export async function saveBoardContent(
  boardId: string,
  column: "mindmap" | "matrix",
  payload: unknown,
  version: BoardVersion,
  force = false,
) {
  const content = payload as Json;
  let q = supabase
    .from("design_moodboards")
    .update({
      ...(column === "mindmap" ? { mindmap: content } : { matrix: content }),
      updated_at: new Date().toISOString(),
    })
    .eq("id", boardId);
  if (version.current === null) {
    const { error } = await q;
    if (error) throw error;
    return;
  }
  if (!force) q = q.eq("content_version", version.current);
  const { data, error } = await q.select("content_version");
  if (error) throw error;
  if (!data[0]) throw new BoardConflict();
  version.current = data[0].content_version;
}
