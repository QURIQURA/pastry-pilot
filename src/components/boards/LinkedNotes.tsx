import { createContext, useContext, useEffect, useMemo } from "react";
import { ExternalLink, Link2, Link2Off, NotebookText, Plus } from "lucide-react";
import { toast } from "sonner";
import { NotePicker, TypeDot } from "@/components/thoughts/bits";
import { plainText } from "@/components/thoughts/NoteList";
import { displayTitle } from "@/lib/thoughts/links";
import { createNote, toMeta, usePatchThoughts, useThoughtIndex } from "@/lib/thoughts/data";
import {
  addLink,
  removeLinks,
  useRefreshWorkspace,
  useWorkspace,
  type WorkspaceLink,
} from "@/lib/boards/workspace";

/**
 * Set by the Thought Library around its boards. Outside it (PILOT order moodboards) there is no
 * library to link to, so every note feature hides itself.
 */
export interface BoardNav {
  openNote: (id: string) => void;
  /** The node, card or item in use, so Quick Capture can link to it. */
  onElement: (id: string | null) => void;
}
const BoardNavContext = createContext<BoardNav | null>(null);
export const BoardNavProvider = BoardNavContext.Provider;
export const useBoardNav = () => useContext(BoardNavContext);

export function useReportElement(id: string | null) {
  const nav = useBoardNav();
  const report = nav?.onElement;
  useEffect(() => {
    report?.(id);
    return () => report?.(null);
  }, [report, id]);
}

/** Element id → number of linked notes. */
export function useElementNotes(boardId: string) {
  const { links } = useWorkspace();
  return useMemo(() => {
    const m = new Map<string, number>();
    for (const l of links)
      if (l.board_id === boardId && l.note_id && l.element_id)
        m.set(l.element_id, (m.get(l.element_id) ?? 0) + 1);
    return m;
  }, [links, boardId]);
}

/** Small badge text: tasks done / linked, and number of linked notes. */
export const noteBadge = (tasks: string | undefined, notes: number | undefined) =>
  [tasks && `✓ ${tasks}`, notes && `노트 ${notes}`].filter(Boolean).join(" · ") || undefined;

/** One linked note with its current title and first lines, read from the original. */
export function LinkedNoteRow({
  link,
  detail,
  onOpen,
}: {
  link: WorkspaceLink;
  detail?: string | undefined;
  onOpen: (noteId: string) => void;
}) {
  const { index } = useThoughtIndex();
  const refresh = useRefreshWorkspace();
  const note = index?.noteById.get(link.note_id ?? "");
  if (!note) return null;
  return (
    <div className="flex items-start gap-2 border border-border p-1.5">
      <span className="mt-1">
        <TypeDot type={note.note_type} />
      </span>
      <button
        type="button"
        onClick={() => onOpen(note.id)}
        className="group min-w-0 flex-1 text-left"
        title={displayTitle(note)}
      >
        <span className="block truncate text-xs group-hover:underline">
          {displayTitle(note)}
          {note.archived && <span className="text-muted-foreground"> · Archive</span>}
        </span>
        {detail ? (
          <span className="block truncate text-[10px] text-muted-foreground">{detail}</span>
        ) : (
          note.title &&
          note.excerpt &&
          index && (
            <span className="line-clamp-2 text-[10px] text-muted-foreground">
              {plainText(note, index)}
            </span>
          )
        )}
      </button>
      <button
        type="button"
        title="연결 해제(노트는 지우지 않아요)"
        aria-label="연결 해제"
        onClick={async () => {
          try {
            await removeLinks([link.id]);
            await refresh();
          } catch (e) {
            toast.error((e as Error).message);
          }
        }}
        className="p-1 text-muted-foreground hover:text-foreground"
      >
        <Link2Off className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

/** Notes linked to a board (elementId null) or to one node, card or item. */
export function LinkedNotes({
  boardId,
  elementId,
  title,
  body,
}: {
  boardId: string;
  elementId: string | null;
  /** Title and first text of a note made from this idea. */
  title: string;
  body?: string | undefined;
}) {
  const nav = useBoardNav();
  const { index } = useThoughtIndex();
  const ws = useWorkspace();
  const refresh = useRefreshWorkspace();
  const patch = usePatchThoughts();
  if (!nav) return null;
  if (!ws.ready || !index)
    return (
      <p className="text-[11px] text-muted-foreground">
        {ws.error ? "노트 연결을 불러오지 못했어요." : "불러오는 중…"}
      </p>
    );
  const links = ws.links.filter(
    (l) => l.board_id === boardId && l.note_id && l.element_id === elementId,
  );
  const link = async (noteId: string) => {
    await addLink({ note_id: noteId, board_id: boardId, element_id: elementId });
    await refresh();
  };
  const make = async (t: string, content = "") => {
    const n = await createNote({ title: t.slice(0, 500), content });
    patch((d) => ({ ...d, notes: [toMeta(n), ...d.notes] }));
    await link(n.id);
    return n;
  };
  const fail = (e: unknown) => void toast.error((e as Error).message);
  const btn =
    "inline-flex items-center gap-1 border border-input px-2 py-1 font-mono text-[11px] hover:bg-secondary disabled:opacity-40";
  return (
    <div className="space-y-2">
      {links.map((l) => (
        <LinkedNoteRow key={l.id} link={l} onOpen={nav.openNote} />
      ))}
      {!links.length && (
        <p className="font-mono text-[11px] text-muted-foreground">연결된 노트가 없어요.</p>
      )}
      <div className="flex flex-wrap gap-1">
        <NotePicker
          notes={index.notes.filter((n) => !n.archived)}
          excludeIds={links.map((l) => l.note_id!)}
          onPick={(n) => void link(n.id).catch(fail)}
          onCreate={async (t) => {
            await make(t).catch(fail);
          }}
          trigger={
            <button type="button" className={btn}>
              <Link2 className="h-3 w-3" /> 노트 연결
            </button>
          }
        />
        <button
          type="button"
          className={btn}
          title="이 내용으로 새 노트를 만들고 열어요"
          onClick={() =>
            void make(title.replace(/\s+/g, " ").trim(), body ?? "")
              .then((n) => nav.openNote(n.id))
              .catch(fail)
          }
        >
          <Plus className="h-3 w-3" /> 새 노트로 발전 <ExternalLink className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}

/** Toolbar button: put an existing note on this board as a new, linked node or card. */
export function NoteToBoard({
  boardId,
  className,
  add,
  children,
}: {
  boardId: string;
  className: string;
  /** Adds the element to the open board and returns its id. */
  add: (title: string) => string | Promise<string>;
  children?: React.ReactNode;
}) {
  const nav = useBoardNav();
  const { index } = useThoughtIndex();
  const { ready } = useWorkspace();
  const refresh = useRefreshWorkspace();
  if (!nav || !index || !ready) return null;
  return (
    <NotePicker
      notes={index.notes.filter((n) => !n.archived)}
      allowCreate={false}
      placeholder="Find a note to add…"
      onPick={(n) => {
        void (async () => {
          try {
            const id = await add(displayTitle(n));
            await addLink({ note_id: n.id, board_id: boardId, element_id: id });
            await refresh();
          } catch (e) {
            toast.error((e as Error).message);
          }
        })();
      }}
      trigger={
        <button
          type="button"
          className={className}
          title="Thought Library 노트를 가져와 연결"
          aria-label="기존 노트 가져오기"
        >
          {children ?? <NotebookText className="h-4 w-4" />}
        </button>
      }
    />
  );
}
