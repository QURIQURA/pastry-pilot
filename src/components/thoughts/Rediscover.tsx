import { useMemo } from "react";
import { Network } from "lucide-react";
import { BoardIcon, type OpenBoard } from "@/components/boards/BoardList";
import {
  boardElements,
  boardKind,
  useWorkspaceTasks,
  type BoardKind,
  type Workspace,
} from "@/lib/boards/workspace";
import { displayTitle } from "@/lib/thoughts/links";
import type { ThoughtIndex } from "@/lib/thoughts/data";
import { buildGraph, daysSince, isInProgress, type GraphItem } from "@/lib/thoughts/graph";
import { TypeDot } from "./bits";
import { plainText } from "./NoteList";
import { PeriodSelect, usePeriod } from "./PeriodSelect";

export type RediscoverView = "recent" | "forgotten" | "progress";

const TEXT: Record<RediscoverView, { title: string; hint: string; empty: string }> = {
  recent: {
    title: "Recent",
    hint: "Notes and boards you wrote, edited or opened lately.",
    empty: "Nothing in this period.",
  },
  forgotten: {
    title: "Forgotten Thoughts",
    hint: "Thoughts you have not looked at for a while. Nothing here is overdue; it is here to be found again.",
    empty: "Nothing has been left unopened that long.",
  },
  progress: {
    title: "In Progress",
    hint: "Notes and boards you marked as in progress, or that have an open Planner task.",
    empty: "Nothing is marked as in progress.",
  },
};

const ago = (iso: string) => {
  const d = Math.floor(daysSince(iso, Date.now()));
  return d < 1 ? "Today" : d === 1 ? "Yesterday" : `${d} days ago`;
};
const reason = (i: GraphItem) =>
  [
    i.inProgress && "Marked by you",
    i.tasksOpen > 0 && `${i.tasksTotal - i.tasksOpen} of ${i.tasksTotal} tasks done`,
  ]
    .filter(Boolean)
    .join(" · ");

/** Recent, Forgotten Thoughts and In Progress: notes and boards in one list. */
export function Rediscover({
  view,
  index,
  ws,
  onOpenNote,
  onOpenBoard,
  onGraph,
}: {
  view: RediscoverView;
  index: ThoughtIndex;
  ws: Workspace;
  onOpenNote: (id: string) => void;
  onOpenBoard?: OpenBoard | undefined;
  onGraph: () => void;
}) {
  const [recentDays, setRecentDays] = usePeriod("recent");
  const [forgottenDays, setForgottenDays] = usePeriod("forgotten");
  const { tasks, loading, error } = useWorkspaceTasks(ws, view === "progress");
  const items = useMemo(() => {
    const now = Date.now();
    const g = buildGraph({
      index,
      boards: onOpenBoard ? ws.boards : [],
      links: ws.links,
      boardThemes: [],
      boardTags: [],
      tasks,
      expanded: new Set(),
      elementsOf: boardElements,
      titleOf: displayTitle,
    });
    const rows = [...g.items.values()].filter(
      (i) =>
        i.kind !== "TASK" &&
        !i.archived &&
        (view === "progress"
          ? isInProgress(i)
          : view === "recent"
            ? daysSince(i.seen, now) <= recentDays
            : daysSince(i.seen, now) > forgottenDays),
    );
    // Forgotten starts with what has been waiting longest.
    const dir = view === "forgotten" ? 1 : -1;
    return rows.sort((a, b) => dir * (Date.parse(a.seen) - Date.parse(b.seen)));
  }, [index, ws, tasks, view, recentDays, forgottenDays, onOpenBoard]);

  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-light">
          {TEXT[view].title} <span className="text-sm text-muted-foreground">{items.length}</span>
        </h2>
        <div className="flex items-center gap-2">
          {view === "recent" && (
            <PeriodSelect name="recent" value={recentDays} onChange={setRecentDays} />
          )}
          {view === "forgotten" && (
            <PeriodSelect name="forgotten" value={forgottenDays} onChange={setForgottenDays} />
          )}
          <button
            type="button"
            onClick={onGraph}
            className="flex items-center gap-1 border border-border px-2 py-0.5 text-xs hover:bg-muted"
          >
            <Network size={12} /> Show in graph
          </button>
        </div>
      </div>
      <p className="mt-1 mb-3 text-xs text-muted-foreground">{TEXT[view].hint}</p>
      {error && (
        <p className="mb-2 text-xs text-muted-foreground">
          Planner tasks could not load, so only what you marked yourself is listed.
        </p>
      )}
      {!items.length && (
        <p className="text-sm text-muted-foreground">{loading ? "Loading…" : TEXT[view].empty}</p>
      )}
      <ul className="divide-y divide-border">
        {items.map((i) => {
          const note = i.kind === "NOTE" ? index.noteById.get(i.id) : undefined;
          const snippet = note ? plainText(note, index).slice(0, 140) : "";
          return (
            <li key={i.key}>
              <button
                type="button"
                onClick={() => (note ? onOpenNote(i.id) : onOpenBoard?.(i.kind as BoardKind, i.id))}
                className="flex w-full items-start gap-2 px-1 py-2 text-left hover:bg-muted"
              >
                <span className="flex h-5 w-4 shrink-0 items-center justify-center">
                  {note ? <TypeDot type={note.note_type} /> : <BoardIcon kind={i.kind} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-sm">{i.title}</span>
                  {snippet && snippet !== i.title && (
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {snippet}
                    </span>
                  )}
                </span>
                <span className="shrink-0 pt-0.5 text-[10px] text-muted-foreground">
                  {view === "progress"
                    ? reason(i)
                    : `${note ? "" : `${boardKind(i.kind).label} · `}${ago(i.seen)}`}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
