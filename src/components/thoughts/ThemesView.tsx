import { useEffect, useMemo, useState } from "react";
import { ChevronRight, Plus, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { GraphView } from "./GraphView";
import { NotePicker, SectionTitle, TypeDot } from "./bits";
import { NoteLinkWithPreview } from "./MarkdownView";
import { BoardList, type OpenBoard } from "@/components/boards/BoardList";
import { TaskLinks } from "@/components/boards/TaskLinks";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  BOARD_KINDS,
  boardTaskIds,
  boardsOfThemes,
  createBoard,
  setBoardTheme,
  setSourceTheme,
  sortBoards,
  useRefreshWorkspace,
  useWorkspace,
  type BoardKind,
} from "@/lib/boards/workspace";
import { displayTitle } from "@/lib/thoughts/links";
import {
  addNoteTheme,
  createNote,
  createTheme,
  deleteTheme,
  removeNoteTheme,
  themeDescendants,
  updateTheme,
  useRefreshThoughts,
  type ThoughtIndex,
  type ThoughtTheme,
} from "@/lib/thoughts/data";

export function ThemeTree({
  index,
  selectedId,
  onSelect,
  depthStart = 0,
}: {
  index: ThoughtIndex;
  selectedId?: string | null;
  onSelect: (id: string) => void;
  depthStart?: number;
}) {
  const children = useMemo(() => {
    const m = new Map<string | null, ThoughtTheme[]>();
    for (const t of index.themes) {
      const p = t.parent_id && index.themeById.has(t.parent_id) ? t.parent_id : null;
      m.set(p, [...(m.get(p) ?? []), t]);
    }
    return m;
  }, [index]);
  const ws = useWorkspace();
  const count = (id: string) => {
    const ids = themeDescendants(id, index.themes);
    const notes = new Set<string>();
    for (const tid of ids)
      for (const n of index.notesOfTheme.get(tid) ?? [])
        if (!index.noteById.get(n)?.archived) notes.add(n);
    return notes.size + boardsOfThemes(ws, ids).length;
  };
  const render = (parent: string | null, depth: number, seen: Set<string>): React.ReactNode =>
    (children.get(parent) ?? []).map((t) => {
      if (seen.has(t.id)) return null;
      const next = new Set(seen).add(t.id);
      return (
        <div key={t.id}>
          <button
            type="button"
            onClick={() => onSelect(t.id)}
            className={`flex w-full items-center gap-1 py-1 pr-2 text-left text-sm hover:bg-muted ${selectedId === t.id ? "bg-muted" : ""}`}
            style={{ paddingLeft: 8 + (depth + depthStart) * 14 }}
          >
            {depth > 0 && <ChevronRight size={11} className="text-muted-foreground shrink-0" />}
            <span className="truncate flex-1">{t.name}</span>
            <span className="text-[10px] text-muted-foreground">{count(t.id)}</span>
          </button>
          {render(t.id, depth + 1, next)}
        </div>
      );
    });
  return <div>{render(null, 0, new Set())}</div>;
}

