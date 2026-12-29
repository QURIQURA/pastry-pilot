import { setSourceTheme, useRefreshWorkspace, useWorkspace } from "@/lib/boards/workspace";
import { ThemeTagFields } from "./ThemeTagFields";
import { useEffect, useRef, useState } from "react";
import { ExternalLink, ImagePlus, Plus, Trash2 } from "lucide-react";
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
import { SectionTitle, TypeDot } from "./bits";
import { QuoteBlock } from "./NoteSidePanel";
import { NoteLinkWithPreview } from "./MarkdownView";
import { displayTitle } from "@/lib/thoughts/links";
import {
  SOURCE_TYPES,
  addNoteSource,
  createNote,
  createSource,
  deleteSource,
  updateSource,
  uploadThoughtImage,
  useRefreshThoughts,
  useSignedImage,
  type ThoughtIndex,
  type ThoughtSource,
} from "@/lib/thoughts/data";

export function SourcesView({
  index,
  sourceId,
  onSelectSource,
  onOpenNote,
  isMobile,
}: {
  index: ThoughtIndex;
  sourceId: string | null;
  onSelectSource: (id: string | null) => void;
  onOpenNote: (id: string) => void;
  isMobile: boolean;
}) {
  const refresh = useRefreshThoughts();
  const [q, setQ] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const source = sourceId ? index.sourceById.get(sourceId) : null;

  const add = async () => {
    if (!newTitle.trim()) return;
    try {
      const s = await createSource({ title: newTitle.trim() });
      setNewTitle("");
      await refresh();
      onSelectSource(s.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const filtered = index.sources.filter((s) => {
    const t = q.trim().toLowerCase();
    return !t || s.title.toLowerCase().includes(t) || s.creator.toLowerCase().includes(t);
  });

  const list = (
    <div className="space-y-3">
      <div className="flex gap-1">
        <input
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) void add();
          }}
          placeholder="New source title"
          className="flex-1 border border-border bg-card px-2 py-1 text-sm outline-none focus:border-foreground"
        />
        <button
          type="button"
          onClick={() => void add()}
          className="border border-border px-2 hover:bg-muted"
          aria-label="Add source"
        >
          <Plus size={14} />
        </button>
      </div>
      {index.sources.length > 6 && (
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Filter sources"
          className="w-full border-b border-border bg-transparent px-1 py-1 text-sm outline-none"
        />
      )}
      <ul>
        {filtered.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              onClick={() => onSelectSource(s.id)}
              className={`w-full px-2 py-1.5 text-left hover:bg-muted ${s.id === sourceId ? "bg-muted" : ""}`}
            >
              <span className="block truncate text-sm">{s.title}</span>
              <span className="block truncate text-[11px] text-muted-foreground">
                {[SOURCE_TYPES.find((t) => t.key === s.source_type)?.label, s.creator, s.published]
                  .filter(Boolean)
                  .join(" · ")}
                {" · "}
                {index.noteSources.filter((r) => r.source_id === s.id).length} refs
              </span>
            </button>
          </li>
        ))}
      </ul>
      {!index.sources.length && (
        <p className="text-xs text-muted-foreground">
          Books, papers, articles and videos you think with. Link quotes and interpretations to
          notes.
        </p>
      )}
    </div>
  );

  if (!source) {
    return (
      <div className="mx-auto max-w-xl px-4 sm:px-8 py-6">
        <h2 className="text-xl font-light mb-4">Sources</h2>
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
        <SourceDetail
          key={source.id}
          source={source}
          index={index}
          onOpenNote={onOpenNote}
          onDeleted={() => onSelectSource(null)}
        />
      </div>
    </div>
  );
}

function Cover({ path }: { path: string | null }) {
  const q = useSignedImage(path);
  if (!path) return null;
  return q.data ? (
    <img src={q.data} alt="" className="w-28 border border-border object-cover" />
  ) : (
    <div className="w-28 h-40 bg-muted animate-pulse" />
  );
}

