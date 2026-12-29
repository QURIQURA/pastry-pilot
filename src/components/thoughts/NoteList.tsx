import { useEffect, useMemo, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Pin, SlidersHorizontal, X } from "lucide-react";
import { formatDistanceToNowStrict } from "date-fns";
import { TypeDot } from "./bits";
import { WIKI_RE, displayTitle, isUuid } from "@/lib/thoughts/links";
import {
  LIST_KEY,
  LIST_PAGE,
  NOTE_TYPES,
  listNoteIds,
  themeDescendants,
  type ThoughtIndex,
  type ThoughtNote,
} from "@/lib/thoughts/data";

export type ListView = "inbox" | "all" | "archive";
export type SortKey = "updated" | "created" | "title";

export interface NoteFilters {
  q: string;
  themeId: string;
  tagId: string;
  type: string;
  sourceId: string;
  sort: SortKey;
}
export const EMPTY_FILTERS: NoteFilters = {
  q: "",
  themeId: "",
  tagId: "",
  type: "",
  sourceId: "",
  sort: "updated",
};

/** Plain-text excerpt for snippets (links shown as titles). */
export function plainText(n: ThoughtNote, index: ThoughtIndex) {
  return n.excerpt
    .replace(WIKI_RE, (_w, inner: string) => {
      const [t = "", alias] = inner.split("|");
      if (alias) return alias;
      return isUuid(t) ? displayTitle(index.noteById.get(t)) : t;
    })
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/[#>*_`]|- \[[ x]\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function useDebounced<T>(v: T, ms: number) {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

/**
 * Note list paged from the database (50 at a time). Filters, search and sort
 * run server-side; rows render from the lightweight index.
 */
export function usePagedNotes(index: ThoughtIndex, view: ListView, f: NoteFilters) {
  const q = useDebounced(f.q, 250);
  const themeIds = useMemo(
    () => (f.themeId ? [...themeDescendants(f.themeId, index.themes)] : null),
    [f.themeId, index.themes],
  );
  const params = {
    view,
    q,
    themeIds,
    tagId: f.tagId || null,
    type: f.type || null,
    sourceId: f.sourceId || null,
    sort: f.sort,
  };
  const query = useInfiniteQuery({
    queryKey: [...LIST_KEY, params],
    queryFn: ({ pageParam }) => listNoteIds(params, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last) =>
      last.offset + LIST_PAGE < last.total ? last.offset + LIST_PAGE : undefined,
    staleTime: 15_000,
  });
  const ids = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const p of query.data?.pages ?? [])
      for (const id of p.ids)
        if (!seen.has(id)) {
          seen.add(id);
          out.push(id);
        }
    return out;
  }, [query.data]);
  const notes = ids.map((id) => index.noteById.get(id)).filter((n): n is ThoughtNote => !!n);
  const total = query.data?.pages[0]?.total ?? 0;
  return {
    notes,
    total,
    loading: query.isLoading,
    error: query.error,
    hasMore: !!query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: () => void query.fetchNextPage(),
  };
}

