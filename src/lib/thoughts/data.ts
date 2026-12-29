import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { compressToWebp } from "./image";
import { extractLinkIds } from "./links";

type Tables = Database["public"]["Tables"];
/** Full note row (content included). Loaded only for the open note. */
export type ThoughtNoteFull = Tables["thought_notes"]["Row"];
/** Note metadata kept in the always-loaded index: no full content, only a short excerpt. */
export type ThoughtNote = Omit<ThoughtNoteFull, "content" | "in_progress"> & {
  /** Missing until the database has the column (the app can be live before the migration). */
  in_progress?: boolean;
};
export const NOTE_META_COLS =
  "id,user_id,title,excerpt,note_type,pinned,archived,last_opened_at,created_at,updated_at";
export function toMeta(row: ThoughtNoteFull | ThoughtNote): ThoughtNote {
  const { content: _c, ...meta } = row as ThoughtNoteFull;
  return meta;
}
export type ThoughtTheme = Tables["thought_themes"]["Row"];
export type ThoughtNoteTheme = Tables["thought_note_themes"]["Row"];
export type ThoughtTag = Tables["thought_tags"]["Row"];
export type ThoughtNoteTag = Tables["thought_note_tags"]["Row"];
export type ThoughtLink = Tables["thought_note_links"]["Row"];
export type ThoughtSource = Tables["thought_sources"]["Row"];
export type ThoughtNoteSource = Tables["thought_note_sources"]["Row"];

export const NOTE_TYPES = [
  {
    key: "free_thought",
    label: "Free Thought",
    color: "#8A8A84",
    hint: "정리되지 않은 자유로운 생각",
  },
  { key: "experience", label: "Experience", color: "#B07D4F", hint: "개인적으로 경험한 사건" },
  { key: "emotion", label: "Emotion", color: "#BF5F57", hint: "감정과 감정의 발생 원인" },
  { key: "concept", label: "Concept", color: "#477795", hint: "경험이나 생각을 설명하는 개념" },
  { key: "question", label: "Question", color: "#8667A3", hint: "아직 답을 찾지 못한 질문" },
  { key: "insight", label: "Insight", color: "#4F8A57", hint: "스스로 도출한 해석이나 통찰" },
  { key: "source", label: "Source", color: "#A08A3C", hint: "책, 논문, 영상, 기사 등 외부 자료" },
] as const;
export type NoteTypeKey = (typeof NOTE_TYPES)[number]["key"];
export const UNTYPED_COLOR = "#B9B8B2";
export function noteTypeMeta(key: string | null | undefined) {
  return NOTE_TYPES.find((t) => t.key === key) ?? null;
}
export function noteColor(key: string | null | undefined) {
  return noteTypeMeta(key)?.color ?? UNTYPED_COLOR;
}

export const RELATIONSHIP_TYPES = [
  { key: "related_to", label: "Related to" },
  { key: "explains", label: "Explains" },
  { key: "causes", label: "Causes" },
  { key: "contradicts", label: "Contradicts" },
  { key: "extends", label: "Extends" },
  { key: "questions", label: "Questions" },
  { key: "supports", label: "Supports" },
  { key: "derived_from", label: "Derived from" },
] as const;
export function relationshipLabel(key: string | null | undefined) {
  return RELATIONSHIP_TYPES.find((r) => r.key === key)?.label ?? null;
}

export const SOURCE_TYPES = [
  { key: "book", label: "Book" },
  { key: "paper", label: "Paper" },
  { key: "article", label: "Article" },
  { key: "video", label: "Video" },
  { key: "podcast", label: "Podcast" },
  { key: "website", label: "Website" },
  { key: "other", label: "Other" },
] as const;