function SourceDetail({
  source,
  index,
  onOpenNote,
  onDeleted,
}: {
  source: ThoughtSource;
  index: ThoughtIndex;
  onOpenNote: (id: string) => void;
  onDeleted: () => void;
}) {
  const refresh = useRefreshThoughts();
  const ws = useWorkspace();
  const refreshWorkspace = useRefreshWorkspace();
  const [f, setF] = useState(source);
  const [confirm, setConfirm] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => setF(source), [source]);
  const refs = index.noteSources.filter((r) => r.source_id === source.id);

  const save = async (p: Partial<ThoughtSource>) => {
    try {
      await updateSource(source.id, p);
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };
  const blurSave = (k: "title" | "creator" | "url" | "published" | "description") => () => {
    if (f[k] === source[k]) return;
    if (k === "title" && !f.title.trim()) {
      setF({ ...f, title: source.title });
      return;
    }
    void save({ [k]: f[k] });
  };
  const field =
    "w-full border-b border-border bg-transparent px-1 py-1 text-sm outline-none focus:border-foreground";

  const newNoteFromSource = async () => {
    try {
      const n = await createNote({ title: "", note_type: null });
      await addNoteSource({ note_id: n.id, source_id: source.id });
      await refresh();
      onOpenNote(n.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-4 sm:px-8 py-6 space-y-7">
      <div className="flex gap-4">
        <div className="shrink-0 space-y-1">
          <Cover path={source.cover_path} />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="flex items-center gap-1 text-[10px] label-caps text-muted-foreground hover:text-foreground"
          >
            <ImagePlus size={11} /> {source.cover_path ? "Change cover" : "Cover"}
          </button>
          {source.cover_path && (
            <button
              type="button"
              onClick={() => void save({ cover_path: null })}
              className="block text-[10px] label-caps text-muted-foreground hover:text-foreground"
            >
              Remove
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              try {
                const path = await uploadThoughtImage(file, `sources/${source.id}`);
                await save({ cover_path: path });
              } catch (err) {
                toast.error(String(err));
              }
            }}
          />
        </div>
        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex items-start gap-2">
            <input
              value={f.title}
              onChange={(e) => setF({ ...f, title: e.target.value })}
              onBlur={blurSave("title")}
              className="flex-1 bg-transparent text-2xl font-light outline-none"
            />
            <button
              type="button"
              onClick={() => setConfirm(true)}
              className="border border-border p-1.5 hover:bg-muted hover:text-destructive"
              title="Delete source"
            >
              <Trash2 size={13} />
            </button>
          </div>
          <div className="grid grid-cols-[90px_1fr] gap-x-3 gap-y-1 items-center">
            <span className="label-caps text-muted-foreground">Author</span>
            <input
              value={f.creator}
              onChange={(e) => setF({ ...f, creator: e.target.value })}
              onBlur={blurSave("creator")}
              placeholder="Author / creator"
              className={field}
            />
            <span className="label-caps text-muted-foreground">Type</span>
            <select
              value={f.source_type}
              onChange={(e) => void save({ source_type: e.target.value })}
              className="border border-border bg-card px-2 py-1 text-sm w-40"
            >
              {SOURCE_TYPES.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))}
            </select>
            <span className="label-caps text-muted-foreground">Published</span>
            <input
              value={f.published}
              onChange={(e) => setF({ ...f, published: e.target.value })}
              onBlur={blurSave("published")}
              placeholder="e.g. 2017 or 2017-05-01"
              className={field}
            />
            {ws.ready && (
              <ThemeTagFields
                index={index}
                themeIds={ws.sourceThemes
                  .filter((r) => r.source_id === source.id)
                  .map((r) => r.theme_id)}
                onTheme={(id, on) => setSourceTheme(source.id, id, on).then(refreshWorkspace)}
              />
            )}
            <span className="label-caps text-muted-foreground">URL</span>
            <div className="flex items-center gap-1">
              <input
                value={f.url}
                onChange={(e) => setF({ ...f, url: e.target.value })}
                onBlur={blurSave("url")}
                placeholder="https://"
                className={field}
              />
              {/^https?:\/\//.test(source.url) && (
                <a
                  href={source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-muted-foreground hover:text-foreground"
                >
                  <ExternalLink size={13} />
                </a>
              )}
            </div>
          </div>
        </div>
      </div>
      <textarea
        value={f.description}
        onChange={(e) => setF({ ...f, description: e.target.value })}
        onBlur={blurSave("description")}
        rows={4}
        placeholder="Description, context, why it matters"
        className="w-full resize-y border border-border bg-card px-3 py-2 text-sm leading-6 outline-none focus:border-foreground"
      />

      <section>
        <SectionTitle
          action={
            <button
              type="button"
              onClick={() => void newNoteFromSource()}
              className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <Plus size={12} /> New note from this source
            </button>
          }
        >
          Notes & quotes · {refs.length}
        </SectionTitle>
        {!refs.length && (
          <p className="text-xs text-muted-foreground">
            Add a source reference from a note’s side panel, or start a new note here.
          </p>
        )}
        <ul className="space-y-5">
          {refs.map((r) => {
            const n = index.noteById.get(r.note_id);
            return (
              <li key={r.id} className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <TypeDot type={n?.note_type} />
                  <NoteLinkWithPreview
                    note={n}
                    onOpen={() => n && onOpenNote(n.id)}
                    className="truncate text-left text-sm hover:underline"
                  >
                    {displayTitle(n)}
                  </NoteLinkWithPreview>
                </div>
                <QuoteBlock quote={r.quote} locator={r.locator} interpretation={r.interpretation} />
              </li>
            );
          })}
        </ul>
      </section>

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent className="rounded-none">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete source “{source.title}”?</AlertDialogTitle>
            <AlertDialogDescription>
              Notes are kept. The {refs.length} quote/interpretation reference(s) attached to this
              source are removed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-none">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="rounded-none bg-destructive"
              onClick={async () => {
                try {
                  await deleteSource(source.id);
                  await refresh();
                  onDeleted();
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