export function ThemesView({
  index,
  themeId,
  onSelectTheme,
  onOpenNote,
  onOpenBoard,
  onOpenSource,
  isMobile,
}: {
  index: ThoughtIndex;
  themeId: string | null;
  onSelectTheme: (id: string | null) => void;
  onOpenNote: (id: string) => void;
  onOpenBoard?: OpenBoard | undefined;
  onOpenSource: (id: string) => void;
  isMobile: boolean;
}) {
  const refresh = useRefreshThoughts();
  const [newName, setNewName] = useState("");
  const theme = themeId ? index.themeById.get(themeId) : null;

  const add = async (name: string, parent: string | null = null) => {
    if (!name.trim()) return;
    try {
      const t = await createTheme({ name, parent_id: parent });
      await refresh();
      onSelectTheme(t.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const list = (
    <div className="space-y-3">
      <div className="flex gap-1">
        <input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              void add(newName);
              setNewName("");
            }
          }}
          placeholder="New theme"
          className="flex-1 border border-border bg-card px-2 py-1 text-sm outline-none focus:border-foreground"
        />
        <button
          type="button"
          onClick={() => {
            void add(newName);
            setNewName("");
          }}
          className="border border-border px-2 hover:bg-muted"
          aria-label="Add theme"
        >
          <Plus size={14} />
        </button>
      </div>
      {index.themes.length ? (
        <ThemeTree index={index} selectedId={themeId} onSelect={onSelectTheme} />
      ) : (
        <p className="text-xs text-muted-foreground">
          Themes group notes by subject. A note can belong to many themes, and themes can have
          subthemes.
        </p>
      )}
    </div>
  );

  if (!theme) {
    return (
      <div className="mx-auto max-w-xl px-4 sm:px-8 py-6">
        <h2 className="text-xl font-light mb-4">Themes</h2>
        {list}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0">
      {!isMobile && (
        <aside className="w-64 shrink-0 border-r border-border overflow-y-auto p-3">{list}</aside>
      )}
      <div className="flex-1 min-w-0 overflow-y-auto">
        <ThemeDetail
          key={theme.id}
          theme={theme}
          index={index}
          onOpenNote={onOpenNote}
          onOpenBoard={onOpenBoard}
          onOpenSource={onOpenSource}
          onSelectTheme={onSelectTheme}
          onAddSub={(n) => void add(n, theme.id)}
        />
      </div>
    </div>
  );
}

function ThemeDetail({
  theme,
  index,
  onOpenNote,
  onOpenBoard,
  onOpenSource,
  onSelectTheme,
  onAddSub,
}: {
  theme: ThoughtTheme;
  index: ThoughtIndex;
  onOpenNote: (id: string) => void;
  onOpenBoard?: OpenBoard | undefined;
  onOpenSource: (id: string) => void;
  onSelectTheme: (id: string | null) => void;
  onAddSub: (name: string) => void;
}) {
  const refresh = useRefreshThoughts();
  const [name, setName] = useState(theme.name);
  const [desc, setDesc] = useState(theme.description);
  const [sub, setSub] = useState("");
  const [includeSub, setIncludeSub] = useState(true);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    setName(theme.name);
    setDesc(theme.description);
  }, [theme.name, theme.description]);

  const save = async (p: Parameters<typeof updateTheme>[1]) => {
    try {
      await updateTheme(theme.id, p);
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const descendants = themeDescendants(theme.id, index.themes);
  const subthemes = index.themes.filter((t) => t.parent_id === theme.id);
  const parentOptions = index.themes.filter((t) => !descendants.has(t.id));
  const noteIds = new Set<string>();
  for (const tid of includeSub ? descendants : new Set([theme.id]))
    for (const n of index.notesOfTheme.get(tid) ?? []) noteIds.add(n);
  const notes = [...noteIds]
    .map((id) => index.noteById.get(id)!)
    .filter((n) => n && !n.archived)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const direct = new Set(index.notesOfTheme.get(theme.id) ?? []);
  const rep = theme.representative_note_id
    ? index.noteById.get(theme.representative_note_id)
    : null;
  const parentChain: ThoughtTheme[] = [];
  let p = theme.parent_id ? index.themeById.get(theme.parent_id) : undefined;
  while (p && parentChain.length < 10) {
    parentChain.unshift(p);
    p = p.parent_id ? index.themeById.get(p.parent_id) : undefined;
  }

  return (
    <div className="mx-auto max-w-4xl px-4 sm:px-8 py-6 space-y-7">
      <div>
        {parentChain.length > 0 && (
          <p className="text-xs text-muted-foreground mb-1">
            {parentChain.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onSelectTheme(t.id)}
                className="hover:underline mr-1"
              >
                {t.name} /
              </button>
            ))}
          </p>
        )}
        <div className="flex items-start gap-2">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => name.trim() && name !== theme.name && void save({ name: name.trim() })}
            className="flex-1 bg-transparent text-2xl font-light outline-none"
          />
          <button
            type="button"
            onClick={() => setConfirm(true)}
            className="border border-border p-1.5 hover:bg-muted hover:text-destructive"
            title="Delete theme"
          >
            <Trash2 size={13} />
          </button>
        </div>
        <textarea
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          onBlur={() => desc !== theme.description && void save({ description: desc })}
          rows={3}
          placeholder="What is this theme about?"
          className="mt-2 w-full resize-y bg-transparent text-sm leading-6 outline-none border-b border-transparent focus:border-border"
        />
        <div className="mt-3 grid grid-cols-[120px_1fr] gap-2 text-sm items-center">
          <span className="label-caps text-muted-foreground">Parent</span>
          <select
            value={theme.parent_id ?? ""}
            onChange={(e) => void save({ parent_id: e.target.value || null })}
            className="border border-border bg-card px-2 py-1 text-sm max-w-xs"
          >
            <option value="">None (top level)</option>
            {parentOptions.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <span className="label-caps text-muted-foreground">Key note</span>
          <div className="flex items-center gap-2 min-w-0">
            {rep ? (
              <>
                <Star size={12} className="shrink-0" />
                <button
                  type="button"
                  onClick={() => onOpenNote(rep.id)}
                  className="truncate hover:underline"
                >
                  {displayTitle(rep)}
                </button>
                <button
                  type="button"
                  onClick={() => void save({ representative_note_id: null })}
                  className="text-[10px] label-caps text-muted-foreground hover:text-foreground"
                >
                  Clear
                </button>
              </>
            ) : (
              <NotePicker
                notes={notes}
                allowCreate={false}
                onPick={(n) => void save({ representative_note_id: n.id })}
                placeholder="Pick a note from this theme…"
                trigger={
                  <button
                    type="button"
                    className="text-xs text-muted-foreground border border-dashed border-border px-2 py-0.5 hover:text-foreground"
                  >
                    Choose representative note
                  </button>
                }
              />
            )}
          </div>
        </div>
      </div>

      <section>
        <SectionTitle>Subthemes · {subthemes.length}</SectionTitle>
        <div className="flex flex-wrap gap-1.5">
          {subthemes.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onSelectTheme(t.id)}
              className="border border-border px-2 py-0.5 text-sm hover:bg-muted"
            >
              {t.name}{" "}
              <span className="text-[10px] text-muted-foreground">
                {(index.notesOfTheme.get(t.id) ?? []).length}
              </span>
            </button>
          ))}
          <input
            value={sub}
            onChange={(e) => setSub(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing && sub.trim()) {
                onAddSub(sub.trim());
                setSub("");
              }
            }}
            placeholder="+ subtheme"
            className="w-32 bg-transparent px-1 text-sm outline-none border-b border-dashed border-border"
          />
        </div>
      </section>

      <section>
        <SectionTitle
          action={
            <div className="flex items-center gap-3">
              {subthemes.length > 0 && (
                <label className="flex items-center gap-1 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    className="accent-foreground"
                    checked={includeSub}
                    onChange={(e) => setIncludeSub(e.target.checked)}
                  />
                  Include subthemes
                </label>
              )}
              <NotePicker
                notes={index.notes.filter((n) => !n.archived)}
                excludeIds={[...direct]}
                onPick={async (n) => {
                  await addNoteTheme(n.id, theme.id);
                  await refresh();
                }}
                onCreate={async (title) => {
                  const n = await createNote({ title });
                  await addNoteTheme(n.id, theme.id);
                  await refresh();
                  onOpenNote(n.id);
                }}
                trigger={
                  <button
                    type="button"
                    className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                  >
                    <Plus size={12} /> Add note
                  </button>
                }
              />
            </div>
          }
        >
          Notes · {notes.length}
        </SectionTitle>
        {!notes.length && (
          <p className="text-xs text-muted-foreground">No notes in this theme yet.</p>
        )}
        <ul className="divide-y divide-border border-y border-border">
          {notes.map((n) => (
            <li key={n.id} className="group flex items-center gap-2 py-1.5">
              <TypeDot type={n.note_type} />
              <NoteLinkWithPreview
                note={n}
                onOpen={() => onOpenNote(n.id)}
                className="truncate text-left text-sm hover:underline flex-1"
              >
                {displayTitle(n)}
              </NoteLinkWithPreview>
              {n.id === theme.representative_note_id && <Star size={11} />}
              {!direct.has(n.id) && (
                <span className="text-[10px] text-muted-foreground">subtheme</span>
              )}
              {direct.has(n.id) && (
                <button
                  type="button"
                  onClick={async () => {
                    await removeNoteTheme(n.id, theme.id);
                    await refresh();
                  }}
                  className="opacity-0 group-hover:opacity-100 text-[10px] label-caps text-muted-foreground hover:text-foreground"
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      {onOpenBoard && (
        <ThemeWorkspace
          themeId={theme.id}
          scope={includeSub ? descendants : new Set([theme.id])}
          noteIds={notes.map((n) => n.id)}
          index={index}
          onOpenBoard={onOpenBoard}
          onOpenSource={onOpenSource}
        />
      )}

      <section>
        <SectionTitle>Theme graph</SectionTitle>
        <div className="border border-border h-[480px]">
          <GraphView
            key={theme.id}
            index={index}
            themeId={theme.id}
            onOpenNote={onOpenNote}
            onOpenBoard={onOpenBoard}
            compact
          />
        </div>
      </section>

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent className="rounded-none">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete theme “{theme.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              Notes and boards are kept; they are only removed from this theme. Subthemes move to
              the top level.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-none">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="rounded-none bg-destructive"
              onClick={async () => {
                try {
                  await deleteTheme(theme.id);
                  await refresh();
                  onSelectTheme(null);
                } catch (err) {
                  toast.error(String(err));
                }
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Boards, sources and Planner tasks of a theme. Items stay where they are; a theme only groups them. */
function ThemeWorkspace({
  themeId,
  scope,
  noteIds,
  index,
  onOpenBoard,
  onOpenSource,
}: {
  themeId: string;
  scope: Set<string>;
  noteIds: string[];
  index: ThoughtIndex;
  onOpenBoard: OpenBoard;
  onOpenSource: (id: string) => void;
}) {
  const ws = useWorkspace();
  const refresh = useRefreshWorkspace();
  if (!ws.ready) return null;
  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
    await refresh();
  };
  const boards = boardsOfThemes(ws, scope);
  const direct = new Set(
    ws.boardThemes.filter((r) => r.theme_id === themeId).map((r) => r.board_id),
  );
  const notes = new Set(noteIds);
  const viaNotes = new Set(
    index.noteSources.filter((r) => notes.has(r.note_id)).map((r) => r.source_id),
  );
  const directSources = new Set(
    ws.sourceThemes.filter((r) => scope.has(r.theme_id)).map((r) => r.source_id),
  );
  const ownSources = new Set(
    ws.sourceThemes.filter((r) => r.theme_id === themeId).map((r) => r.source_id),
  );
  const sources = index.sources.filter((s) => viaNotes.has(s.id) || directSources.has(s.id));
  const taskIds = [
    ...new Set([
      ...ws.links
        .filter((l) => l.task_id && l.note_id && notes.has(l.note_id))
        .map((l) => l.task_id!),
      ...boards.flatMap((b) => {
        const t = boardTaskIds(b, ws.links);
        return [...t.whole, ...t.inside];
      }),
    ]),
  ];
  const remove = (onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      className="text-[10px] label-caps text-muted-foreground opacity-0 hover:text-foreground focus:opacity-100 group-hover:opacity-100"
    >
      Remove
    </button>
  );
  const newBoard = (kind: BoardKind, title: string) =>
    run(async () => {
      const b = await createBoard(kind, title);
      await setBoardTheme(b.id, themeId, true);
      onOpenBoard(kind, b.id);
    });

  return (
    <>
      <section>
        <SectionTitle
          action={
            <AddPicker
              label="Add board"
              options={sortBoards(ws.boards.filter((b) => !b.archived && !direct.has(b.id))).map(
                (b) => ({ id: b.id, title: b.title }),
              )}
              onPick={(id) => void run(() => setBoardTheme(id, themeId, true))}
              create={BOARD_KINDS.map((k) => ({
                label: `+ New ${k.label}`,
                run: (q) => void newBoard(k.key, q || `New ${k.label}`),
              }))}
            />
          }
        >
          Boards · {boards.length}
        </SectionTitle>
        {boards.length ? (
          <BoardList
            boards={boards}
            onOpen={onOpenBoard}
            action={(b) =>
              direct.has(b.id) ? (
                remove(() => void run(() => setBoardTheme(b.id, themeId, false)))
              ) : (
                <span className="text-[10px] text-muted-foreground">subtheme</span>
              )
            }
          />
        ) : (
          <p className="text-xs text-muted-foreground">No boards in this theme yet.</p>
        )}
      </section>

      <section>
        <SectionTitle
          action={
            <AddPicker
              label="Add source"
              options={index.sources
                .filter((s) => !ownSources.has(s.id))
                .map((s) => ({ id: s.id, title: s.title }))}
              onPick={(id) => void run(() => setSourceTheme(id, themeId, true))}
            />
          }
        >
          Sources · {sources.length}
        </SectionTitle>
        {!sources.length && (
          <p className="text-xs text-muted-foreground">
            Sources added here, or cited by notes in this theme.
          </p>
        )}
        <ul>
          {sources.map((s) => (
            <li key={s.id} className="group flex items-center gap-2 py-1">
              <button
                type="button"
                onClick={() => onOpenSource(s.id)}
                className="min-w-0 flex-1 truncate text-left text-sm hover:underline"
              >
                {s.title}
                {s.creator && <span className="text-muted-foreground"> — {s.creator}</span>}
              </button>
              {ownSources.has(s.id) ? (
                remove(() => void run(() => setSourceTheme(s.id, themeId, false)))
              ) : (
                <span className="text-[10px] text-muted-foreground">
                  {viaNotes.has(s.id) ? "from a note" : "subtheme"}
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <SectionTitle>Linked tasks · {taskIds.length}</SectionTitle>
        {taskIds.length ? (
          <TaskLinks ids={taskIds} readOnly />
        ) : (
          <p className="text-xs text-muted-foreground">
            Planner tasks linked to the notes and boards above.
          </p>
        )}
      </section>
    </>
  );
}

function AddPicker({
  label,
  options,
  onPick,
  create = [],
}: {
  label: string;
  options: { id: string; title: string }[];
  onPick: (id: string) => void;
  create?: { label: string; run: (query: string) => void }[];
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const close = () => {
    setOpen(false);
    setQ("");
  };
  const row = "block w-full truncate px-3 py-1.5 text-left text-sm hover:bg-muted";
  const shown = options.filter((o) => o.title.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Popover open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <Plus size={12} /> {label}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0 rounded-none" align="end">
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={create.length ? "Find, or type a title for a new one…" : "Find…"}
          className="w-full border-b border-border bg-transparent px-3 py-2 text-sm outline-none"
        />
        <div className="max-h-64 overflow-y-auto py-1">
          {shown.slice(0, 50).map((o) => (
            <button
              key={o.id}
              type="button"
              className={row}
              onClick={() => {
                onPick(o.id);
                close();
              }}
            >
              {o.title}
            </button>
          ))}
          {!shown.length && !create.length && (
            <p className="px-3 py-2 text-xs text-muted-foreground">Nothing found.</p>
          )}
          {create.map((c) => (
            <button
              key={c.label}
              type="button"
              className={`${row} text-muted-foreground`}
              onClick={() => {
                c.run(q.trim());
                close();
              }}
            >
              {c.label}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