/** Undefined column: the migration that adds it has not run yet. */
const NO_COLUMN = "42703";
async function fetchNoteMeta(): Promise<ThoughtNote[]> {
  const read = (cols: string) =>
    supabase.from("thought_notes").select(cols).order("updated_at", { ascending: false });
  let { data, error } = await read(`${NOTE_META_COLS},in_progress`);
  if (error?.code === NO_COLUMN) ({ data, error } = await read(NOTE_META_COLS));
  if (error) throw error;
  return (data ?? []) as unknown as ThoughtNote[];
}

export interface ThoughtData {
  notes: ThoughtNote[];
  themes: ThoughtTheme[];
  noteThemes: ThoughtNoteTheme[];
  tags: ThoughtTag[];
  noteTags: ThoughtNoteTag[];
  links: ThoughtLink[];
  sources: ThoughtSource[];
  noteSources: ThoughtNoteSource[];
}

export const THOUGHTS_KEY = ["thoughts"] as const;

async function all<T>(p: PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const { data, error } = await p;
  if (error) throw error;
  return data ?? [];
}

export async function fetchThoughtData(): Promise<ThoughtData> {
  const [notes, themes, noteThemes, tags, noteTags, links, sources, noteSources] =
    await Promise.all([
      fetchNoteMeta(),
      all(supabase.from("thought_themes").select("*").order("sort_order").order("name")),
      all(supabase.from("thought_note_themes").select("*")),
      all(supabase.from("thought_tags").select("*").order("name")),
      all(supabase.from("thought_note_tags").select("*")),
      all(supabase.from("thought_note_links").select("*")),
      all(supabase.from("thought_sources").select("*").order("title")),
      all(supabase.from("thought_note_sources").select("*").order("created_at")),
    ]);
  return { notes, themes, noteThemes, tags, noteTags, links, sources, noteSources };
}

/** Derived lookups used across the Thought Library. */
export interface ThoughtIndex extends ThoughtData {
  noteById: Map<string, ThoughtNote>;
  themeById: Map<string, ThoughtTheme>;
  tagById: Map<string, ThoughtTag>;
  sourceById: Map<string, ThoughtSource>;
  themesOfNote: Map<string, string[]>;
  tagsOfNote: Map<string, string[]>;
  sourcesOfNote: Map<string, ThoughtNoteSource[]>;
  notesOfTheme: Map<string, string[]>;
  outgoing: Map<string, ThoughtLink[]>;
  incoming: Map<string, ThoughtLink[]>;
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V) {
  const a = m.get(k);
  if (a) a.push(v);
  else m.set(k, [v]);
}

export function buildIndex(d: ThoughtData): ThoughtIndex {
  const themesOfNote = new Map<string, string[]>();
  const notesOfTheme = new Map<string, string[]>();
  for (const r of d.noteThemes) {
    push(themesOfNote, r.note_id, r.theme_id);
    push(notesOfTheme, r.theme_id, r.note_id);
  }
  const tagsOfNote = new Map<string, string[]>();
  for (const r of d.noteTags) push(tagsOfNote, r.note_id, r.tag_id);
  const sourcesOfNote = new Map<string, ThoughtNoteSource[]>();
  for (const r of d.noteSources) push(sourcesOfNote, r.note_id, r);
  const outgoing = new Map<string, ThoughtLink[]>();
  const incoming = new Map<string, ThoughtLink[]>();
  for (const l of d.links) {
    push(outgoing, l.source_note_id, l);
    push(incoming, l.target_note_id, l);
  }
  return {
    ...d,
    noteById: new Map(d.notes.map((n) => [n.id, n])),
    themeById: new Map(d.themes.map((t) => [t.id, t])),
    tagById: new Map(d.tags.map((t) => [t.id, t])),
    sourceById: new Map(d.sources.map((s) => [s.id, s])),
    themesOfNote,
    tagsOfNote,
    sourcesOfNote,
    notesOfTheme,
    outgoing,
    incoming,
  };
}

export function useThoughtIndex() {
  const q = useQuery({ queryKey: THOUGHTS_KEY, queryFn: fetchThoughtData, staleTime: 30_000 });
  const index = useMemo(() => (q.data ? buildIndex(q.data) : null), [q.data]);
  return { ...q, index };
}

