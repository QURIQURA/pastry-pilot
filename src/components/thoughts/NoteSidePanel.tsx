import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { NotePicker, SectionTitle, TypeDot } from "./bits";
import type { OpenBoard } from "@/components/boards/BoardList";
import { NoteWorkspace } from "./NoteWorkspace";
import { NoteLinkWithPreview } from "./MarkdownView";
import { displayTitle, linkContext } from "@/lib/thoughts/links";
import {
  RELATIONSHIP_TYPES,
  SOURCE_TYPES,
  addNoteSource,
  fetchNoteContents,
  createNote,
  createSource,
  deleteLink,
  deleteNoteSource,
  relationshipLabel,
  updateLink,
  updateNoteSource,
  upsertLink,
  toMeta,
  usePatchThoughts,
  useRefreshThoughts,
  type ThoughtIndex,
  type ThoughtLink,
  type ThoughtNote,
  type ThoughtNoteSource,
} from "@/lib/thoughts/data";

interface Props {
  onOpenBoard?: OpenBoard | undefined;
  note: ThoughtNote;
  index: ThoughtIndex;
  onOpenNote: (id: string) => void;
  onOpenSource: (id: string) => void;
}

export function NoteSidePanel({ note, index, onOpenNote, onOpenSource, onOpenBoard }: Props) {
  const refresh = useRefreshThoughts();
  const patch = usePatchThoughts();
  const outgoing = index.outgoing.get(note.id) ?? [];
  const incoming = index.incoming.get(note.id) ?? [];
  const refs = index.sourcesOfNote.get(note.id) ?? [];
  // Only the notes that link here are fetched in full, for their context lines.
  const incomingIds = incoming.map((l) => l.source_note_id).sort();
  const backlinkContents = useQuery({
    queryKey: ["thought-backlink-context", note.id, incomingIds.join(",")],
    queryFn: () => fetchNoteContents(incomingIds),
    enabled: incomingIds.length > 0,
    staleTime: 30_000,
  });

  const related = useMemo(() => {
    const outgoing = index.outgoing.get(note.id) ?? [];
    const incoming = index.incoming.get(note.id) ?? [];
    const refs = index.sourcesOfNote.get(note.id) ?? [];
    const linked = new Set([
      ...outgoing.map((l) => l.target_note_id),
      ...incoming.map((l) => l.source_note_id),
      note.id,
    ]);
    const myThemes = new Set(index.themesOfNote.get(note.id) ?? []);
    const myTags = new Set(index.tagsOfNote.get(note.id) ?? []);
    const mySources = new Set(refs.map((r) => r.source_id));
    if (!myThemes.size && !myTags.size && !mySources.size) return [];
    return index.notes
      .filter((n) => !n.archived && !linked.has(n.id))
      .map((n) => {
        const th = (index.themesOfNote.get(n.id) ?? []).filter((t) => myThemes.has(t)).length;
        const tg = (index.tagsOfNote.get(n.id) ?? []).filter((t) => myTags.has(t)).length;
        const sr = (index.sourcesOfNote.get(n.id) ?? []).filter((s) =>
          mySources.has(s.source_id),
        ).length;
        return { n, score: th * 2 + tg + sr * 2, th, tg, sr };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);
  }, [index, note.id]);

  const addLink = async (target: ThoughtNote) => {
    try {
      await upsertLink({ source_note_id: note.id, target_note_id: target.id });
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-7 p-4 text-sm">
      <section>
        <SectionTitle
          action={
            <NotePicker
              notes={index.notes.filter((n) => !n.archived)}
              excludeIds={[note.id, ...outgoing.map((l) => l.target_note_id)]}
              onPick={(n) => void addLink(n)}
              onCreate={async (title) => {
                const created = await createNote({ title });
                patch((d) => ({ ...d, notes: [toMeta(created), ...d.notes] }));
                await addLink(created);
                return created;
              }}
              trigger={
                <button
                  type="button"
                  className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                >
                  <Plus size={12} /> Link
                </button>
              }
            />
          }
        >
          Outgoing links · {outgoing.length}
        </SectionTitle>
        {!outgoing.length && (
          <p className="text-xs text-muted-foreground">
            Type [[ in the editor or use “Link” to connect a note.
          </p>
        )}
        <ul className="space-y-1">
          {outgoing.map((l) => (
            <LinkRow
              key={l.id}
              link={l}
              otherId={l.target_note_id}
              index={index}
              onOpenNote={onOpenNote}
              editable
            />
          ))}
        </ul>
      </section>

      <section>
        <SectionTitle>Backlinks · {incoming.length}</SectionTitle>
        {!incoming.length && (
          <p className="text-xs text-muted-foreground">No notes link here yet.</p>
        )}
        <ul className="space-y-1">
          {incoming.map((l) => (
            <LinkRow
              key={l.id}
              link={l}
              otherId={l.source_note_id}
              index={index}
              onOpenNote={onOpenNote}
              sourceContent={backlinkContents.data?.get(l.source_note_id)}
              incoming
              editable
            />
          ))}
        </ul>
      </section>

      {onOpenBoard && <NoteWorkspace note={note} onOpenBoard={onOpenBoard} />}

      <section>
        <SectionTitle>Related notes</SectionTitle>
        {!related.length && (
          <p className="text-xs text-muted-foreground">
            Notes sharing a theme, tag or source appear here.
          </p>
        )}
        <ul className="space-y-1">
          {related.map(({ n, th, tg, sr }) => (
            <li key={n.id} className="flex items-center gap-2">
              <TypeDot type={n.note_type} />
              <NoteLinkWithPreview
                note={n}
                onOpen={() => onOpenNote(n.id)}
                className="truncate text-left hover:underline flex-1"
              >
                {displayTitle(n)}
              </NoteLinkWithPreview>
              <span className="text-[10px] text-muted-foreground shrink-0">
                {[th && `${th} theme`, tg && `${tg} tag`, sr && `${sr} source`]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <SourceRefs note={note} index={index} refs={refs} onOpenSource={onOpenSource} />
    </div>
  );
}

function LinkRow({
  link,
  otherId,
  index,
  onOpenNote,
  incoming,
  editable,
  sourceContent,
}: {
  link: ThoughtLink;
  otherId: string;
  index: ThoughtIndex;
  onOpenNote: (id: string) => void;
  incoming?: boolean;
  editable?: boolean;
  /** Full text of the linking note, for the backlink context line. */
  sourceContent?: string | undefined;
}) {
  const refresh = useRefreshThoughts();
  const [open, setOpen] = useState(false);
  const [desc, setDesc] = useState(link.description);
  const other = index.noteById.get(otherId);
  const rel = relationshipLabel(link.relationship_type);
  const ctx = incoming
    ? linkContext(sourceContent ?? "", link.target_note_id, index.noteById)
    : null;
  if (other?.archived) return null;

  const save = async (p: { relationship_type?: string | null; description?: string }) => {
    try {
      await updateLink(link.id, p);
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <li className="group">
      <div className="flex items-start gap-1.5">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          className="mt-0.5 text-muted-foreground hover:text-foreground"
          aria-label="Relationship details"
        >
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <TypeDot type={other?.note_type} />
            <NoteLinkWithPreview
              note={other}
              onOpen={() => other && onOpenNote(otherId)}
              className="truncate text-left hover:underline"
            >
              {displayTitle(other)}
            </NoteLinkWithPreview>
          </div>
          {(rel || link.description) && (
            <p className="text-[11px] text-muted-foreground truncate">
              {rel && (
                <span className="label-caps text-[10px] text-foreground/70">
                  {incoming ? `${rel} → this` : rel}
                </span>
              )}
              {rel && link.description && " · "}
              {link.description}
            </p>
          )}
          {ctx && !open && (
            <p className="text-[11px] text-muted-foreground line-clamp-2">“{ctx}”</p>
          )}
        </div>
        {!link.in_content && (
          <button
            type="button"
            onClick={async () => {
              try {
                await deleteLink(link.id);
                await refresh();
              } catch (e) {
                toast.error(String(e));
              }
            }}
            className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-foreground"
            title="Remove link"
          >
            <X size={12} />
          </button>
        )}
      </div>
      {open && editable && (
        <div className="ml-5 mt-1.5 mb-2 space-y-1.5 border-l border-border pl-2">
          <p className="text-[10px] text-muted-foreground">
            {incoming ? `${displayTitle(other)} → this note` : `This note → ${displayTitle(other)}`}
            {link.in_content ? " · in text" : " · manual link"}
          </p>
          <select
            value={link.relationship_type ?? ""}
            onChange={(e) => void save({ relationship_type: e.target.value || null })}
            className="w-full border border-border bg-card px-2 py-1 text-xs"
          >
            <option value="">No relationship type</option>
            {RELATIONSHIP_TYPES.map((r) => (
              <option key={r.key} value={r.key}>
                {r.label}
              </option>
            ))}
          </select>
          <textarea
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            onBlur={() => desc !== link.description && void save({ description: desc })}
            rows={2}
            placeholder="Why are these connected? (optional)"
            className="w-full border border-border bg-card px-2 py-1 text-xs outline-none focus:border-foreground"
          />
        </div>
      )}
    </li>
  );
}

function SourceRefs({
  note,
  index,
  refs,
  onOpenSource,
}: {
  note: ThoughtNote;
  index: ThoughtIndex;
  refs: ThoughtNoteSource[];
  onOpenSource: (id: string) => void;
}) {
  const refresh = useRefreshThoughts();
  const [adding, setAdding] = useState(false);
  return (
    <section>
      <SectionTitle
        action={
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <Plus size={12} /> Source
          </button>
        }
      >
        Source references · {refs.length}
      </SectionTitle>
      {adding && (
        <SourceRefForm
          index={index}
          onCancel={() => setAdding(false)}
          onSave={async (v) => {
            await addNoteSource({ note_id: note.id, ...v });
            await refresh();
            setAdding(false);
          }}
        />
      )}
      {!refs.length && !adding && (
        <p className="text-xs text-muted-foreground">
          Cite a book, paper, article or video with a quote and your interpretation.
        </p>
      )}
      <ul className="space-y-3">
        {refs.map((r) => (
          <SourceRefItem key={r.id} r={r} index={index} onOpenSource={onOpenSource} />
        ))}
      </ul>
    </section>
  );
}

export function QuoteBlock({
  quote,
  locator,
  interpretation,
}: {
  quote: string;
  locator: string;
  interpretation: string;
}) {
  return (
    <div className="space-y-1.5">
      {quote && (
        <blockquote className="border-l-2 border-foreground/60 bg-muted/60 px-3 py-2 font-serif text-[13px] leading-6 italic whitespace-pre-wrap">
          {quote}
          {locator && (
            <span className="block not-italic font-mono text-[10px] text-muted-foreground mt-1">
              — {locator}
            </span>
          )}
        </blockquote>
      )}
      {!quote && locator && <p className="text-[10px] text-muted-foreground">{locator}</p>}
      {interpretation && (
        <div className="border border-dashed border-border px-3 py-2">
          <p className="label-caps text-[9px] text-muted-foreground mb-0.5">My interpretation</p>
          <p className="text-[13px] leading-6 whitespace-pre-wrap">{interpretation}</p>
        </div>
      )}
    </div>
  );
}

function SourceRefItem({
  r,
  index,
  onOpenSource,
}: {
  r: ThoughtNoteSource;
  index: ThoughtIndex;
  onOpenSource: (id: string) => void;
}) {
  const refresh = useRefreshThoughts();
  const [editing, setEditing] = useState(false);
  const src = index.sourceById.get(r.source_id);
  if (editing) {
    return (
      <li>
        <SourceRefForm
          index={index}
          initial={r}
          onCancel={() => setEditing(false)}
          onSave={async (v) => {
            await updateNoteSource(r.id, v);
            await refresh();
            setEditing(false);
          }}
        />
      </li>
    );
  }
  return (
    <li className="group space-y-1.5">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onOpenSource(r.source_id)}
          className="truncate text-left hover:underline flex-1"
        >
          {src?.title ?? "Missing source"}
          {src?.creator && <span className="text-muted-foreground"> — {src.creator}</span>}
        </button>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="opacity-0 group-hover:opacity-100 text-[10px] label-caps text-muted-foreground hover:text-foreground"
        >
          Edit
        </button>
        <button
          type="button"
          onClick={async () => {
            try {
              await deleteNoteSource(r.id);
              await refresh();
            } catch (e) {
              toast.error(String(e));
            }
          }}
          className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive"
          title="Remove reference"
        >
          <Trash2 size={12} />
        </button>
      </div>
      <QuoteBlock quote={r.quote} locator={r.locator} interpretation={r.interpretation} />
    </li>
  );
}

function SourceRefForm({
  index,
  initial,
  onSave,
  onCancel,
}: {
  index: ThoughtIndex;
  initial?: ThoughtNoteSource;
  onSave: (v: {
    source_id: string;
    quote: string;
    locator: string;
    interpretation: string;
  }) => Promise<void>;
  onCancel: () => void;
}) {
  const refresh = useRefreshThoughts();
  const [sourceId, setSourceId] = useState(initial?.source_id ?? index.sources[0]?.id ?? "");
  const [newTitle, setNewTitle] = useState("");
  const [newCreator, setNewCreator] = useState("");
  const [newType, setNewType] = useState("book");
  const [quote, setQuote] = useState(initial?.quote ?? "");
  const [locator, setLocator] = useState(initial?.locator ?? "");
  const [interp, setInterp] = useState(initial?.interpretation ?? "");
  const [busy, setBusy] = useState(false);
  const creating = sourceId === "__new" || !index.sources.length;
  const field =
    "w-full border border-border bg-card px-2 py-1 text-xs outline-none focus:border-foreground";

  const submit = async () => {
    setBusy(true);
    try {
      let sid = sourceId;
      if (creating) {
        if (!newTitle.trim()) {
          toast.error("Source title is required");
          return;
        }
        const s = await createSource({
          title: newTitle.trim(),
          creator: newCreator.trim(),
          source_type: newType,
        });
        sid = s.id;
        await refresh();
      }
      await onSave({ source_id: sid, quote, locator, interpretation: interp });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-1.5 border border-border p-2 mb-3">
      {index.sources.length > 0 && (
        <select value={sourceId} onChange={(e) => setSourceId(e.target.value)} className={field}>
          {index.sources.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
              {s.creator ? ` — ${s.creator}` : ""}
            </option>
          ))}
          <option value="__new">+ New source…</option>
        </select>
      )}
      {creating && (
        <div className="space-y-1.5">
          <input
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Source title"
            className={field}
          />
          <div className="flex gap-1.5">
            <input
              value={newCreator}
              onChange={(e) => setNewCreator(e.target.value)}
              placeholder="Author / creator"
              className={field}
            />
            <select
              value={newType}
              onChange={(e) => setNewType(e.target.value)}
              className={`${field} w-28`}
            >
              {SOURCE_TYPES.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
      <textarea
        value={quote}
        onChange={(e) => setQuote(e.target.value)}
        rows={3}
        placeholder="Original quote (optional)"
        className={`${field} font-serif italic`}
      />
      <input
        value={locator}
        onChange={(e) => setLocator(e.target.value)}
        placeholder="Page / chapter / timestamp (optional)"
        className={field}
      />
      <textarea
        value={interp}
        onChange={(e) => setInterp(e.target.value)}
        rows={3}
        placeholder="My interpretation (optional)"
        className={field}
      />
      <div className="flex justify-end gap-1.5">
        <button
          type="button"
          onClick={onCancel}
          className="px-2 py-1 label-caps text-muted-foreground hover:text-foreground"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void submit()}
          className="border border-border px-2 py-1 label-caps hover:bg-muted disabled:opacity-40"
        >
          Save
        </button>
      </div>
    </div>
  );
}
