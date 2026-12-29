import { useState } from "react";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { BoardIcon, type OpenBoard } from "@/components/boards/BoardList";
import { TaskLinks } from "@/components/boards/TaskLinks";
import { createPlannerTask } from "@/lib/boards/planner";
import type { DesignMoodboard } from "@/lib/boards/backend";
import {
  addLink,
  appendElement,
  boardKind,
  removeLinks,
  sortBoards,
  useBoardElements,
  useRefreshWorkspace,
  useWorkspace,
  type BoardKind,
  type WorkspaceLink,
} from "@/lib/boards/workspace";
import { displayTitle } from "@/lib/thoughts/links";
import type { ThoughtNote } from "@/lib/thoughts/data";
import { SectionTitle } from "./bits";

const fail = (e: unknown) => void toast.error(e instanceof Error ? e.message : String(e));

/** Boards and Planner tasks connected to a note. */
export function NoteWorkspace({
  note,
  onOpenBoard,
}: {
  note: ThoughtNote;
  onOpenBoard: OpenBoard;
}) {
  const ws = useWorkspace();
  const refresh = useRefreshWorkspace();
  if (!ws.ready)
    return ws.error ? (
      <p className="text-xs text-muted-foreground">Board and task links could not load.</p>
    ) : null;

  const links = ws.links.filter((l) => l.note_id === note.id);
  const byBoard = new Map<string, WorkspaceLink[]>();
  for (const l of links)
    if (l.board_id) byBoard.set(l.board_id, [...(byBoard.get(l.board_id) ?? []), l]);
  const boards = sortBoards(ws.boards.filter((b) => byBoard.has(b.id)));
  const taskLinks = links.filter((l) => l.task_id);
  const run = (p: Promise<unknown>) => void p.then(refresh).catch(fail);

  return (
    <>
      <section>
        <SectionTitle action={<ConnectBoard note={note} boards={ws.boards} />}>
          Boards · {boards.length}
        </SectionTitle>
        {!boards.length && (
          <p className="text-xs text-muted-foreground">
            Link this note to a Moodboard, Mindmap or Value Matrix, or to one item in it.
          </p>
        )}
        <ul className="space-y-2">
          {boards.map((b) => (
            <LinkedBoard
              key={b.id}
              board={b}
              links={byBoard.get(b.id)!}
              onOpen={onOpenBoard}
              onUnlink={(ids) => run(removeLinks(ids))}
            />
          ))}
        </ul>
      </section>
      <section>
        <SectionTitle>Planner tasks · {taskLinks.length}</SectionTitle>
        <TaskLinks
          ids={taskLinks.map((l) => l.task_id!)}
          title={displayTitle(note)}
          onLink={(id) => run(addLink({ note_id: note.id, task_id: id }))}
          onUnlink={(ids) =>
            run(removeLinks(taskLinks.filter((l) => ids.includes(l.task_id!)).map((l) => l.id)))
          }
          create={(v) => createPlannerTask({ ...v, note_id: note.id })}
        />
      </section>
    </>
  );
}

function LinkedBoard({
  board,
  links,
  onOpen,
  onUnlink,
}: {
  board: DesignMoodboard;
  links: WorkspaceLink[];
  onOpen: OpenBoard;
  onUnlink: (ids: string[]) => void;
}) {
  const elements = useBoardElements(board);
  const kind = board.kind as BoardKind;
  const word = boardKind(kind).element;
  const whole = links.find((l) => !l.element_id);
  const unlink = (id: string, label: string) => (
    <button
      type="button"
      onClick={() => onUnlink([id])}
      className="p-0.5 text-muted-foreground hover:text-foreground"
      title="Remove link (the board stays)"
      aria-label={`Remove link to ${label}`}
    >
      <X size={12} />
    </button>
  );
  return (
    <li>
      <div className="flex items-center gap-1.5">
        <BoardIcon kind={kind} size={12} />
        <button
          type="button"
          onClick={() => onOpen(kind, board.id)}
          className="min-w-0 flex-1 truncate text-left hover:underline"
        >
          {board.title}
          {board.archived && <span className="text-muted-foreground"> · archived</span>}
        </button>
        {whole && unlink(whole.id, board.title)}
      </div>
      <ul className="ml-4 border-l border-border pl-2">
        {links
          .filter((l) => l.element_id)
          .map((l) => {
            const el = elements?.find((e) => e.id === l.element_id);
            return (
              <li key={l.id} className="flex items-center gap-1 text-xs">
                {el || !elements ? (
                  <button
                    type="button"
                    onClick={() => onOpen(kind, board.id, l.element_id!)}
                    className="min-w-0 flex-1 truncate text-left hover:underline"
                  >
                    {el?.title ?? "…"}
                  </button>
                ) : (
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    This {word} was removed from the board
                  </span>
                )}
                {unlink(l.id, el?.title ?? word)}
              </li>
            );
          })}
      </ul>
    </li>
  );
}

/** Pick a board, then the whole board, one of its items, or a new item made from this note. */
function ConnectBoard({ note, boards }: { note: ThoughtNote; boards: DesignMoodboard[] }) {
  const refresh = useRefreshWorkspace();
  const [open, setOpen] = useState(false);
  const [board, setBoard] = useState<DesignMoodboard | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const elements = useBoardElements(board);
  const has = (t: string) => t.toLowerCase().includes(q.trim().toLowerCase());
  const word = board ? boardKind(board.kind).element : "";
  const close = () => {
    setOpen(false);
    setBoard(null);
    setQ("");
  };
  const connect = async (elementId: () => Promise<string | null>) => {
    if (!board || busy) return;
    setBusy(true);
    try {
      await addLink({ note_id: note.id, board_id: board.id, element_id: await elementId() });
      close();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
      await refresh();
    }
  };
  const row =
    "block w-full truncate px-3 py-1.5 text-left text-sm hover:bg-muted disabled:opacity-40";
  return (
    <Popover open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <Plus size={12} /> Board
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0 rounded-none" align="end">
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={board ? `Find a ${word} in ${board.title}…` : "Find a board…"}
          className="w-full border-b border-border bg-transparent px-3 py-2 text-sm outline-none"
        />
        <div className="max-h-72 overflow-y-auto py-1">
          {!board &&
            sortBoards(boards.filter((b) => !b.archived && has(b.title))).map((b) => (
              <button
                key={b.id}
                type="button"
                className={`${row} flex items-center gap-2`}
                onClick={() => {
                  setBoard(b);
                  setQ("");
                }}
              >
                <BoardIcon kind={b.kind} /> <span className="truncate">{b.title}</span>
              </button>
            ))}
          {board && (
            <>
              <button
                type="button"
                className={`${row} text-muted-foreground`}
                onClick={() => setBoard(null)}
              >
                ← Other board
              </button>
              <button
                type="button"
                disabled={busy}
                className={row}
                onClick={() => void connect(async () => null)}
              >
                Whole board
              </button>
              <button
                type="button"
                disabled={busy}
                className={`${row} border-b border-border`}
                onClick={() => void connect(() => appendElement(board.id, displayTitle(note)))}
              >
                + New {word} “{displayTitle(note)}”
              </button>
              {(elements ?? [])
                .filter((e) => has(e.title))
                .slice(0, 100)
                .map((e) => (
                  <button
                    key={e.id}
                    type="button"
                    disabled={busy}
                    className={row}
                    onClick={() => void connect(async () => e.id)}
                  >
                    {e.title}
                  </button>
                ))}
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