/** Patch the cached data in place (used by auto-save so the editor never reloads). */
export function usePatchThoughts() {
  const qc = useQueryClient();
  return (fn: (d: ThoughtData) => ThoughtData) => {
    qc.setQueryData<ThoughtData>(THOUGHTS_KEY, (d) => (d ? fn(d) : d));
  };
}

export const LIST_KEY = ["thought-list"] as const;

export function useRefreshThoughts() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: THOUGHTS_KEY }),
      qc.invalidateQueries({ queryKey: LIST_KEY }),
    ]);
}

/* ---------------- notes ---------------- */

export async function createNote(
  input: Partial<Pick<ThoughtNoteFull, "title" | "content" | "note_type">> = {},
) {
  const { data, error } = await supabase
    .from("thought_notes")
    .insert({
      title: input.title ?? "",
      content: input.content ?? "",
      note_type: input.note_type ?? null,
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateNote(
  id: string,
  patch: Partial<
    Pick<
      ThoughtNoteFull,
      "title" | "content" | "note_type" | "pinned" | "archived" | "last_opened_at" | "in_progress"
    >
  >,
) {
  const { data, error } = await supabase
    .from("thought_notes")
    .update(patch)
    .eq("id", id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteNote(id: string) {
  const { error } = await supabase.from("thought_notes").delete().eq("id", id);
  if (error) throw error;
}

export const noteKey = (id: string) => ["thought-note", id] as const;

export async function fetchNote(id: string): Promise<ThoughtNoteFull | null> {
  const { data, error } = await supabase
    .from("thought_notes")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** Full content of the open note (the index only holds excerpts). */
export function useNote(id: string | null) {
  return useQuery({
    queryKey: noteKey(id ?? ""),
    queryFn: () => fetchNote(id!),
    enabled: !!id,
    staleTime: 60_000,
  });
}

/** Contents of a few notes (e.g. backlink sources) for context lines. */
export async function fetchNoteContents(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const { data, error } = await supabase.from("thought_notes").select("id,content").in("id", ids);
  if (error) throw error;
  return new Map((data ?? []).map((r) => [r.id, r.content]));
}

export interface ListParams {
  view: "inbox" | "all" | "archive";
  q: string;
  themeIds: string[] | null;
  tagId: string | null;
  type: string | null;
  sourceId: string | null;
  sort: "updated" | "created" | "title";
}
export const LIST_PAGE = 50;

/** One page of note ids, filtered/searched/sorted in the database (RLS applies). */
export async function listNoteIds(p: ListParams, offset: number) {
  const { data, error } = await supabase.rpc("thought_list_notes", {
    p_view: p.view,
    p_q: p.q.trim() || null,
    p_theme_ids: p.themeIds,
    p_tag_id: p.tagId,
    p_type: p.type,
    p_source_id: p.sourceId,
    p_sort: p.sort,
    p_limit: LIST_PAGE,
    p_offset: offset,
  });
  if (error) throw error;
  const rows = data ?? [];
  return { ids: rows.map((r) => r.id), total: rows.length ? Number(rows[0]!.total) : 0, offset };
}

export async function markOpened(id: string) {
  await supabase
    .from("thought_notes")
    .update({ last_opened_at: new Date().toISOString() })
    .eq("id", id);
}

/**
 * Keep thought_note_links in step with the [[links]] in a note's stored text.
 * Links that leave the text but carry a relationship type or description are
 * kept as manual links instead of being deleted.
 */
export async function syncInlineLinks(
  noteId: string,
  storedContent: string,
  existing: ThoughtLink[],
) {
  const targets = extractLinkIds(storedContent).filter((t) => t !== noteId);
  const mine = existing.filter((l) => l.source_note_id === noteId);
  const byTarget = new Map(mine.map((l) => [l.target_note_id, l]));

  const toInsert = targets.filter((t) => !byTarget.has(t));
  const toFlagOn = mine.filter((l) => targets.includes(l.target_note_id) && !l.in_content);
  const leaving = mine.filter((l) => l.in_content && !targets.includes(l.target_note_id));
  const toDelete = leaving.filter((l) => !l.relationship_type && !l.description.trim());
  const toFlagOff = leaving.filter((l) => l.relationship_type || l.description.trim());

  if (toInsert.length) {
    const { error } = await supabase.from("thought_note_links").upsert(
      toInsert.map((t) => ({ source_note_id: noteId, target_note_id: t, in_content: true })),
      { onConflict: "source_note_id,target_note_id" },
    );
    // A target that no longer exists fails the FK; ignore so text still saves.
    if (error && !String(error.message).includes("foreign key")) throw error;
  }
  if (toFlagOn.length) {
    const { error } = await supabase
      .from("thought_note_links")
      .update({ in_content: true })
      .in(
        "id",
        toFlagOn.map((l) => l.id),
      );
    if (error) throw error;
  }
  if (toFlagOff.length) {
    const { error } = await supabase
      .from("thought_note_links")
      .update({ in_content: false })
      .in(
        "id",
        toFlagOff.map((l) => l.id),
      );
    if (error) throw error;
  }
  if (toDelete.length) {
    const { error } = await supabase
      .from("thought_note_links")
      .delete()
      .in(
        "id",
        toDelete.map((l) => l.id),
      );
    if (error) throw error;
  }
  return toInsert.length + toFlagOn.length + toFlagOff.length + toDelete.length > 0;
}

/* ---------------- links ---------------- */

export async function upsertLink(input: {
  source_note_id: string;
  target_note_id: string;
  relationship_type?: string | null;
  description?: string;
}) {
  const { data, error } = await supabase
    .from("thought_note_links")
    .upsert(
      {
        source_note_id: input.source_note_id,
        target_note_id: input.target_note_id,
        relationship_type: input.relationship_type ?? null,
        description: input.description ?? "",
      },
      { onConflict: "source_note_id,target_note_id" },
    )
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateLink(
  id: string,
  patch: { relationship_type?: string | null; description?: string },
) {
  const { error } = await supabase.from("thought_note_links").update(patch).eq("id", id);
  if (error) throw error;
}

export async function deleteLink(id: string) {
  const { error } = await supabase.from("thought_note_links").delete().eq("id", id);
  if (error) throw error;
}

/* ---------------- themes ---------------- */

export async function createTheme(input: {
  name: string;
  parent_id?: string | null;
  description?: string;
}) {
  const { data, error } = await supabase
    .from("thought_themes")
    .insert({
      name: input.name.trim(),
      parent_id: input.parent_id ?? null,
      description: input.description ?? "",
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateTheme(
  id: string,
  patch: Partial<
    Pick<
      ThoughtTheme,
      "name" | "description" | "parent_id" | "representative_note_id" | "sort_order"
    >
  >,
) {
  const { error } = await supabase.from("thought_themes").update(patch).eq("id", id);
  if (error) throw error;
}

export async function deleteTheme(id: string) {
  const { error } = await supabase.from("thought_themes").delete().eq("id", id);
  if (error) throw error;
}

export async function addNoteTheme(noteId: string, themeId: string) {
  const { error } = await supabase
    .from("thought_note_themes")
    .upsert({ note_id: noteId, theme_id: themeId }, { onConflict: "note_id,theme_id" });
  if (error) throw error;
}

export async function removeNoteTheme(noteId: string, themeId: string) {
  const { error } = await supabase
    .from("thought_note_themes")
    .delete()
    .eq("note_id", noteId)
    .eq("theme_id", themeId);
  if (error) throw error;
}

/* ---------------- tags ---------------- */

export async function ensureTag(name: string, existing: ThoughtTag[]) {
  const clean = name.trim().replace(/^#/, "");
  const found = existing.find((t) => t.name.toLowerCase() === clean.toLowerCase());
  if (found) return found;
  const { data, error } = await supabase
    .from("thought_tags")
    .insert({ name: clean })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function addNoteTag(noteId: string, tagId: string) {
  const { error } = await supabase
    .from("thought_note_tags")
    .upsert({ note_id: noteId, tag_id: tagId }, { onConflict: "note_id,tag_id" });
  if (error) throw error;
}

export async function removeNoteTag(noteId: string, tagId: string) {
  const { error } = await supabase
    .from("thought_note_tags")
    .delete()
    .eq("note_id", noteId)
    .eq("tag_id", tagId);
  if (error) throw error;
}

export async function deleteTag(id: string) {
  const { error } = await supabase.from("thought_tags").delete().eq("id", id);
  if (error) throw error;
}

/* ---------------- sources ---------------- */

export type SourceInput = Partial<
  Pick<
    ThoughtSource,
    "title" | "creator" | "source_type" | "url" | "published" | "description" | "cover_path"
  >
>;

export async function createSource(input: SourceInput & { title: string }) {
  const { data, error } = await supabase.from("thought_sources").insert(input).select().single();
  if (error) throw error;
  return data;
}

export async function updateSource(id: string, patch: SourceInput) {
  const { error } = await supabase.from("thought_sources").update(patch).eq("id", id);
  if (error) throw error;
}

export async function deleteSource(id: string) {
  const { error } = await supabase.from("thought_sources").delete().eq("id", id);
  if (error) throw error;
}

export async function addNoteSource(input: {
  note_id: string;
  source_id: string;
  quote?: string;
  locator?: string;
  interpretation?: string;
}) {
  const { data, error } = await supabase
    .from("thought_note_sources")
    .insert(input)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateNoteSource(
  id: string,
  patch: Partial<Pick<ThoughtNoteSource, "quote" | "locator" | "interpretation" | "source_id">>,
) {
  const { error } = await supabase.from("thought_note_sources").update(patch).eq("id", id);
  if (error) throw error;
}

export async function deleteNoteSource(id: string) {
  const { error } = await supabase.from("thought_note_sources").delete().eq("id", id);
  if (error) throw error;
}

/* ---------------- images ---------------- */

const BUCKET = "thought-images";

export async function uploadThoughtImage(file: File, folder: string): Promise<string> {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) throw new Error("Not signed in");
  const blob = await compressToWebp(file, 1800);
  const path = `${u.user.id}/${folder}/${crypto.randomUUID()}.webp`;
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(path, blob, { contentType: "image/webp", upsert: false });
  if (error) throw error;
  return path;
}

const signed = new Map<string, { url: string; at: number }>();
export async function signThoughtImage(path: string): Promise<string> {
  const hit = signed.get(path);
  if (hit && Date.now() - hit.at < 50 * 60 * 1000) return hit.url;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 60 * 60);
  if (error) throw error;
  signed.set(path, { url: data.signedUrl, at: Date.now() });
  return data.signedUrl;
}

export function useSignedImage(path: string | null | undefined) {
  return useQuery({
    queryKey: ["thought-image", path],
    queryFn: () => signThoughtImage(path!),
    enabled: !!path,
    staleTime: 45 * 60 * 1000,
  });
}

/** Inbox = captured but not yet organised: no note type and no theme. */
export function isInboxNote(n: ThoughtNote, index: ThoughtIndex) {
  return !n.archived && !n.note_type && !index.themesOfNote.get(n.id)?.length;
}

/** All descendant theme ids (including the theme itself). */
export function themeDescendants(themeId: string, themes: ThoughtTheme[]): Set<string> {
  const out = new Set([themeId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of themes) {
      if (t.parent_id && out.has(t.parent_id) && !out.has(t.id)) {
        out.add(t.id);
        grew = true;
      }
    }
  }
  return out;
}
