import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, CircleDot, Eye, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { format } from "date-fns";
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
import { MarkdownEditor } from "./MarkdownEditor";
import { MarkdownView } from "./MarkdownView";
import { GoalBoard } from "./GoalBoard";
import { ThemeTagFields } from "./ThemeTagFields";
import {
  extractLinkIds,
  toEditorText,
  toStoredText,
  toggleCheckboxAtLine,
} from "@/lib/thoughts/links";
import {
  NOTE_TYPES,
  addNoteTag,
  addNoteTheme,
  createNote,
  deleteNote,
  fetchNote,
  noteColor,
  removeNoteTag,
  removeNoteTheme,
  syncInlineLinks,
  updateNote,
  uploadThoughtImage,
  usePatchThoughts,
  useRefreshThoughts,
  type ThoughtIndex,
  noteKey,
  toMeta,
  type ThoughtNote,
  type ThoughtNoteFull,
} from "@/lib/thoughts/data";

type SaveState = "saved" | "dirty" | "saving" | "error";

interface Props {
  /** Live metadata from the index (type, pin, archive, title). */
  note: ThoughtNote;
  /** Full row loaded for this note; its content seeds the editor. */
  full: ThoughtNoteFull;
  index: ThoughtIndex;
  onOpenNote: (id: string) => void;
  onDeleted: () => void;
  focusMode: boolean;
}

