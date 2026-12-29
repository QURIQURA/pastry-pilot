import { useMemo } from "react";
import { toast } from "sonner";
import { format } from "date-fns";
import { SectionTitle } from "@/components/thoughts/bits";
import { ThemeTagFields } from "@/components/thoughts/ThemeTagFields";
import type { ThoughtIndex } from "@/lib/thoughts/data";
import type { DesignMoodboard } from "@/lib/boards/backend";
import { createPlannerTask } from "@/lib/boards/planner";
import {
  addLink,
  boardKind,
  boardPrefix,
  boardTaskIds,
  removeLinks,
  setBoardTag,
  setBoardTheme,
  updateBoard,
  useBoardElements,
  useRefreshWorkspace,
  useWorkspace,
} from "@/lib/boards/workspace";
import { BoardList, type OpenBoard } from "./BoardList";
import { LinkedNoteRow, LinkedNotes } from "./LinkedNotes";
import { TaskLinks } from "./TaskLinks";

/** Connections & Properties of the open board. */
export function BoardSidePanel({
  board,
  index,
  onOpenNote,
  onOpenBoard,
}: {
  board: DesignMoodboard;
  index: ThoughtIndex;
  onOpenNote: (id: string) => void;
  onOpenBoard: OpenBoard;
}) {
  const ws = useWorkspace();
  const refresh = useRefreshWorkspace();
  const elements = useBoardElements(board);
  const kind = boardKind(board.kind);
  const themeIds = ws.boardThemes.filter((r) => r.board_id === board.id).map((r) => r.theme_id);
  const tagIds = ws.boardTags.filter((r) => r.board_id === board.id).map((r) => r.tag_id);
  const inner = ws.links.filter((l) => l.board_id === board.id && l.note_id && l.element_id);
  const taskLinks = ws.links.filter((l) => l.board_id === board.id && l.task_id);
  const tasks = boardTaskIds(board, ws.links);

  // Boards sharing a theme, a tag or a linked note.
  const related = useMemo(() => {
    const keys = (id: string) => [
      ...ws.boardThemes.filter((r) => r.board_id === id).map((r) => r.theme_id),
      ...ws.boardTags.filter((r) => r.board_id === id).map((r) => r.tag_id),
      ...ws.links.filter((l) => l.board_id === id && l.note_id).map((l) => l.note_id!),
    ];
    const mine = new Set(keys(board.id));
    if (!mine.size) return [];
    return ws.boards
      .filter((b) => b.id !== board.id && !b.archived)
      .map((b) => ({ b, score: new Set(keys(b.id).filter((k) => mine.has(k))).size }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)
      .map((x) => x.b);
  }, [ws, board.id]);

  if (!ws.ready)
    return (
      <p className="p-4 text-xs text-muted-foreground">
        {ws.error ? "Connections could not load. The board itself still works." : "Loading"}
      </p>
    );
  const run = (p: Promise<unknown>) =>
    void p.then(refresh).catch((e: unknown) => toast.error((e as Error).message));

  return (
    <div className="space-y-7 p-4 text-sm">
      <section>
        <SectionTitle>Linked notes</SectionTitle>
        <LinkedNotes boardId={board.id} elementId={null} title={board.title} />
      </section>
      {inner.length > 0 && (
        <section className="space-y-2">
          <SectionTitle>
            Notes on {kind.element}s · {inner.length}
          </SectionTitle>
          {inner.map((l) => {
            const el = elements?.find((e) => e.id === l.element_id);
            return (
              <LinkedNoteRow
                key={l.id}
                link={l}
                onOpen={onOpenNote}
                detail={
                  elements && !el
                    ? `${kind.element} removed from the board`
                    : `↳ ${el?.title ?? "…"}`
                }
              />
            );
          })}
        </section>
      )}
      <section>
        <SectionTitle>Planner tasks</SectionTitle>
        <TaskLinks
          ids={tasks.whole}
          title={board.title}
          onLink={(id) => run(addLink({ board_id: board.id, task_id: id }))}
          onUnlink={(ids) =>
            run(removeLinks(taskLinks.filter((l) => ids.includes(l.task_id!)).map((l) => l.id)))
          }
          create={(v) =>
            createPlannerTask({ ...v, board_id: board.id, prefix: boardPrefix(board.kind) })
          }
        />
        {tasks.inside.length > 0 && (
          <div className="mt-3">
            <p className="mb-1 text-[11px] text-muted-foreground">On {kind.element}s</p>
            <TaskLinks ids={tasks.inside} readOnly />
          </div>
        )}
      </section>
      <section>
        <SectionTitle>Properties</SectionTitle>
        <div className="grid grid-cols-[70px_1fr] items-start gap-x-3 gap-y-2">
          <ThemeTagFields
            index={index}
            themeIds={themeIds}
            tagIds={tagIds}
            onTheme={(id, on) => setBoardTheme(board.id, id, on).then(refresh)}
            onTag={(id, on) => setBoardTag(board.id, id, on).then(refresh)}
          />
          <span className="label-caps pt-1 text-muted-foreground">State</span>
          <div className="space-y-1">
            {(
              [
                ["pinned", "Pinned"],
                ["in_progress", "In progress"],
                ["archived", "Archived"],
              ] as const
            ).map(([k, label]) => (
              <label key={k} className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  className="accent-foreground"
                  checked={!!board[k]}
                  onChange={(e) => run(updateBoard(board.id, { [k]: e.target.checked }))}
                />
                {label}
              </label>
            ))}
          </div>
          <span className="label-caps text-muted-foreground">Created</span>
          <span className="text-xs">{format(new Date(board.created_at), "d MMM yyyy")}</span>
          <span className="label-caps text-muted-foreground">Updated</span>
          <span className="text-xs">{format(new Date(board.updated_at), "d MMM yyyy HH:mm")}</span>
        </div>
      </section>
      {related.length > 0 && (
        <section>
          <SectionTitle>Related boards</SectionTitle>
          <BoardList boards={related} onOpen={onOpenBoard} compact />
        </section>
      )}
    </div>
  );
}
