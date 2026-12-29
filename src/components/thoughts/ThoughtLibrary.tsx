import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  BookMarked,
  CircleDot,
  Clock,
  Focus,
  GitFork,
  Grid2x2,
  Home,
  Images,
  Inbox,
  Menu,
  Network,
  NotebookText,
  PanelLeft,
  PanelRight,
  Plus,
  Shapes,
  Sparkles,
  Telescope,
  Waypoints,
} from "lucide-react";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useIsMobile } from "@/hooks/use-mobile";
import { BoardNavProvider, type BoardNav } from "@/components/boards/LinkedNotes";
import { BoardList, type OpenBoard } from "@/components/boards/BoardList";
import { BoardSidePanel } from "@/components/boards/BoardSidePanel";
import {
  addLink,
  markBoardOpened,
  pickBoard,
  sortBoards,
  updateBoard,
  useBoardElements,
  useRefreshWorkspace,
  useWorkspace,
  type BoardKind,
} from "@/lib/boards/workspace";
import type { DesignMoodboard } from "@/lib/boards/backend";
import { NoteEditor } from "./NoteEditor";
import { NoteSidePanel } from "./NoteSidePanel";
import { GraphView } from "./GraphView";
import { ThemesView, ThemeTree } from "./ThemesView";
import { SourcesView } from "./SourcesView";
import { Rediscover, type RediscoverView } from "./Rediscover";
import { boardNode } from "@/lib/thoughts/graph";
import { setGraphView } from "@/lib/thoughts/graph-state";
import {
  EMPTY_FILTERS,
  NoteFiltersBar,
  NoteRows,
  usePagedNotes,
  type ListView,
  type NoteFilters,
} from "./NoteList";
import { QuickCaptureBox, SectionTitle, TypeDot } from "./bits";
import { displayTitle } from "@/lib/thoughts/links";
import { LIBRARY } from "@/lib/thoughts/config";
import {
  createNote,
  noteKey,
  toMeta,
  useNote,
  isInboxNote,
  markOpened,
  themeDescendants,
  usePatchThoughts,
  useThoughtIndex,
  type ThoughtIndex,
} from "@/lib/thoughts/data";

export const LIBRARY_VIEWS = [
  "inbox",
  "all",
  "graph",
  "themes",
  "recent",
  "forgotten",
  "progress",
  "sources",
  "archive",
] as const;
export type LibraryView = (typeof LIBRARY_VIEWS)[number];

export interface LibrarySearch {
  view?: LibraryView | undefined;
  note?: string | undefined;
  theme?: string | undefined;
  source?: string | undefined;
  focus?: string | undefined;
  /** Workspace tool deep link: ?tab=&board=&node= (used by links stored in Planner tasks). */
  tab?: BoardKind | undefined;
  board?: string | undefined;
  node?: string | undefined;
}

export interface BoardToolProps {
  kind: BoardKind;
  boardId: string | null;
  nodeId: string | null;
  onSelectBoard: (id: string | null) => void;
}

const TOOLS: { key: BoardKind; label: string; icon: typeof Inbox }[] = [
  { key: "MOOD", label: "Moodboard", icon: Images },
  { key: "MIND", label: "Mindmap", icon: GitFork },
  { key: "MATRIX", label: "Value Matrix", icon: Grid2x2 },
];

const NAV: { key: LibraryView; label: string; icon: typeof Inbox }[] = [
  { key: "inbox", label: "Inbox", icon: Inbox },
  { key: "all", label: "All Items", icon: NotebookText },
  { key: "graph", label: "Graph View", icon: Network },
  { key: "themes", label: "Themes", icon: Shapes },
  { key: "recent", label: "Recent", icon: Clock },
  { key: "forgotten", label: "Forgotten Thoughts", icon: Telescope },
  { key: "progress", label: "In Progress", icon: CircleDot },
  { key: "sources", label: "Sources", icon: BookMarked },
  { key: "archive", label: "Archive", icon: Archive },
];

