import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { displayTitle } from "@/lib/thoughts/links";
import {
  LIST_KEY,
  THOUGHTS_KEY,
  createNote,
  noteColor,
  type ThoughtNote,
} from "@/lib/thoughts/data";

export function TypeDot({ type, size = 8 }: { type: string | null | undefined; size?: number }) {
  return (
    <span
      className="inline-block rounded-full shrink-0"
      style={{ width: size, height: size, background: noteColor(type) }}
      aria-hidden
    />
  );
}

/** Search existing notes or create a new one, without leaving the screen. */
export function NotePicker({
  notes,
  excludeIds = [],
  onPick,
  onCreate,
  trigger,
  placeholder = "Find or create a note…",
  allowCreate = true,
}: {
  notes: ThoughtNote[];
  excludeIds?: string[];
  onPick: (note: ThoughtNote) => void;
  onCreate?: (title: string) => Promise<ThoughtNote | void>;
  trigger: React.ReactNode;
  placeholder?: string;
  allowCreate?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return notes
      .filter((n) => !excludeIds.includes(n.id))
      .map((n) => ({ n, t: displayTitle(n) }))
      .filter(
        ({ t, n }) => !s || t.toLowerCase().includes(s) || n.excerpt.toLowerCase().includes(s),
      )
      .slice(0, 30);
  }, [notes, excludeIds, q]);
  const canCreate =
    allowCreate &&
    !!onCreate &&
    q.trim() &&
    !list.some(({ t }) => t.toLowerCase() === q.trim().toLowerCase());
  const total = list.length + (canCreate ? 1 : 0);

  const pick = async (idx: number) => {
    if (idx < list.length) {
      onPick(list[idx]!.n);
    } else if (canCreate && onCreate) {
      await onCreate(q.trim());
    }
    setOpen(false);
    setQ("");
  };

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQ("");
      }}
    >
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent className="w-80 p-0 rounded-none" align="start">
        <input
          autoFocus
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setI(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setI((x) => Math.min(x + 1, total - 1));
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              setI((x) => Math.max(x - 1, 0));
            }
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void pick(i);
            }
          }}
          placeholder={placeholder}
          className="w-full border-b border-border bg-transparent px-3 py-2 text-sm outline-none"
        />
        <div className="max-h-72 overflow-y-auto py-1">
          {list.map(({ n, t }, idx) => (
            <button
              key={n.id}
              type="button"
              onMouseEnter={() => setI(idx)}
              onClick={() => void pick(idx)}
              className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm ${idx === i ? "bg-muted" : ""}`}
            >
              <TypeDot type={n.note_type} />
              <span className="truncate">{t}</span>
            </button>
          ))}
          {canCreate && (
            <button
              type="button"
              onMouseEnter={() => setI(list.length)}
              onClick={() => void pick(list.length)}
              className={`block w-full px-3 py-1.5 text-left text-sm text-muted-foreground ${i === list.length ? "bg-muted" : ""}`}
            >
              + Create “<span className="text-foreground">{q.trim()}</span>”
            </button>
          )}
          {total === 0 && (
            <p className="px-3 py-3 text-xs text-muted-foreground">No notes found.</p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Quick Capture: save a thought with no title, type or theme. It lands in the
 * Inbox to be organised later. Used in the Thought Library and on the Dashboard.
 */
export function QuickCaptureBox({
  linkTo,
  onSaved,
  autoFocus,
  compact,
}: {
  /** The board, node or card on screen: the new note can be linked to it straight away. */
  linkTo?: { label: string; link: (note: ThoughtNote) => Promise<void> } | undefined;
  onSaved?: (note: ThoughtNote) => void;
  autoFocus?: boolean;
  compact?: boolean;
}) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [withLink, setWithLink] = useState(true);
  const save = async () => {
    const content = text.trim();
    if (!content || busy) return;
    setBusy(true);
    try {
      const note = await createNote({ content });
      setText("");
      let linked = false;
      if (linkTo && withLink) {
        try {
          await linkTo.link(note);
          linked = true;
        } catch (err) {
          // The note is safe in the Inbox; only the link failed.
          toast.error(`Saved, but not linked: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      await Promise.all([
        qc.invalidateQueries({ queryKey: THOUGHTS_KEY }),
        qc.invalidateQueries({ queryKey: LIST_KEY }),
      ]);
      toast.success(linked ? `Saved and linked to ${linkTo?.label}` : "Saved to Inbox");
      onSaved?.(note);
    } catch (err) {
      toast.error(`Could not save: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <textarea
        value={text}
        autoFocus={autoFocus}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            void save();
          }
        }}
        rows={compact ? 3 : 5}
        placeholder="What’s on your mind? No title or category needed."
        className="w-full resize-y border border-border bg-card px-3 py-2 text-sm leading-6 outline-none focus:border-foreground"
      />
      {linkTo && (
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            className="accent-foreground"
            checked={withLink}
            onChange={(e) => setWithLink(e.target.checked)}
          />
          <span className="truncate">Link to “{linkTo.label}”</span>
        </label>
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-muted-foreground">Ctrl/⌘ + Enter to save</span>
        <button
          type="button"
          onClick={() => void save()}
          disabled={!text.trim() || busy}
          className="border border-border px-3 py-1.5 label-caps hover:bg-muted disabled:opacity-40"
        >
          {busy ? "Saving" : "Capture"}
        </button>
      </div>
    </div>
  );
}

export function SectionTitle({
  children,
  action,
}: {
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-2 mb-2">
      <p className="label-caps text-muted-foreground">{children}</p>
      {action}
    </div>
  );
}
