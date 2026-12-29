import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { Check, ChevronDown, ChevronRight } from "lucide-react";
import { displayTitle, extractLinkIds } from "@/lib/thoughts/links";
import { summarizeGoalNote, type GoalSummary } from "@/lib/thoughts/goals";
import {
  fetchNoteContents,
  noteColor,
  type ThoughtIndex,
  type ThoughtNote,
} from "@/lib/thoughts/data";

interface Props {
  noteId: string;
  /** Stored text of the open note; its [[links]] decide which notes are rolled up. */
  stored: string;
  index: ThoughtIndex;
  onOpenNote: (id: string) => void;
}

const closedKey = (hubId: string, noteId: string) => `thought-goalbox-closed:${hubId}:${noteId}`;

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeFlag(key: string, on: boolean) {
  try {
    if (on) localStorage.setItem(key, "1");
    else localStorage.removeItem(key);
  } catch {
    /* private mode: keep in memory only */
  }
}

/**
 * One collapsible box per linked note that has checklist items, with a
 * progress bar per goal. Renders nothing when no linked note has a checklist.
 */
export function GoalBoard({ noteId, stored, index, onOpenNote }: Props) {
  const linked = useMemo(
    () =>
      extractLinkIds(stored)
        .map((id) => index.noteById.get(id))
        .filter((n): n is ThoughtNote => !!n && !n.archived && n.id !== noteId),
    [stored, index.noteById, noteId],
  );
  const ids = linked.map((n) => n.id);
  // Refetch whenever a linked note is saved (its updated_at changes).
  const stamps = linked.map((n) => n.updated_at).join(",");
  const q = useQuery({
    queryKey: ["thought-goals", ids.join(","), stamps],
    queryFn: () => fetchNoteContents(ids),
    enabled: ids.length > 0,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });

  const goals = useMemo(() => {
    const out: { note: ThoughtNote; s: GoalSummary }[] = [];
    for (const n of linked) {
      const content = q.data?.get(n.id);
      if (content === undefined) continue;
      const s = summarizeGoalNote(content);
      if (s.total > 0) out.push({ note: n, s });
    }
    return out;
  }, [linked, q.data]);

  if (!goals.length) return null;

  return (
    <section className="mt-5 space-y-2" aria-label="Linked goals">
      {goals.map(({ note, s }) => (
        <GoalBox key={note.id} hubId={noteId} note={note} s={s} onOpenNote={onOpenNote} />
      ))}
    </section>
  );
}

function GoalBox({
  hubId,
  note,
  s,
  onOpenNote,
}: {
  hubId: string;
  note: ThoughtNote;
  s: GoalSummary;
  onOpenNote: (id: string) => void;
}) {
  const key = closedKey(hubId, note.id);
  const [closed, setClosed] = useState(() => readFlag(key));
  const color = noteColor(note.note_type);
  const toggle = () => {
    setClosed(!closed);
    writeFlag(key, !closed);
  };

  return (
    <div className="border border-border bg-muted/20" style={{ borderLeft: `3px solid ${color}` }}>
      <div className="flex items-center gap-2 px-3 py-2">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!closed}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          {closed ? (
            <ChevronRight size={14} className="shrink-0" />
          ) : (
            <ChevronDown size={14} className="shrink-0" />
          )}
          <span className="truncate text-sm font-medium">{displayTitle(note)}</span>
        </button>
        <span className="hidden w-24 sm:block">
          <Bar percent={s.percent} color={color} />
        </span>
        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
          {s.percent}% · {s.done}/{s.total}
        </span>
      </div>

      {!closed && (
        <div className="border-t border-border px-3 pb-3 pt-2">
          {s.summary && (
            <p className="mb-2 text-[13px] leading-snug text-foreground/80">“{s.summary}”</p>
          )}
          <ul className="space-y-2.5">
            {s.goals.map((g, i) => (
              <li key={i} className="grid grid-cols-[1fr_auto] items-start gap-x-3 gap-y-1">
                <span className="flex min-w-0 items-start gap-1.5">
                  <span
                    className="mt-[3px] flex h-3.5 w-3.5 shrink-0 items-center justify-center border border-border"
                    style={
                      g.percent === 100 ? { background: color, borderColor: color } : undefined
                    }
                    aria-hidden
                  >
                    {g.percent === 100 && <Check size={10} className="text-white" />}
                  </span>
                  <span className="min-w-0">
                    <span
                      className={`block text-[13px] leading-snug ${g.percent === 100 ? "text-muted-foreground line-through" : ""}`}
                    >
                      {g.text}
                    </span>
                    {g.how && (
                      <span className="block text-[11px] leading-snug text-muted-foreground">
                        {g.how}
                      </span>
                    )}
                  </span>
                </span>
                <span className="w-[4.5rem] pt-[1px] text-right text-[11px] tabular-nums text-muted-foreground">
                  {g.steps ? `${g.percent}% · ${g.stepsDone}/${g.steps}` : `${g.percent}%`}
                </span>
                <span className="col-span-2 flex pl-5">
                  <Bar percent={g.percent} color={color} />
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex items-center justify-between text-[11px] text-muted-foreground">
            <span>Edited {format(new Date(note.updated_at), "d MMM yyyy")}</span>
            <button
              type="button"
              onClick={() => onOpenNote(note.id)}
              className="label-caps hover:text-foreground"
            >
              Open note →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Bar({ percent, color }: { percent: number; color: string }) {
  return (
    <span
      className="relative block h-1.5 flex-1 overflow-hidden bg-muted"
      role="progressbar"
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <span
        className="absolute inset-y-0 left-0"
        style={{ width: `${percent}%`, background: color }}
      />
    </span>
  );
}
