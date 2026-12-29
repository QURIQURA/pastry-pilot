import { createContext, useContext, useMemo } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import {
  IMAGE_SCHEME,
  NEW_NOTE_HREF,
  NOTE_HREF,
  displayTitle,
  toViewMarkdown,
} from "@/lib/thoughts/links";
import { noteColor, noteTypeMeta, useSignedImage, type ThoughtNote } from "@/lib/thoughts/data";

interface Props {
  stored: string;
  noteById: Map<string, ThoughtNote>;
  onOpenNote: (id: string) => void;
  onCreateFromLink?: (title: string) => void;
  /** 1-based line of the task item in the stored text. */
  onToggleCheckbox?: (line: number) => void;
}

function urlTransform(url: string) {
  if (url.startsWith(NOTE_HREF) || url.startsWith(NEW_NOTE_HREF) || url.startsWith(IMAGE_SCHEME))
    return url;
  return defaultUrlTransform(url);
}

function ThoughtImage({ src, alt }: { src: string; alt?: string | undefined }) {
  const path = src.startsWith(IMAGE_SCHEME) ? src.slice(IMAGE_SCHEME.length) : null;
  const q = useSignedImage(path);
  const url = path ? q.data : src;
  if (!url)
    return <span className="inline-block w-full h-24 bg-muted animate-pulse" aria-label={alt} />;
  return (
    <img
      src={url}
      alt={alt ?? ""}
      loading="lazy"
      className="max-w-full h-auto border border-border"
    />
  );
}

const LineContext = createContext(0);

function TaskCheckbox({
  checked,
  onToggle,
}: {
  checked: boolean;
  onToggle?: ((line: number) => void) | undefined;
}) {
  const line = useContext(LineContext);
  return (
    <input
      type="checkbox"
      checked={checked}
      onChange={() => line && onToggle?.(line)}
      disabled={!onToggle || !line}
      className="mr-2 align-middle accent-foreground"
    />
  );
}

export function NotePreviewCard({ note }: { note: ThoughtNote | undefined }) {
  if (!note) return <p className="text-xs text-muted-foreground">This note was deleted.</p>;
  const meta = noteTypeMeta(note.note_type);
  const body = note.excerpt
    .replace(/\[\[([0-9a-f-]{36})(\|[^\]]*)?\]\]/gi, "…")
    .replace(/[#>*_`]/g, "")
    .trim();
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <span
          className="h-2 w-2 rounded-full shrink-0"
          style={{ background: noteColor(note.note_type) }}
        />
        <span className="text-sm font-normal truncate">{displayTitle(note)}</span>
      </div>
      {meta && <p className="label-caps text-muted-foreground">{meta.label}</p>}
      <p className="text-xs text-muted-foreground whitespace-pre-line line-clamp-6">
        {body.slice(0, 400) || "Empty note"}
      </p>
    </div>
  );
}

export function NoteLinkWithPreview({
  note,
  onOpen,
  children,
  className,
}: {
  note: ThoughtNote | undefined;
  onOpen: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <HoverCard openDelay={350} closeDelay={80}>
      <HoverCardTrigger asChild>
        <button type="button" onClick={onOpen} className={className}>
          {children}
        </button>
      </HoverCardTrigger>
      <HoverCardContent className="w-72 rounded-none" side="top" align="start">
        <NotePreviewCard note={note} />
      </HoverCardContent>
    </HoverCard>
  );
}

export function MarkdownView({
  stored,
  noteById,
  onOpenNote,
  onCreateFromLink,
  onToggleCheckbox,
}: Props) {
  const md = useMemo(() => toViewMarkdown(stored, noteById), [stored, noteById]);
  const titleIndex = useMemo(() => {
    const m = new Map<string, string>();
    for (const n of noteById.values()) {
      const t = n.title.trim().toLowerCase();
      if (t && !m.has(t)) m.set(t, n.id);
    }
    return m;
  }, [noteById]);

  if (!stored.trim())
    return (
      <p className="text-muted-foreground text-sm italic">Empty note. Switch to Edit to write.</p>
    );

  return (
    <div className="thought-prose">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={urlTransform}
        components={{
          a: ({ href, children }) => {
            if (href?.startsWith(NOTE_HREF)) {
              const id = href.slice(NOTE_HREF.length);
              const note = noteById.get(id);
              return (
                <NoteLinkWithPreview
                  note={note}
                  onOpen={() => note && onOpenNote(id)}
                  className={note ? "thought-link" : "thought-link thought-link-missing"}
                >
                  {children}
                </NoteLinkWithPreview>
              );
            }
            if (href?.startsWith(NEW_NOTE_HREF)) {
              const title = decodeURIComponent(href.slice(NEW_NOTE_HREF.length));
              const existing = titleIndex.get(title.toLowerCase());
              if (existing) {
                return (
                  <NoteLinkWithPreview
                    note={noteById.get(existing)}
                    onOpen={() => onOpenNote(existing)}
                    className="thought-link"
                  >
                    {children}
                  </NoteLinkWithPreview>
                );
              }
              return (
                <button
                  type="button"
                  className="thought-link thought-link-unresolved"
                  title="Note does not exist yet. Click to create it."
                  onClick={() => onCreateFromLink?.(title)}
                >
                  {children}
                </button>
              );
            }
            return (
              <a href={href} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            );
          },
          img: ({ src, alt }) => (
            <ThoughtImage src={typeof src === "string" ? src : ""} alt={alt} />
          ),
          li: ({ node, children, className }) => (
            <LineContext.Provider value={node?.position?.start.line ?? 0}>
              <li className={className}>{children}</li>
            </LineContext.Provider>
          ),
          input: ({ type, checked }) =>
            type === "checkbox" ? (
              <TaskCheckbox checked={!!checked} onToggle={onToggleCheckbox} />
            ) : (
              <input type={type} />
            ),
        }}
      >
        {md}
      </ReactMarkdown>
    </div>
  );
}