function usePersistentFlag(key: string, initial: boolean) {
  const [v, setV] = useState(() => {
    if (typeof window === "undefined") return initial;
    const s = window.localStorage.getItem(key);
    return s === null ? initial : s === "1";
  });
  useEffect(() => {
    window.localStorage.setItem(key, v ? "1" : "0");
  }, [key, v]);
  return [v, setV] as const;
}

export function ThoughtLibrary({
  search,
  renderBoards,
}: {
  search: LibrarySearch;
  /** Draws the Moodboard / Mindmap / Value Matrix tool in the centre panel. */
  renderBoards?: ((p: BoardToolProps) => React.ReactNode) | undefined;
}) {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { index, isLoading, error } = useThoughtIndex();
  const patch = usePatchThoughts();
  const qc = useQueryClient();
  const view: LibraryView = search.view ?? "inbox";
  const noteId = search.note ?? null;
  // Old links carry only ?board=, which has always meant a moodboard.
  const tool: BoardKind | null =
    renderBoards && !noteId ? (search.tab ?? (search.board ? "MOOD" : null)) : null;

  const [leftOpen, setLeftOpen] = usePersistentFlag("thoughts.leftOpen", true);
  const [rightOpen, setRightOpen] = usePersistentFlag("thoughts.rightOpen", true);
  // Boards need the width, so their panel starts closed unless the screen is very wide.
  const [boardRightOpen, setBoardRightOpen] = usePersistentFlag(
    "thoughts.boardRightOpen",
    typeof window !== "undefined" && window.innerWidth >= 1800,
  );
  const [elementId, setElementId] = useState<string | null>(null);
  const ws = useWorkspace();
  const refreshWorkspace = useRefreshWorkspace();
  const [focusMode, setFocusMode] = useState(false);
  const [mobileLeft, setMobileLeft] = useState(false);
  const [mobileRight, setMobileRight] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [filters, setFilters] = useState<NoteFilters>(EMPTY_FILTERS);

  /* ---------- navigation + note history ---------- */
  const go = useCallback(
    (s: LibrarySearch) => {
      void navigate({ to: LIBRARY.route, search: s as never });
      setMobileLeft(false);
    },
    [navigate],
  );
  const hist = useRef<{ stack: string[]; pos: number }>({ stack: [], pos: -1 });
  const [, bump] = useState(0);
  const fromHistory = useRef(false);

  useEffect(() => {
    if (!noteId) return;
    if (!fromHistory.current) {
      const h = hist.current;
      if (h.stack[h.pos] !== noteId) {
        h.stack = [...h.stack.slice(0, h.pos + 1), noteId].slice(-100);
        h.pos = h.stack.length - 1;
        bump((x) => x + 1);
      }
    }
    fromHistory.current = false;
    void markOpened(noteId);
    patch((d) => ({
      ...d,
      notes: d.notes.map((n) =>
        n.id === noteId ? { ...n, last_opened_at: new Date().toISOString() } : n,
      ),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId]);

  const openNote = useCallback(
    (id: string) =>
      go({
        view: view === "graph" ? "all" : view,
        note: id,
        theme: search.theme,
        source: search.source,
      }),
    [go, view, search.theme, search.source],
  );
  const openBoard: OpenBoard = useCallback(
    (kind, id, node) => {
      setMobileRight(false);
      go({ tab: kind, board: id, node });
    },
    [go],
  );
  const boardNav = useMemo<BoardNav>(() => ({ openNote, onElement: setElementId }), [openNote]);
  const activeBoard = tool ? pickBoard(ws.boards, tool, search.board ?? null) : null;
  // Recent and Forgotten need to know when a board was opened. Skipped until the column exists.
  const openedBoardId =
    activeBoard && activeBoard.last_opened_at !== undefined ? activeBoard.id : null;
  useEffect(() => {
    if (!openedBoardId) return;
    const at = new Date().toISOString();
    const queryKey = ["design_moodboards"];
    void (async () => {
      // A board list already on its way would bring back the old date.
      await qc.cancelQueries({ queryKey });
      qc.setQueryData<DesignMoodboard[]>(queryKey, (rows) =>
        rows?.map((b) => (b.id === openedBoardId ? { ...b, last_opened_at: at } : b)),
      );
      await markBoardOpened(openedBoardId, at);
      await qc.invalidateQueries({ queryKey });
    })();
  }, [openedBoardId, qc]);
  const activeElement =
    useBoardElements(elementId ? activeBoard : null)?.find((e) => e.id === elementId) ?? null;
  const captureLink =
    activeBoard && ws.ready
      ? {
          label: activeElement
            ? `${activeBoard.title} / ${activeElement.title}`
            : activeBoard.title,
          link: async (n: { id: string }) => {
            await addLink({
              note_id: n.id,
              board_id: activeBoard.id,
              element_id: activeElement?.id ?? null,
            });
            await refreshWorkspace();
          },
        }
      : undefined;
  const stepHistory = (dir: -1 | 1) => {
    const h = hist.current;
    const pos = h.pos + dir;
    if (pos < 0 || pos >= h.stack.length) return;
    h.pos = pos;
    fromHistory.current = true;
    bump((x) => x + 1);
    go({ view: view === "graph" ? "all" : view, note: h.stack[pos] });
  };

  const newNote = async () => {
    try {
      const n = await createNote({});
      patch((d) => ({ ...d, notes: [toMeta(n), ...d.notes] }));
      qc.setQueryData(noteKey(n.id), n);
      go({
        view: view === "archive" || view === "graph" ? "all" : view,
        note: n.id,
        theme: search.theme,
        source: search.source,
      });
    } catch (err) {
      toast.error(`Could not create note: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  // Ctrl/⌘+Shift+K → quick capture anywhere in the library.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCaptureOpen(true);
      }
      if (e.key === "Escape" && focusMode) setFocusMode(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusMode]);

  const note = noteId && index ? (index.noteById.get(noteId) ?? null) : null;
  const listKind: ListView = view === "inbox" || view === "archive" ? view : "all";

  const board =
    tool && renderBoards ? (
      <BoardNavProvider value={index ? boardNav : null}>
        {renderBoards({
          kind: tool,
          boardId: search.board ?? null,
          nodeId: search.node ?? null,
          onSelectBoard: (id) => go({ tab: tool, board: id ?? undefined }),
        })}
      </BoardNavProvider>
    ) : null;

  // The boards do not depend on the notes, so they stay usable when notes cannot load.
  if (error && renderBoards) {
    return (
      <div className="space-y-3">
        <p className="border border-border px-3 py-2 text-xs text-muted-foreground">
          Notes could not load: {error instanceof Error ? error.message : JSON.stringify(error)}
        </p>
        <div className="flex gap-1">
          {TOOLS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => go({ tab: t.key })}
              className={`border border-border px-3 py-1.5 label-caps hover:bg-muted ${tool === t.key ? "bg-muted" : ""}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {board}
      </div>
    );
  }
  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4 text-center">
        <div>
          <p className="label-caps">Thought Library unavailable</p>
          <p className="mt-2 text-sm text-muted-foreground">
            {error instanceof Error ? error.message : String(error)}
          </p>
        </div>
      </div>
    );
  }
  if (isLoading || !index) {
    return (
      <div className="min-h-screen flex items-center justify-center label-caps text-muted-foreground">
        Loading
      </div>
    );
  }

  const allBoards = renderBoards ? ws.boards : [];
  const inboxCount = index.notes.filter((n) => isInboxNote(n, index)).length;
  const showLeft = !isMobile && leftOpen && !focusMode;
  const hasPanel = !!note || !!activeBoard;
  const panelOpen = note ? rightOpen : boardRightOpen;
  const showRight = !isMobile && hasPanel && panelOpen && !focusMode;
  const h = hist.current;

  const leftPanel = (
    <LeftPanel
      index={index}
      pinnedBoards={sortBoards(allBoards.filter((b) => b.pinned && !b.archived))}
      boards={allBoards}
      onOpenBoard={openBoard}
      view={view}
      tool={tool}
      tools={renderBoards ? TOOLS : []}
      onTool={(k) => go({ tab: k })}
      noteId={noteId}
      themeId={search.theme ?? null}
      inboxCount={inboxCount}
      listKind={listKind}
      filters={filters}
      onFilters={setFilters}
      onNav={(v) => go({ view: v })}
      onOpenNote={openNote}
      onOpenTheme={(id) => go({ view: "themes", theme: id })}
      onNewNote={() => void newNote()}
    />
  );

  const sidePanel = activeBoard ? (
    <BoardNavProvider value={boardNav}>
      <PanelHeader onLocalGraph={() => go({ view: "graph", focus: boardNode(activeBoard.id) })} />
      <BoardSidePanel
        key={activeBoard.id}
        board={activeBoard}
        index={index}
        onOpenNote={(id) => {
          setMobileRight(false);
          openNote(id);
        }}
        onOpenBoard={openBoard}
      />
    </BoardNavProvider>
  ) : note ? (
    <>
      <PanelHeader onLocalGraph={() => go({ view: "graph", focus: note.id })} />
      <NoteSidePanel
        note={note}
        index={index}
        onOpenNote={(id) => {
          setMobileRight(false);
          openNote(id);
        }}
        onOpenSource={(id) => {
          setMobileRight(false);
          go({ view: "sources", source: id });
        }}
        onOpenBoard={renderBoards ? openBoard : undefined}
      />
    </>
  ) : null;

  let main: React.ReactNode;
  if (board) {
    main = <div className="p-3">{board}</div>;
  } else if (noteId && !note) {
    main = (
      <div className="p-8 text-sm text-muted-foreground">
        This note no longer exists.{" "}
        <button type="button" className="underline" onClick={() => go({ view })}>
          Back
        </button>
      </div>
    );
  } else if (note) {
    main = (
      <NoteEditorLoader
        key={note.id}
        note={note}
        index={index}
        onOpenNote={openNote}
        onDeleted={() => go({ view })}
        focusMode={focusMode}
      />
    );
  } else if (view === "graph") {
    main = (
      <GraphView
        index={index}
        onOpenNote={(id) => go({ view: "all", note: id })}
        onOpenBoard={renderBoards ? openBoard : undefined}
        focus={search.focus ?? null}
      />
    );
  } else if (view === "themes") {
    main = (
      <ThemesView
        index={index}
        themeId={search.theme ?? null}
        onSelectTheme={(id) => go({ view: "themes", theme: id ?? undefined })}
        onOpenNote={(id) => go({ view: "themes", theme: search.theme, note: id })}
        onOpenBoard={renderBoards ? openBoard : undefined}
        onOpenSource={(id) => go({ view: "sources", source: id })}
        isMobile={isMobile}
      />
    );
  } else if (view === "sources") {
    main = (
      <SourcesView
        index={index}
        sourceId={search.source ?? null}
        onSelectSource={(id) => go({ view: "sources", source: id ?? undefined })}
        onOpenNote={(id) => go({ view: "sources", source: search.source, note: id })}
        isMobile={isMobile}
      />
    );
  } else if (view === "recent" || view === "forgotten" || view === "progress") {
    const list: RediscoverView = view;
    main = (
      <div className="mx-auto max-w-2xl px-4 sm:px-8 py-6">
        <Rediscover
          key={list}
          view={list}
          index={index}
          ws={ws}
          onOpenNote={openNote}
          onOpenBoard={renderBoards ? openBoard : undefined}
          onGraph={() => {
            setGraphView(list);
            go({ view: "graph" });
          }}
        />
      </div>
    );
  } else {
    main = (
      <div className="mx-auto max-w-2xl px-4 sm:px-8 py-6 space-y-6">
        {view === "inbox" && (
          <section>
            <h2 className="text-xl font-light">Inbox</h2>
            <p className="mt-1 mb-3 text-xs text-muted-foreground">
              Capture first, organise later. Notes stay here until they have a type or a theme.
            </p>
            <QuickCaptureBox autoFocus={!isMobile} />
          </section>
        )}
        {view === "all" && (
          <section className="flex items-center justify-between">
            <h2 className="text-xl font-light">
              All Items{" "}
              <span className="text-sm text-muted-foreground">
                {index.notes.filter((n) => !n.archived).length +
                  allBoards.filter((b) => !b.archived).length}
              </span>
            </h2>
            <button
              type="button"
              onClick={() => void newNote()}
              className="flex items-center gap-1 border border-border px-3 py-1.5 label-caps hover:bg-muted"
            >
              <Plus size={12} /> New note
            </button>
          </section>
        )}
        {view === "archive" && <h2 className="text-xl font-light">Archive</h2>}
        {(isMobile || view !== "all") && (
          <section className="space-y-2">
            {isMobile && <NoteFiltersBar index={index} filters={filters} onChange={setFilters} />}
            <ListBlock
              header={
                view !== "all" && !isMobile
                  ? (total) => (
                      <SectionTitle>
                        {view === "inbox"
                          ? `Waiting to be organised · ${total}`
                          : `Archived · ${total}`}
                      </SectionTitle>
                    )
                  : undefined
              }
              view={listKind}
              filters={filters}
              index={index}
              activeId={null}
              onOpen={openNote}
              emptyText={
                view === "inbox"
                  ? "Inbox is empty."
                  : view === "archive"
                    ? "Nothing archived."
                    : "No notes yet."
              }
            />
          </section>
        )}
        {(view === "all" || view === "archive") && (
          <BoardSection
            boards={filterBoards(
              allBoards.filter((b) => !!b.archived === (view === "archive")),
              filters,
              ws,
              index,
            )}
            onOpen={openBoard}
            onRestore={
              view === "archive"
                ? (id) =>
                    void updateBoard(id, { archived: false })
                      .then(refreshWorkspace)
                      .catch((e: unknown) => toast.error((e as Error).message))
                : undefined
            }
          />
        )}
        {view === "all" && !isMobile && !index.notes.length && (
          <p className="text-sm text-muted-foreground">
            No notes yet. Start with Quick Capture in the Inbox, or create a note.
          </p>
        )}
        {view === "all" && !isMobile && index.notes.length > 0 && (
          <p className="text-sm text-muted-foreground">
            Select a note from the list, or open the Graph View to explore connections.
          </p>
        )}
      </div>
    );
  }

  const iconBtn = "border border-border p-2 hover:bg-muted disabled:opacity-30";
  const fullHeightMain =
    !note &&
    !tool &&
    (view === "graph" ||
      (view === "themes" && !!search.theme) ||
      (view === "sources" && !!search.source));

  return (
    <div className={LIBRARY.shellClass}>
      <header className="border-b border-border shrink-0">
        <div className="px-3 sm:px-4 py-2 flex items-center gap-2">
          {isMobile ? (
            <button
              type="button"
              onClick={() => setMobileLeft(true)}
              className={iconBtn}
              aria-label="Open navigation"
            >
              <Menu size={14} />
            </button>
          ) : (
            <Link to="/" className={iconBtn} aria-label={`Back to ${LIBRARY.homeLabel}`}>
              <Home size={14} />
            </Link>
          )}
          {!isMobile && (
            <button
              type="button"
              onClick={() => setLeftOpen(!leftOpen)}
              className={iconBtn}
              aria-label="Toggle left panel"
              disabled={focusMode}
            >
              <PanelLeft size={14} />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <p className="label-caps text-muted-foreground leading-none">{LIBRARY.osLabel}</p>
            <h1 className="text-base font-light tracking-tight truncate">
              Thought Library
              {note && <span className="text-muted-foreground"> / {displayTitle(note)}</span>}
              {tool && (
                <span className="text-muted-foreground">
                  {" "}
                  / {TOOLS.find((t) => t.key === tool)?.label}
                  {activeBoard && ` / ${activeBoard.title}`}
                </span>
              )}
            </h1>
          </div>
          <button
            type="button"
            onClick={() => stepHistory(-1)}
            disabled={h.pos <= 0}
            className={iconBtn}
            aria-label="Previous note"
          >
            <ArrowLeft size={14} />
          </button>
          <button
            type="button"
            onClick={() => stepHistory(1)}
            disabled={h.pos >= h.stack.length - 1}
            className={`${iconBtn} hidden sm:block`}
            aria-label="Next note"
          >
            <ArrowRight size={14} />
          </button>
          <button
            type="button"
            onClick={() => setCaptureOpen(true)}
            className={`${iconBtn} flex items-center gap-1`}
            aria-label="Quick capture"
            title="Quick capture (Ctrl/⌘+Shift+K)"
          >
            <Sparkles size={14} />
            <span className="label-caps hidden md:inline">Capture</span>
          </button>
          <button
            type="button"
            onClick={() => void newNote()}
            className={`${iconBtn} flex items-center gap-1`}
            aria-label="New note"
          >
            <Plus size={14} />
            <span className="label-caps hidden md:inline">Note</span>
          </button>
          {(note || tool) && !isMobile && (
            <button
              type="button"
              onClick={() => setFocusMode(!focusMode)}
              className={`${iconBtn} ${focusMode ? "bg-muted" : ""}`}
              aria-label="Focus mode"
              title="Focus mode (Esc to exit)"
            >
              <Focus size={14} />
            </button>
          )}
          {hasPanel &&
            (isMobile ? (
              <button
                type="button"
                onClick={() => setMobileRight(true)}
                className={iconBtn}
                aria-label="Connections"
              >
                <PanelRight size={14} />
              </button>
            ) : (
              <button
                type="button"
                onClick={() =>
                  note ? setRightOpen(!rightOpen) : setBoardRightOpen(!boardRightOpen)
                }
                className={iconBtn}
                aria-label="Toggle right panel"
                disabled={focusMode}
              >
                <PanelRight size={14} />
              </button>
            ))}
        </div>
      </header>

      <div className="flex flex-1 min-h-0">
        {showLeft && (
          <aside className="w-72 shrink-0 border-r border-border overflow-y-auto">
            {leftPanel}
          </aside>
        )}
        <main
          className={`flex-1 min-w-0 ${fullHeightMain ? "overflow-hidden" : "overflow-y-auto"}`}
        >
          {main}
        </main>
        {showRight && (
          <aside className="w-80 shrink-0 border-l border-border overflow-y-auto">
            {sidePanel}
          </aside>
        )}
      </div>

      {isMobile && (
        <>
          <Sheet open={mobileLeft} onOpenChange={setMobileLeft}>
            <SheetContent side="left" className="w-[85vw] max-w-sm p-0 overflow-y-auto">
              <SheetTitle className="sr-only">Thought Library navigation</SheetTitle>
              <div className="px-3 pt-3">
                <Link
                  to="/"
                  className="flex items-center gap-2 text-xs label-caps text-muted-foreground"
                >
                  <Home size={12} /> {LIBRARY.homeLabel}
                </Link>
              </div>
              {leftPanel}
            </SheetContent>
          </Sheet>
          <Sheet open={mobileRight} onOpenChange={setMobileRight}>
            <SheetContent side="right" className="w-[90vw] max-w-sm p-0 overflow-y-auto">
              <SheetTitle className="sr-only">Connections</SheetTitle>
              {sidePanel}
            </SheetContent>
          </Sheet>
        </>
      )}

      <Dialog open={captureOpen} onOpenChange={setCaptureOpen}>
        <DialogContent className="rounded-none max-w-lg">
          <DialogTitle className="label-caps font-normal">Quick Capture</DialogTitle>
          <QuickCaptureBox autoFocus linkTo={captureLink} onSaved={() => setCaptureOpen(false)} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Text, theme and tag filters apply to boards too; note type and source filters leave them out. */
function filterBoards(
  boards: ReturnType<typeof useWorkspace>["boards"],
  f: NoteFilters,
  ws: ReturnType<typeof useWorkspace>,
  index: ThoughtIndex,
) {
  if (f.type || f.sourceId) return [];
  const q = f.q.trim().toLowerCase();
  const themes = f.themeId ? themeDescendants(f.themeId, index.themes) : null;
  return sortBoards(
    boards.filter(
      (b) =>
        (!q || b.title.toLowerCase().includes(q)) &&
        (!themes || ws.boardThemes.some((r) => r.board_id === b.id && themes.has(r.theme_id))) &&
        (!f.tagId || ws.boardTags.some((r) => r.board_id === b.id && r.tag_id === f.tagId)),
    ),
  );
}

function PanelHeader({ onLocalGraph }: { onLocalGraph: () => void }) {
  return (
    <div className="flex items-center justify-between border-b border-border px-4 py-2">
      <span className="label-caps text-muted-foreground">Connections</span>
      <button
        type="button"
        onClick={onLocalGraph}
        className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      >
        <Waypoints size={12} /> Local graph
      </button>
    </div>
  );
}

function BoardSection({
  boards,
  onOpen,
  onRestore,
}: {
  boards: ReturnType<typeof useWorkspace>["boards"];
  onOpen: OpenBoard;
  onRestore?: ((id: string) => void) | undefined;
}) {
  if (!boards.length) return null;
  return (
    <section>
      <SectionTitle>Boards · {boards.length}</SectionTitle>
      <BoardList
        boards={boards}
        onOpen={onOpen}
        action={
          onRestore &&
          ((b) => (
            <button
              type="button"
              onClick={() => onRestore(b.id)}
              className="border border-border px-2 py-0.5 text-[10px] label-caps hover:bg-muted"
            >
              Restore
            </button>
          ))
        }
      />
    </section>
  );
}

function LeftPanel({
  index,
  pinnedBoards,
  boards,
  onOpenBoard,
  view,
  tool,
  tools,
  onTool,
  noteId,
  themeId,
  inboxCount,
  listKind,
  filters,
  onFilters,
  onNav,
  onOpenNote,
  onOpenTheme,
  onNewNote,
}: {
  index: ThoughtIndex;
  pinnedBoards: ReturnType<typeof useWorkspace>["boards"];
  boards: ReturnType<typeof useWorkspace>["boards"];
  onOpenBoard: OpenBoard;
  view: LibraryView;
  tool: BoardKind | null;
  tools: typeof TOOLS;
  onTool: (k: BoardKind) => void;
  noteId: string | null;
  themeId: string | null;
  inboxCount: number;
  listKind: ListView;
  filters: NoteFilters;
  onFilters: (f: NoteFilters) => void;
  onNav: (v: LibraryView) => void;
  onOpenNote: (id: string) => void;
  onOpenTheme: (id: string) => void;
  onNewNote: () => void;
}) {
  const pinned = index.notes.filter((n) => n.pinned && !n.archived);
  const recent = [
    ...index.notes.map((n) => ({ at: n.last_opened_at, archived: n.archived, note: n })),
    ...boards.map((b) => ({ at: b.last_opened_at, archived: b.archived, board: b })),
  ]
    .filter((x) => x.at && !x.archived)
    .sort((a, b) => Date.parse(b.at!) - Date.parse(a.at!))
    .slice(0, 6);
  const [showThemes, setShowThemes] = useState(true);
  return (
    <div className="p-3 space-y-5">
      <nav className="space-y-0.5">
        {NAV.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => onNav(key)}
            className={`flex w-full items-center gap-2 px-2 py-1.5 text-sm hover:bg-muted ${view === key && !noteId && !tool ? "bg-muted" : ""} ${view === key && !tool ? "font-normal" : ""}`}
          >
            <Icon size={14} className="text-muted-foreground" />
            <span className="flex-1 text-left">{label}</span>
            {key === "inbox" && inboxCount > 0 && (
              <span className="text-[10px] text-muted-foreground">{inboxCount}</span>
            )}
          </button>
        ))}
      </nav>

      {tools.length > 0 && (
        <section>
          <SectionTitle>Workspace Tools</SectionTitle>
          {tools.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => onTool(key)}
              className={`flex w-full items-center gap-2 px-2 py-1.5 text-sm hover:bg-muted ${tool === key ? "bg-muted font-normal" : ""}`}
            >
              <Icon size={14} className="text-muted-foreground" />
              <span className="flex-1 text-left">{label}</span>
            </button>
          ))}
        </section>
      )}

      {index.themes.length > 0 && (
        <section>
          <SectionTitle
            action={
              <button
                type="button"
                onClick={() => setShowThemes(!showThemes)}
                className="text-[10px] label-caps text-muted-foreground"
              >
                {showThemes ? "Hide" : "Show"}
              </button>
            }
          >
            Themes
          </SectionTitle>
          {showThemes && (
            <ThemeTree
              index={index}
              selectedId={view === "themes" ? themeId : null}
              onSelect={onOpenTheme}
            />
          )}
        </section>
      )}

      {(pinned.length > 0 || pinnedBoards.length > 0) && (
        <section>
          <SectionTitle>Pinned</SectionTitle>
          <MiniList notes={pinned} activeId={noteId} onOpen={onOpenNote} />
          <BoardList boards={pinnedBoards} onOpen={onOpenBoard} compact />
        </section>
      )}

      {recent.length > 0 && (
        <section>
          <SectionTitle>Recently opened</SectionTitle>
          {recent.map((x) =>
            "note" in x ? (
              <MiniList key={x.note.id} notes={[x.note]} activeId={noteId} onOpen={onOpenNote} />
            ) : (
              <BoardList key={x.board.id} boards={[x.board]} onOpen={onOpenBoard} compact />
            ),
          )}
        </section>
      )}

      <section className="space-y-2">
        <NoteFiltersBar index={index} filters={filters} onChange={onFilters} />
        <ListBlock
          header={(total) => (
            <SectionTitle
              action={
                <button
                  type="button"
                  onClick={onNewNote}
                  className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                >
                  <Plus size={12} /> New
                </button>
              }
            >
              {listKind === "inbox" ? "Inbox" : listKind === "archive" ? "Archive" : "Notes"} ·{" "}
              {total}
            </SectionTitle>
          )}
          view={listKind}
          filters={filters}
          index={index}
          activeId={noteId}
          onOpen={onOpenNote}
          emptyText={
            filters.q || filters.themeId || filters.tagId || filters.type || filters.sourceId
              ? "No notes match."
              : listKind === "inbox"
                ? "Inbox is empty."
                : "No notes yet."
          }
        />
      </section>
    </div>
  );
}