export function NoteFiltersBar({
  index,
  filters,
  onChange,
}: {
  index: ThoughtIndex;
  filters: NoteFilters;
  onChange: (f: NoteFilters) => void;
}) {
  const [open, setOpen] = useState(false);
  const active = [filters.themeId, filters.tagId, filters.type, filters.sourceId].filter(
    Boolean,
  ).length;
  const sel = "w-full border border-border bg-card px-1.5 py-1 text-xs";
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1">
        <div className="relative flex-1">
          <input
            value={filters.q}
            onChange={(e) => onChange({ ...filters, q: e.target.value })}
            placeholder="Search title and text"
            className="w-full border border-border bg-card px-2 py-1 text-sm outline-none focus:border-foreground"
          />
          {filters.q && (
            <button
              type="button"
              onClick={() => onChange({ ...filters, q: "" })}
              className="absolute right-1.5 top-1.5 text-muted-foreground"
              aria-label="Clear search"
            >
              <X size={13} />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => setOpen(!open)}
          className={`relative border border-border p-1.5 hover:bg-muted ${open ? "bg-muted" : ""}`}
          aria-label="Filters"
        >
          <SlidersHorizontal size={13} />
          {active > 0 && (
            <span className="absolute -right-1 -top-1 h-3.5 w-3.5 rounded-full bg-foreground text-background text-[9px] flex items-center justify-center">
              {active}
            </span>
          )}
        </button>
      </div>
      {open && (
        <div className="grid grid-cols-2 gap-1">
          <select
            value={filters.themeId}
            onChange={(e) => onChange({ ...filters, themeId: e.target.value })}
            className={sel}
          >
            <option value="">Any theme</option>
            {index.themes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <select
            value={filters.tagId}
            onChange={(e) => onChange({ ...filters, tagId: e.target.value })}
            className={sel}
          >
            <option value="">Any tag</option>
            {index.tags.map((t) => (
              <option key={t.id} value={t.id}>
                #{t.name}
              </option>
            ))}
          </select>
          <select
            value={filters.type}
            onChange={(e) => onChange({ ...filters, type: e.target.value })}
            className={sel}
          >
            <option value="">Any type</option>
            {NOTE_TYPES.map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
            <option value="__none">No type</option>
          </select>
          <select
            value={filters.sourceId}
            onChange={(e) => onChange({ ...filters, sourceId: e.target.value })}
            className={sel}
          >
            <option value="">Any source</option>
            {index.sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
          <select
            value={filters.sort}
            onChange={(e) => onChange({ ...filters, sort: e.target.value as SortKey })}
            className={sel}
          >
            <option value="updated">Recently edited</option>
            <option value="created">Recently created</option>
            <option value="title">Title A–Z</option>
          </select>
          {active > 0 && (
            <button
              type="button"
              onClick={() => onChange({ ...EMPTY_FILTERS, q: filters.q, sort: filters.sort })}
              className="text-xs label-caps text-muted-foreground hover:text-foreground"
            >
              Clear filters
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function NoteRows({
  list,
  index,
  activeId,
  onOpen,
  emptyText,
}: {
  list: ReturnType<typeof usePagedNotes>;
  index: ThoughtIndex;
  activeId: string | null;
  onOpen: (id: string) => void;
  emptyText: string;
}) {
  const { notes: shown, total, hasMore, loadMore, loadingMore, loading, error } = list;
  if (loading) return <p className="px-1 py-2 text-xs text-muted-foreground">Loading…</p>;
  if (error)
    return (
      <p className="px-1 py-2 text-xs text-destructive">
        Could not load notes: {error instanceof Error ? error.message : String(error)}
      </p>
    );
  if (!shown.length) return <p className="px-1 py-2 text-xs text-muted-foreground">{emptyText}</p>;
  return (
    <ul>
      {shown.map((n) => {
        const snippet = plainText(n, index).slice(0, 110);
        const title = displayTitle(n);
        return (
          <li key={n.id}>
            <button
              type="button"
              onClick={() => onOpen(n.id)}
              className={`w-full px-2 py-1.5 text-left hover:bg-muted ${n.id === activeId ? "bg-muted" : ""}`}
            >
              <span className="flex items-center gap-1.5">
                <TypeDot type={n.note_type} />
                <span
                  className={`truncate text-sm flex-1 ${n.title.trim() ? "" : "text-muted-foreground"}`}
                >
                  {title}
                </span>
                {n.pinned && <Pin size={10} className="shrink-0 text-muted-foreground" />}
              </span>
              {snippet && snippet !== title && (
                <span className="block truncate pl-3.5 text-[11px] text-muted-foreground">
                  {snippet}
                </span>
              )}
              <span className="block pl-3.5 text-[10px] text-muted-foreground/70">
                {formatDistanceToNowStrict(new Date(n.updated_at), { addSuffix: true })}
              </span>
            </button>
          </li>
        );
      })}
      {hasMore && (
        <li>
          <button
            type="button"
            onClick={loadMore}
            disabled={loadingMore}
            className="w-full py-2 text-xs label-caps text-muted-foreground hover:text-foreground"
          >
            {loadingMore ? "Loading…" : `Load more (${total - shown.length})`}
          </button>
        </li>
      )}
    </ul>
  );
}