export function NoteEditor({ note, full, index, onOpenNote, onDeleted, focusMode }: Props) {
  const patch = usePatchThoughts();
  const refresh = useRefreshThoughts();
  const qc = useQueryClient();
  const titleMap = useRef(new Map<string, string>());
  // Last content known to be stored in the database for this note.
  const [content, setContent] = useState(full.content);
  const contentRef = useRef(full.content);
  const [title, setTitle] = useState(full.title);
  const [text, setText] = useState(() =>
    toEditorText(full.content, index.noteById, titleMap.current),
  );
  const [mode, setMode] = useState<"edit" | "read">(full.content.trim() ? "read" : "edit");

  /** Record a saved row in both caches (index metadata + this note's full row). */
  const stored = (row: ThoughtNoteFull) => {
    contentRef.current = row.content;
    setContent(row.content);
    qc.setQueryData(noteKey(row.id), row);
    patch((d) => ({ ...d, notes: d.notes.map((x) => (x.id === row.id ? toMeta(row) : x)) }));
  };
  const storedRef = useRef(stored);
  storedRef.current = stored;
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Latest values for the debounced/unmount save.
  const latest = useRef({ title, text, note, index });
  latest.current = { title, text, note, index };
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saving = useRef<Promise<void> | null>(null);

  const save = useCallback(async () => {
    if (!dirty.current) return;
    if (saving.current) await saving.current;
    dirty.current = false;
    const { title: t, text: body, note: n, index: idx } = latest.current;
    const storedText = toStoredText(body, idx.notes, titleMap.current);
    const changed = t !== n.title || storedText !== contentRef.current;
    if (!changed) {
      setSaveState("saved");
      return;
    }
    setSaveState("saving");
    const run = (async () => {
      try {
        const row = await updateNote(n.id, { title: t, content: storedText });
        storedRef.current(row);
        const linksChanged = await syncInlineLinks(n.id, storedText, idx.links);
        if (linksChanged) await refresh();
        setSaveState(dirty.current ? "dirty" : "saved");
      } catch (err) {
        dirty.current = true;
        setSaveState("error");
        toast.error(`Auto-save failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    })();
    saving.current = run;
    await run;
    saving.current = null;
  }, [refresh]);

  const scheduleSave = useCallback(() => {
    dirty.current = true;
    setSaveState("dirty");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), 900);
  }, [save]);

  // Flush on unmount (switching notes / leaving the page) and warn on tab close.
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirty.current) {
        void save();
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      if (timer.current) clearTimeout(timer.current);
      void save();
    };
  }, [save]);

  const onText = (v: string) => {
    setText(v);
    scheduleSave();
  };

  const createLinkedNote = async (t: string, body = "") => {
    const stored = toStoredText(body, index.notes, titleMap.current);
    const created = await createNote({ title: t, content: stored });
    patch((d) => ({ ...d, notes: [toMeta(created), ...d.notes] }));
    // The note is saved by now; a failed link row is repaired on its next edit.
    if (stored) await syncInlineLinks(created.id, stored, index.links).catch(() => false);
    return created;
  };

  const resolveLink = (target: string) => {
    const [id] = extractLinkIds(toStoredText(`[[${target}]]`, index.notes, titleMap.current));
    return (id && index.noteById.get(id)) || null;
  };

  /** Append editor text to another note, reading its latest content first. */
  const addToNote = async (id: string, body: string) => {
    const other = await fetchNote(id);
    if (!other) throw new Error("That note no longer exists");
    const added = toStoredText(body, index.notes, titleMap.current);
    const old = other.content.trimEnd();
    const row = await updateNote(id, { content: old ? `${old}\n\n${added}` : added });
    qc.setQueryData(noteKey(id), row);
    patch((d) => ({ ...d, notes: d.notes.map((x) => (x.id === id ? toMeta(row) : x)) }));
    await syncInlineLinks(id, row.content, index.links).catch(() => false);
  };

  /** Read mode: clicking an unresolved [[Title]] creates the note and fixes this note's link. */
  const createFromLink = async (t: string) => {
    try {
      const created = await createLinkedNote(t);
      const notes = [toMeta(created), ...index.notes];
      const map = new Map(titleMap.current);
      map.set(t.toLowerCase(), created.id);
      const next = toStoredText(toEditorText(content, index.noteById, new Map()), notes, map);
      const row = await updateNote(note.id, { content: next });
      stored(row);
      await syncInlineLinks(note.id, next, index.links);
      await refresh();
      onOpenNote(created.id);
    } catch (err) {
      toast.error(`Could not create note: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const toggleCheckbox = async (line: number) => {
    const next = toggleCheckboxAtLine(content, line);
    if (next === content) return;
    setContent(next);
    setText(toEditorText(next, index.noteById, titleMap.current));
    try {
      stored(await updateNote(note.id, { content: next }));
    } catch {
      toast.error("Could not save checklist");
      refresh();
    }
  };

  const setField = async (
    p: Partial<Pick<ThoughtNoteFull, "note_type" | "pinned" | "archived" | "in_progress">>,
  ) => {
    patch((d) => ({ ...d, notes: d.notes.map((x) => (x.id === note.id ? { ...x, ...p } : x)) }));
    try {
      await updateNote(note.id, p);
    } catch (err) {
      toast.error(`Could not update: ${err instanceof Error ? err.message : String(err)}`);
      refresh();
    }
  };

  const doDelete = async () => {
    try {
      dirty.current = false;
      await deleteNote(note.id);
      await refresh();
      toast.success("Note deleted");
      onDeleted();
    } catch (err) {
      toast.error(`Could not delete: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const typeColor = noteColor(note.note_type);
  const storedPreview = mode === "read" ? content : "";

  return (
    <div className={`mx-auto w-full ${focusMode ? "max-w-3xl" : "max-w-4xl"} px-4 sm:px-8 py-6`}>
      <div className="flex items-center justify-between gap-2 mb-3 text-[11px] text-muted-foreground">
        <span>
          {saveState === "saving"
            ? "Saving…"
            : saveState === "dirty"
              ? "Editing…"
              : saveState === "error"
                ? "Not saved — retrying on next edit"
                : "Saved"}
          <span className="hidden sm:inline">
            {" "}
            · Updated {format(new Date(note.updated_at), "d MMM yyyy HH:mm")}
          </span>
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              void save();
              setMode(mode === "edit" ? "read" : "edit");
            }}
            className="flex items-center gap-1 border border-border px-2 py-1 hover:bg-muted"
            title={mode === "edit" ? "Read mode" : "Edit mode"}
          >
            {mode === "edit" ? <Eye size={13} /> : <Pencil size={13} />}
            <span className="label-caps">{mode === "edit" ? "Read" : "Edit"}</span>
          </button>
          {note.in_progress !== undefined && (
            <button
              type="button"
              onClick={() => void setField({ in_progress: !note.in_progress })}
              className={`flex items-center gap-1 border px-2 py-1 hover:bg-muted ${note.in_progress ? "border-foreground text-foreground" : "border-border"}`}
              aria-pressed={note.in_progress}
              title={
                note.in_progress
                  ? "In progress. Click to clear"
                  : "Mark as in progress (only you decide this)"
              }
            >
              <CircleDot size={13} />
              <span className="label-caps hidden sm:inline">In progress</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void setField({ pinned: !note.pinned })}
            className="border border-border p-1.5 hover:bg-muted"
            title={note.pinned ? "Unpin" : "Pin"}
          >
            {note.pinned ? <PinOff size={13} /> : <Pin size={13} />}
          </button>
          <button
            type="button"
            onClick={() => void setField({ archived: !note.archived })}
            className="border border-border p-1.5 hover:bg-muted"
            title={note.archived ? "Restore from archive" : "Archive"}
          >
            {note.archived ? <ArchiveRestore size={13} /> : <Archive size={13} />}
          </button>
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="border border-border p-1.5 hover:bg-muted hover:text-destructive"
            title="Delete"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      {note.archived && (
        <p className="mb-3 border border-dashed border-border px-3 py-1.5 text-xs text-muted-foreground">
          Archived. Hidden from lists and the graph until restored.
        </p>
      )}

      <input
        value={title}
        onChange={(e) => {
          setTitle(e.target.value);
          scheduleSave();
        }}
        onBlur={() => void save()}
        placeholder="Untitled"
        className="w-full bg-transparent text-2xl sm:text-3xl font-light tracking-tight outline-none placeholder:text-muted-foreground/50"
        style={{ borderLeft: `3px solid ${typeColor}`, paddingLeft: 12 }}
      />

      <NoteProperties note={note} index={index} onType={(t) => void setField({ note_type: t })} />

      <GoalBoard noteId={note.id} stored={content} index={index} onOpenNote={onOpenNote} />

      <div className="mt-6">
        {mode === "edit" ? (
          <MarkdownEditor
            value={text}
            onChange={onText}
            notes={index.notes.filter((n) => !n.archived || n.id === note.id)}
            currentNoteId={note.id}
            onLinkPicked={(label, id) => titleMap.current.set(label.toLowerCase(), id)}
            onCreateNote={createLinkedNote}
            onAddToNote={addToNote}
            resolveLink={resolveLink}
            onUploadImage={(f) => uploadThoughtImage(f, note.id)}
            autoFocus={!content && !!note.title}
          />
        ) : (
          <div
            onDoubleClick={() => setMode("edit")}
            onDragStart={() => {
              if (window.getSelection()?.isCollapsed) return;
              toast.info("Press EDIT first to move text or make links", {
                id: "read-mode-drag",
                action: { label: "Edit", onClick: () => setMode("edit") },
              });
            }}
          >
            <MarkdownView
              stored={storedPreview}
              noteById={index.noteById}
              onOpenNote={onOpenNote}
              onCreateFromLink={(t) => void createFromLink(t)}
              onToggleCheckbox={(l) => void toggleCheckbox(l)}
            />
          </div>
        )}
      </div>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent className="rounded-none">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this note?</AlertDialogTitle>
            <AlertDialogDescription>
              The note, its links, theme/tag assignments and source references are removed
              permanently. Archive instead if you may want it later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-none">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="rounded-none bg-destructive"
              onClick={() => void doDelete()}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function NoteProperties({
  note,
  index,
  onType,
}: {
  note: ThoughtNote;
  index: ThoughtIndex;
  onType: (t: string | null) => void;
}) {
  const patch = usePatchThoughts();
  const themeIds = index.themesOfNote.get(note.id) ?? [];
  const tagIds = index.tagsOfNote.get(note.id) ?? [];

  const setTheme = (id: string, add: boolean) => {
    const on = !add;
    patch((d) => ({
      ...d,
      noteThemes: on
        ? d.noteThemes.filter((r) => !(r.note_id === note.id && r.theme_id === id))
        : [
            ...d.noteThemes,
            {
              note_id: note.id,
              theme_id: id,
              user_id: note.user_id,
              created_at: new Date().toISOString(),
            },
          ],
    }));
    return on ? removeNoteTheme(note.id, id) : addNoteTheme(note.id, id);
  };

  return (
    <div className="mt-4 grid grid-cols-[80px_1fr] gap-x-3 gap-y-2 text-sm items-start">
      <span className="label-caps text-muted-foreground pt-1">Type</span>
      <div className="flex flex-wrap gap-1">
        {NOTE_TYPES.map((t) => (
          <button
            key={t.key}
            type="button"
            title={t.hint}
            onClick={() => onType(note.note_type === t.key ? null : t.key)}
            className={`flex items-center gap-1.5 border px-2 py-0.5 text-xs ${note.note_type === t.key ? "border-foreground bg-muted" : "border-border text-muted-foreground hover:text-foreground"}`}
          >
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: t.color }} />
            {t.label}
          </button>
        ))}
      </div>

      <ThemeTagFields
        index={index}
        themeIds={themeIds}
        tagIds={tagIds}
        onTheme={setTheme}
        onTag={(id, on) => (on ? addNoteTag(note.id, id) : removeNoteTag(note.id, id))}
      />
    </div>
  );
}