function MiniList({
  notes,
  activeId,
  onOpen,
}: {
  notes: ThoughtIndex["notes"];
  activeId: string | null;
  onOpen: (id: string) => void;
}) {
  return (
    <ul>
      {notes.map((n) => (
        <li key={n.id}>
          <button
            type="button"
            onClick={() => onOpen(n.id)}
            className={`flex w-full items-center gap-1.5 px-2 py-1 text-left text-sm hover:bg-muted ${n.id === activeId ? "bg-muted" : ""}`}
          >
            <TypeDot type={n.note_type} />
            <span className="truncate">{displayTitle(n)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Server-paged note list with an optional header that shows the total. */
function ListBlock({
  header,
  view,
  filters,
  index,
  activeId,
  onOpen,
  emptyText,
}: {
  header?: ((total: number) => React.ReactNode) | undefined;
  view: ListView;
  filters: NoteFilters;
  index: ThoughtIndex;
  activeId: string | null;
  onOpen: (id: string) => void;
  emptyText: string;
}) {
  const list = usePagedNotes(index, view, filters);
  return (
    <>
      {header?.(list.total)}
      <NoteRows
        list={list}
        index={index}
        activeId={activeId}
        onOpen={onOpen}
        emptyText={emptyText}
      />
    </>
  );
}

/** Loads the open note's full text, then mounts the editor. */
function NoteEditorLoader(props: Omit<React.ComponentProps<typeof NoteEditor>, "full">) {
  const q = useNote(props.note.id);
  if (q.error)
    return (
      <p className="p-8 text-sm text-destructive">
        Could not load note: {q.error instanceof Error ? q.error.message : String(q.error)}
      </p>
    );
  if (!q.data) return <p className="p-8 label-caps text-muted-foreground">Loading</p>;
  return <NoteEditor {...props} full={q.data} />;
}
