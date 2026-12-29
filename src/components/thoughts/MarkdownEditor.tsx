import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Bold,
  Italic,
  Heading,
  List,
  ListOrdered,
  Quote,
  ListChecks,
  Minus,
  Link2,
  Brackets,
  ImagePlus,
  Undo2,
  Redo2,
} from "lucide-react";
import { toast } from "sonner";
import {
  displayTitle,
  linkLines,
  linkTargetAt,
  linkableTitles,
  safeLabel,
  type LinkableNote,
} from "@/lib/thoughts/links";

/**
 * Markdown editor: a growing textarea with a formatting toolbar, its own
 * undo/redo history (so toolbar edits are undoable), list continuation,
 * [[wiki link]] autocomplete (link an existing note or create one in place)
 * and image paste/drop/upload. Selected lines, or text dragged to another
 * place in the note, can be turned into note links (one per line, or all in
 * one new note) after a confirm bar.
 */

interface Props {
  value: string;
  onChange: (v: string) => void;
  notes: LinkableNote[];
  currentNoteId: string;
  /** Called when the user picks a note in the [[ autocomplete. */
  onLinkPicked: (label: string, noteId: string) => void;
  /** `content` is editor text; the caller converts its links for storage. */
  onCreateNote: (title: string, content?: string) => Promise<LinkableNote>;
  /** Append editor text to the end of an existing note. */
  onAddToNote: (noteId: string, content: string) => Promise<void>;
  /** The note a [[link target]] written in this editor points to. */
  resolveLink: (target: string) => LinkableNote | null;
  onUploadImage: (file: File) => Promise<string>;
  placeholder?: string;
  autoFocus?: boolean;
}

/** Text waiting for the user to confirm turning it into links. */
interface LinkOffer {
  s: number;
  e: number;
  /** Editor text the range refers to; the offer is void once it changes. */
  v: string;
  titles: string[];
  /** More than one non-empty line, so the text can also go into one note. */
  multi: boolean;
  /** Dropped whole lines must not run into the text around them. */
  ownLines: boolean;
  /** Set when the text was dropped on a [[link]]: the note it would move into. */
  into?: { id: string | null; label: string };
}

interface Snap {
  v: string;
  s: number;
  e: number;
}

interface History {
  stack: Snap[];
  idx: number;
  lastAt: number;
}

/** Text being dragged inside the editor, and the state to go back to. */
interface DragState {
  text: string;
  wholeLines: boolean;
  before: Snap;
  hist: History;
}

const MIRROR_PROPS = [
  "boxSizing",
  "width",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "letterSpacing",
  "lineHeight",
  "textTransform",
  "wordSpacing",
  "textIndent",
  "tabSize",
] as const;

function caretCoords(ta: HTMLTextAreaElement, pos: number) {
  const div = document.createElement("div");
  const cs = window.getComputedStyle(ta);
  for (const p of MIRROR_PROPS)
    (div.style as unknown as Record<string, string>)[p] = cs[p] as string;
  div.style.position = "absolute";
  div.style.visibility = "hidden";
  div.style.whiteSpace = "pre-wrap";
  div.style.overflowWrap = "break-word";
  div.textContent = ta.value.slice(0, pos);
  const span = document.createElement("span");
  span.textContent = ta.value.slice(pos) || ".";
  div.appendChild(span);
  document.body.appendChild(div);
  const top = span.offsetTop + parseInt(cs.lineHeight || "20", 10);
  const left = span.offsetLeft;
  document.body.removeChild(div);
  return { top, left };
}

const LIST_RE = /^(\s*)(- \[[ xX]\] |[-*+] |(\d+)[.)] |> )/;

export function MarkdownEditor({
  value,
  onChange,
  notes,
  currentNoteId,
  onLinkPicked,
  onCreateNote,
  onAddToNote,
  resolveLink,
  onUploadImage,
  placeholder,
  autoFocus,
}: Props) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const hist = useRef<History>({
    stack: [{ v: value, s: 0, e: 0 }],
    idx: 0,
    lastAt: 0,
  });
  const pendingSel = useRef<[number, number] | null>(null);
  const [ac, setAc] = useState<{ query: string; start: number; top: number; left: number } | null>(
    null,
  );
  const [acIdx, setAcIdx] = useState(0);
  const [offer, setOffer] = useState<LinkOffer | null>(null);
  const [linking, setLinking] = useState(false);
  // Title being typed for "put in one note"; null while choosing.
  const [oneTitle, setOneTitle] = useState<string | null>(null);
  // Set while text selected in this editor is being dragged.
  const drag = useRef<DragState | null>(null);

  // Reset history when a different note is loaded.
  useEffect(() => {
    hist.current = { stack: [{ v: value, s: 0, e: 0 }], idx: 0, lastAt: 0 };
    setAc(null);
    setOffer(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentNoteId]);

  // Grow with content so long writing scrolls the page, not a small box.
  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    // Collapsing to "auto" briefly shrinks the page, which clamps the scroll
    // container's scrollTop and makes the view jump on every keystroke.
    // Remember the scroll positions and put them back after resizing.
    const scrollers: [Element, number][] = [];
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (p.scrollTop > 0) scrollers.push([p, p.scrollTop]);
    }
    const winY = window.scrollY;
    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight, 320)}px`;
    for (const [p, top] of scrollers) p.scrollTop = top;
    if (window.scrollY !== winY) window.scrollTo(window.scrollX, winY);
    if (pendingSel.current) {
      const [s, e] = pendingSel.current;
      pendingSel.current = null;
      el.focus();
      el.setSelectionRange(s, e);
    }
  }, [value]);

  const record = useCallback((snap: Snap, coalesce: boolean) => {
    const h = hist.current;
    const now = Date.now();
    h.stack = h.stack.slice(0, h.idx + 1);
    if (coalesce && now - h.lastAt < 700 && h.stack.length > 1) h.stack[h.idx] = snap;
    else {
      h.stack.push(snap);
      if (h.stack.length > 300) h.stack.shift();
      h.idx = h.stack.length - 1;
    }
    h.lastAt = coalesce ? now : 0;
  }, []);

  const apply = useCallback(
    (v: string, s: number, e: number = s) => {
      record({ v, s, e }, false);
      pendingSel.current = [s, e];
      onChange(v);
    },
    [onChange, record],
  );

  const undo = () => {
    const h = hist.current;
    if (h.idx <= 0) return;
    h.idx -= 1;
    const snap = h.stack[h.idx]!;
    pendingSel.current = [snap.s, snap.e];
    onChange(snap.v);
  };
  const redo = () => {
    const h = hist.current;
    if (h.idx >= h.stack.length - 1) return;
    h.idx += 1;
    const snap = h.stack[h.idx]!;
    pendingSel.current = [snap.s, snap.e];
    onChange(snap.v);
  };

  const sel = () => {
    const el = ta.current!;
    return { s: el.selectionStart, e: el.selectionEnd, v: el.value };
  };

  const wrap = (before: string, after: string, placeholderText: string) => {
    const { s, e, v } = sel();
    const inner = v.slice(s, e) || placeholderText;
    const next = v.slice(0, s) + before + inner + after + v.slice(e);
    apply(next, s + before.length, s + before.length + inner.length);
  };

  /** Apply a transform to every line touched by the selection. */
  const mapLines = (fn: (line: string, i: number) => string) => {
    const { s, e, v } = sel();
    const ls = v.lastIndexOf("\n", s - 1) + 1;
    let le = v.indexOf("\n", e);
    if (le === -1) le = v.length;
    const block = v.slice(ls, le).split("\n").map(fn).join("\n");
    const next = v.slice(0, ls) + block + v.slice(le);
    // With no text selected, keep a plain cursor: a selected line would be erased by typing.
    if (s === e) {
      const caret = Math.max(ls, ls + block.length - (le - s));
      apply(next, caret);
    } else apply(next, ls, ls + block.length);
  };

  const togglePrefix = (prefix: string) => {
    const { s, e, v } = sel();
    const ls = v.lastIndexOf("\n", s - 1) + 1;
    let le = v.indexOf("\n", e);
    if (le === -1) le = v.length;
    const lines = v.slice(ls, le).split("\n");
    const all = lines.every((l) => l.startsWith(prefix));
    mapLines((l) => (all ? l.slice(prefix.length) : prefix + l.replace(LIST_RE, "$1")));
  };

  const cycleHeading = () => {
    mapLines((l) => {
      const m = /^(#{1,3}) /.exec(l);
      if (!m) return `# ${l}`;
      if (m[1]!.length === 3) return l.slice(4);
      return `#${l}`;
    });
  };

  const numbered = () => {
    const { s, e, v } = sel();
    const ls = v.lastIndexOf("\n", s - 1) + 1;
    let le = v.indexOf("\n", e);
    if (le === -1) le = v.length;
    const all = v
      .slice(ls, le)
      .split("\n")
      .every((l) => /^\d+[.)] /.test(l));
    mapLines((l, i) => (all ? l.replace(/^\d+[.)] /, "") : `${i + 1}. ${l.replace(LIST_RE, "")}`));
  };

  const insertAtCursor = (text: string, selectFrom?: number, selectTo?: number) => {
    const { s, e, v } = sel();
    const next = v.slice(0, s) + text + v.slice(e);
    apply(next, s + (selectFrom ?? text.length), s + (selectTo ?? selectFrom ?? text.length));
  };

  const divider = () => {
    const { s, v } = sel();
    const needsNl = s > 0 && v[s - 1] !== "\n";
    insertAtCursor(`${needsNl ? "\n" : ""}\n---\n\n`);
  };

  const extLink = () => {
    const { s, e, v } = sel();
    const label = v.slice(s, e) || "link";
    const text = `[${label}](https://)`;
    const next = v.slice(0, s) + text + v.slice(e);
    const urlStart = s + label.length + 3;
    apply(next, urlStart, urlStart + 8);
  };

  const noteByTitle = useMemo(() => {
    const m = new Map<string, LinkableNote>();
    for (const n of notes) {
      const k = displayTitle(n).replace(/\s+/g, " ").trim().toLowerCase();
      if (n.id !== currentNoteId && !m.has(k)) m.set(k, n);
    }
    return m;
  }, [notes, currentNoteId]);

  const offerLinks = (s: number, e: number, ownLines: boolean) => {
    const v = ta.current!.value;
    const block = v.slice(s, e);
    const titles = linkableTitles(block);
    const multi = block.split("\n").filter((l) => l.trim()).length > 1;
    const ok = titles.length > 0 || multi;
    setAc(null);
    setOneTitle(null);
    setOffer(ok ? { s, e, v, titles, multi, ownLines } : null);
    return ok;
  };

  /** Swap the offered range for `block`, keeping dropped whole lines on their own lines. */
  const replaceOffered = ({ s, e, v, ownLines }: LinkOffer, block: string) => {
    const pre = ownLines && s > 0 && v[s - 1] !== "\n" ? "\n" : "";
    const post = ownLines && e < v.length && v[e] !== "\n" && v[e - 1] !== "\n" ? "\n" : "";
    apply(v.slice(0, s) + pre + block + post + v.slice(e), s + pre.length + block.length);
  };

  const oneLabel = oneTitle?.trim() ? safeLabel(oneTitle) : "";
  const oneTaken = !!oneLabel && noteByTitle.has(oneLabel.replace(/\s+/g, " ").toLowerCase());

  /** Move the offered text into one note, new or existing, and leave a single link to it. */
  const acceptOne = async () => {
    if (!offer || linking || !oneLabel) return;
    const block = offer.v.slice(offer.s, offer.e);
    const body = block.replace(/^\n+|\n+$/g, "");
    setLinking(true);
    try {
      let id = noteByTitle.get(oneLabel.replace(/\s+/g, " ").toLowerCase())?.id;
      if (id) await onAddToNote(id, body);
      else id = (await onCreateNote(oneLabel, body)).id;
      // The text leaves this note only once the other note holds it.
      if (ta.current?.value === offer.v) {
        onLinkPicked(oneLabel, id);
        replaceOffered(
          offer,
          block.replace(body, () => `[[${oneLabel}]]`),
        );
      }
      setOffer(null);
      toast.success(`Moved into “${oneLabel}”`);
    } catch (err) {
      toast.error(`Could not move text: ${err instanceof Error ? err.message : String(err)}`);
    }
    setLinking(false);
  };

  /** Move the offered text into the note whose link it was dropped on. */
  const acceptInto = async () => {
    if (!offer?.into || linking) return;
    const { s, e, v, into } = offer;
    const body = v.slice(s, e).replace(/^\n+|\n+$/g, "");
    setLinking(true);
    try {
      if (into.id) await onAddToNote(into.id, body);
      else onLinkPicked(into.label, (await onCreateNote(into.label, body)).id);
      if (ta.current?.value === v) {
        // Whole lines take their line break with them.
        const end = offer.ownLines && v[e] === "\n" && v[e - 1] !== "\n" ? e + 1 : e;
        apply(v.slice(0, s) + v.slice(end), s);
      }
      setOffer(null);
      toast.success(`Moved into “${into.label}”`);
    } catch (err) {
      toast.error(`Could not move text: ${err instanceof Error ? err.message : String(err)}`);
    }
    setLinking(false);
  };

  const acceptOffer = async () => {
    if (!offer || linking) return;
    setLinking(true);
    const labels = new Map<string, string>();
    let created = 0;
    try {
      for (const t of offer.titles) {
        const key = t.toLowerCase();
        let n = noteByTitle.get(key);
        if (!n) {
          n = await onCreateNote(t);
          created += 1;
        }
        const label = safeLabel(displayTitle(n));
        onLinkPicked(label, n.id);
        labels.set(key, label);
      }
    } catch (err) {
      toast.error(`Could not create note: ${err instanceof Error ? err.message : String(err)}`);
    }
    setLinking(false);
    setOffer(null);
    // Lines whose note could not be created stay as text.
    if (!labels.size || ta.current?.value !== offer.v) return;
    replaceOffered(offer, linkLines(offer.v.slice(offer.s, offer.e), labels));
    toast.success(
      `Linked ${labels.size} ${labels.size === 1 ? "note" : "notes"}${created ? ` · ${created} new` : ""}`,
    );
  };

  /** After a drag inside the editor the browser has moved the text; offer to link it. */
  const offerDropped = (d: DragState) => {
    const el = ta.current;
    if (!el) return;
    const e = el.selectionEnd;
    const s = e - d.text.length;
    if (s < 0 || el.value.slice(s, e) !== d.text) return;
    const target = linkTargetAt(el.value.slice(0, s) + el.value.slice(e), s);
    if (target === null) {
      offerLinks(s, e, d.wholeLines);
      return;
    }
    // Dropped on a link: undo the move, which split the link, and offer that note instead.
    hist.current = d.hist;
    pendingSel.current = [d.before.s, d.before.e];
    onChange(d.before.v);
    const note = resolveLink(target);
    if (note?.id === currentNoteId) {
      toast.info("That link points to this note");
      return;
    }
    setAc(null);
    setOneTitle(null);
    setOffer({
      ...d.before,
      titles: [],
      multi: false,
      ownLines: d.wholeLines,
      into: { id: note?.id ?? null, label: note ? displayTitle(note) : target },
    });
  };

  const internalLink = () => {
    const { s: s0, e: e0, v } = sel();
    // Ignore line breaks caught at the edges of the selection.
    const picked = v.slice(s0, e0);
    const s = picked.trim() ? s0 + /^\n*/.exec(picked)![0].length : s0;
    const e = picked.trim() ? e0 - /\n*$/.exec(picked)![0].length : e0;
    if (v.slice(s, e).includes("\n")) {
      const ls = v.lastIndexOf("\n", s - 1) + 1;
      let le = v.indexOf("\n", e);
      if (le === -1) le = v.length;
      ta.current!.focus();
      ta.current!.setSelectionRange(ls, le);
      if (!offerLinks(ls, le, false)) toast.info("Nothing to link in the selected lines");
      return;
    }
    setOffer(null);
    const inner = v.slice(s, e);
    const next = `${v.slice(0, s)}[[${inner}${v.slice(e)}`;
    apply(next, s + 2 + inner.length);
    setTimeout(() => detectAc(), 0);
  };

  const uploadFiles = async (files: File[]) => {
    const imgs = files.filter((f) => f.type.startsWith("image/"));
    if (!imgs.length) return;
    const id = toast.loading(
      imgs.length > 1 ? `Uploading ${imgs.length} images` : "Uploading image",
    );
    try {
      let snippet = "";
      for (const f of imgs) {
        const path = await onUploadImage(f);
        snippet += `![${f.name.replace(/\.[^.]+$/, "").replace(/[[\]]/g, "")}](thought-image:${path})\n`;
      }
      const { s, v } = sel();
      const pre = s > 0 && v[s - 1] !== "\n" ? "\n" : "";
      insertAtCursor(pre + snippet);
      toast.success("Image added", { id });
    } catch (err) {
      toast.error(`Image upload failed: ${err instanceof Error ? err.message : String(err)}`, {
        id,
      });
    }
  };

  /* ---------- [[ autocomplete ---------- */

  const detectAc = () => {
    const el = ta.current;
    if (!el) return;
    const pos = el.selectionStart;
    if (pos !== el.selectionEnd) return setAc(null);
    const before = el.value.slice(0, pos);
    const m = /\[\[([^[\]\n|]*)$/.exec(before);
    if (!m) return setAc(null);
    const c = caretCoords(el, pos);
    setAc({
      query: m[1]!,
      start: pos - m[1]!.length - 2,
      top: el.offsetTop + c.top + 4,
      left: Math.min(c.left, el.clientWidth - 260),
    });
    setAcIdx(0);
  };

  const matches = useMemo(() => {
    if (!ac) return [];
    const q = ac.query.trim().toLowerCase();
    return notes
      .filter((n) => n.id !== currentNoteId)
      .map((n) => ({ n, t: displayTitle(n) }))
      .filter(({ t }) => !q || t.toLowerCase().includes(q))
      .sort((a, b) => {
        const as = a.t.toLowerCase().startsWith(q) ? 0 : 1;
        const bs = b.t.toLowerCase().startsWith(q) ? 0 : 1;
        return as - bs || a.t.localeCompare(b.t);
      })
      .slice(0, 8);
  }, [ac, notes, currentNoteId]);

  const exact = !!ac && matches.some(({ t }) => t.toLowerCase() === ac.query.trim().toLowerCase());
  const options: { kind: "note" | "create"; label: string; id?: string }[] = [
    ...matches.map(({ n, t }) => ({ kind: "note" as const, label: t, id: n.id })),
    ...(ac && ac.query.trim() && !exact
      ? [{ kind: "create" as const, label: ac.query.trim() }]
      : []),
  ];

  const completeWith = (label: string) => {
    if (!ac) return;
    const el = ta.current!;
    const v = el.value;
    const pos = el.selectionStart;
    const clean = label.replace(/[[\]|\n]/g, " ").trim();
    const after = v.slice(pos).startsWith("]]") ? v.slice(pos + 2) : v.slice(pos);
    const next = `${v.slice(0, ac.start)}[[${clean}]]${after}`;
    setAc(null);
    apply(next, ac.start + clean.length + 4);
  };

  const choose = async (i: number) => {
    const o = options[i];
    if (!o) return;
    if (o.kind === "note" && o.id) {
      onLinkPicked(o.label.replace(/[[\]|\n]/g, " ").trim(), o.id);
      completeWith(o.label);
    } else {
      // Use the text as typed right now: the option list can lag a keystroke behind.
      const el = ta.current!;
      const live = /\[\[([^[\]\n|]*)$/.exec(el.value.slice(0, el.selectionStart))?.[1]?.trim();
      const label = live || o.label;
      try {
        const created = await onCreateNote(label);
        onLinkPicked(label.replace(/[[\]|\n]/g, " ").trim(), created.id);
        completeWith(label);
        toast.success(`Created “${label}”`);
      } catch (err) {
        toast.error(`Could not create note: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const mod = e.metaKey || e.ctrlKey;
    if (ac && options.length) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setAcIdx((i) => (i + 1) % options.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setAcIdx((i) => (i - 1 + options.length) % options.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        void choose(acIdx);
        return;
      }
    }
    if (offer && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOffer(null);
      return;
    }
    if (ac && e.key === "Escape") {
      e.preventDefault();
      setAc(null);
      return;
    }
    if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && e.key.toLowerCase() === "y") {
      e.preventDefault();
      redo();
      return;
    }
    if (mod && e.key.toLowerCase() === "b") {
      e.preventDefault();
      wrap("**", "**", "bold");
      return;
    }
    if (mod && e.key.toLowerCase() === "i") {
      e.preventDefault();
      wrap("_", "_", "italic");
      return;
    }
    if (mod && e.key.toLowerCase() === "k") {
      e.preventDefault();
      extLink();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !mod && !e.nativeEvent.isComposing) {
      const { s, e: end, v } = sel();
      if (s !== end) return;
      const ls = v.lastIndexOf("\n", s - 1) + 1;
      const line = v.slice(ls, s);
      const m = LIST_RE.exec(line);
      if (!m) return;
      e.preventDefault();
      if (line.trim() === m[2]!.trim()) {
        // empty list item: end the list
        const next = v.slice(0, ls) + v.slice(s);
        apply(next, ls);
        return;
      }
      let prefix = m[1]! + m[2]!;
      if (m[3]) prefix = `${m[1]}${parseInt(m[3], 10) + 1}. `;
      if (m[2]!.startsWith("- [")) prefix = `${m[1]}- [ ] `;
      insertAtCursor(`\n${prefix}`);
    }
  };

  const btn =
    "p-1.5 hover:bg-muted text-muted-foreground hover:text-foreground disabled:opacity-30";
  const h = hist.current;
  const newCount = offer ? offer.titles.filter((t) => !noteByTitle.has(t.toLowerCase())).length : 0;

  return (
    <div className="relative">
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-0.5 border-b border-border bg-background/95 backdrop-blur py-1 mb-3">
        <button type="button" className={btn} onClick={cycleHeading} title="Heading (cycles H1–H3)">
          <Heading size={15} />
        </button>
        <button
          type="button"
          className={btn}
          onClick={() => wrap("**", "**", "bold")}
          title="Bold (Ctrl+B)"
        >
          <Bold size={15} />
        </button>
        <button
          type="button"
          className={btn}
          onClick={() => wrap("_", "_", "italic")}
          title="Italic (Ctrl+I)"
        >
          <Italic size={15} />
        </button>
        <span className="w-px h-4 bg-border mx-1" />
        <button
          type="button"
          className={btn}
          onClick={() => togglePrefix("- ")}
          title="Bullet list"
        >
          <List size={15} />
        </button>
        <button type="button" className={btn} onClick={numbered} title="Numbered list">
          <ListOrdered size={15} />
        </button>
        <button
          type="button"
          className={btn}
          onClick={() => togglePrefix("- [ ] ")}
          title="Checklist"
        >
          <ListChecks size={15} />
        </button>
        <button type="button" className={btn} onClick={() => togglePrefix("> ")} title="Quote">
          <Quote size={15} />
        </button>
        <button type="button" className={btn} onClick={divider} title="Divider">
          <Minus size={15} />
        </button>
        <span className="w-px h-4 bg-border mx-1" />
        <button type="button" className={btn} onClick={extLink} title="External link (Ctrl+K)">
          <Link2 size={15} />
        </button>
        <button
          type="button"
          className={btn}
          onClick={internalLink}
          title="Link a note ([[ ). Select lines first to link each one"
        >
          <Brackets size={15} />
        </button>
        <button
          type="button"
          className={btn}
          onClick={() => fileRef.current?.click()}
          title="Attach image"
        >
          <ImagePlus size={15} />
        </button>
        <span className="w-px h-4 bg-border mx-1" />
        <button
          type="button"
          className={btn}
          onClick={undo}
          disabled={h.idx <= 0}
          title="Undo (Ctrl+Z)"
        >
          <Undo2 size={15} />
        </button>
        <button
          type="button"
          className={btn}
          onClick={redo}
          disabled={h.idx >= h.stack.length - 1}
          title="Redo (Ctrl+Shift+Z)"
        >
          <Redo2 size={15} />
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            void uploadFiles(files);
          }}
        />
        {offer && offer.v === value && (
          <div
            className="flex w-full flex-wrap items-center gap-2 border-t border-border pt-1.5 pb-0.5 text-xs"
            onMouseDown={(e) => e.preventDefault()}
          >
            {offer.into ? (
              <>
                <span className="text-muted-foreground">
                  Move the text into “{offer.into.label}”
                  {offer.into.id === null && " · creates 1 new note"}
                </span>
                <button
                  type="button"
                  disabled={linking}
                  onClick={() => void acceptInto()}
                  className="border border-foreground px-2 py-0.5 hover:bg-muted disabled:opacity-50"
                >
                  {linking ? "Moving…" : "Move into note"}
                </button>
              </>
            ) : oneTitle === null ? (
              <>
                {offer.titles.length > 0 && (
                  <>
                    <span className="text-muted-foreground">
                      {offer.titles.length === 1
                        ? `Link “${offer.titles[0]!.slice(0, 40)}${offer.titles[0]!.length > 40 ? "…" : ""}”`
                        : `Link ${offer.titles.length} lines`}
                      {newCount > 0 &&
                        ` · creates ${newCount} new ${newCount === 1 ? "note" : "notes"}`}
                    </span>
                    <button
                      type="button"
                      disabled={linking}
                      onClick={() => void acceptOffer()}
                      className="border border-foreground px-2 py-0.5 hover:bg-muted disabled:opacity-50"
                    >
                      {linking ? "Linking…" : offer.multi ? "Link each line" : "Make link"}
                    </button>
                  </>
                )}
                {offer.multi && (
                  <button
                    type="button"
                    disabled={linking}
                    onClick={() => setOneTitle(offer.titles[0] ?? "")}
                    className="border border-foreground px-2 py-0.5 hover:bg-muted disabled:opacity-50"
                  >
                    Put in one note
                  </button>
                )}
              </>
            ) : (
              <>
                <input
                  autoFocus
                  value={oneTitle}
                  onChange={(e) => setOneTitle(e.target.value)}
                  onFocus={(e) => e.target.select()}
                  onMouseDown={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void acceptOne();
                    } else if (e.key === "Escape") {
                      e.stopPropagation();
                      setOffer(null);
                      ta.current?.focus();
                    }
                  }}
                  readOnly={linking}
                  aria-label="Title of the note"
                  placeholder="Title of the note"
                  className="min-w-0 flex-1 basis-48 border border-border bg-transparent px-2 py-0.5 outline-none focus:border-foreground"
                />
                <button
                  type="button"
                  disabled={linking || !oneLabel}
                  onClick={() => void acceptOne()}
                  className="border border-foreground px-2 py-0.5 hover:bg-muted disabled:opacity-50"
                >
                  {linking ? "Moving…" : oneTaken ? "Add to note" : "Create note"}
                </button>
                {oneTaken && (
                  <span className="text-muted-foreground">Adds to the end of that note</span>
                )}
              </>
            )}
            <button
              type="button"
              disabled={linking}
              onClick={() => setOffer(null)}
              className="border border-border px-2 py-0.5 text-muted-foreground hover:text-foreground disabled:opacity-50"
            >
              {offer.into ? "Cancel" : "Keep as text"}
            </button>
          </div>
        )}
      </div>
      <textarea
        ref={ta}
        value={value}
        autoFocus={autoFocus}
        readOnly={linking}
        placeholder={placeholder ?? "Write freely. Type [[ to link a note."}
        onChange={(e) => {
          record({ v: e.target.value, s: e.target.selectionStart, e: e.target.selectionEnd }, true);
          onChange(e.target.value);
          const dropped =
            (e.nativeEvent as InputEvent).inputType === "insertFromDrop" ? drag.current : null;
          requestAnimationFrame(() => {
            detectAc();
            if (dropped) offerDropped(dropped);
          });
        }}
        onDragStart={() => {
          const { s, e, v } = sel();
          const text = v.slice(s, e);
          const wholeLines =
            text.includes("\n") ||
            ((s === 0 || v[s - 1] === "\n") && (e === v.length || v[e] === "\n"));
          drag.current = text.trim()
            ? {
                text,
                wholeLines,
                before: { v, s, e },
                hist: { ...hist.current, stack: [...hist.current.stack] },
              }
            : null;
        }}
        onDragEnd={() => {
          drag.current = null;
        }}
        onKeyDown={onKeyDown}
        onClick={detectAc}
        onBlur={() =>
          setTimeout(() => {
            // Toolbar buttons blur the text only briefly; keep the menu they opened.
            if (document.activeElement !== ta.current) setAc(null);
          }, 150)
        }
        onPaste={(e) => {
          const files = Array.from(e.clipboardData.files ?? []);
          if (files.some((f) => f.type.startsWith("image/"))) {
            e.preventDefault();
            void uploadFiles(files);
          }
        }}
        onDrop={(e) => {
          const files = Array.from(e.dataTransfer.files ?? []);
          if (files.some((f) => f.type.startsWith("image/"))) {
            e.preventDefault();
            void uploadFiles(files);
          }
        }}
        spellCheck
        className="w-full resize-none overflow-hidden bg-transparent outline-none text-[15px] leading-7 placeholder:text-muted-foreground/60"
      />
      {ac && options.length > 0 && (
        <div
          className="absolute z-20 w-64 card-flat shadow-md py-1 text-sm"
          style={{ top: ac.top, left: Math.max(0, ac.left) }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {options.map((o, i) => (
            <button
              key={`${o.kind}-${o.id ?? o.label}`}
              type="button"
              className={`block w-full text-left px-3 py-1.5 truncate ${i === acIdx ? "bg-muted" : ""}`}
              onMouseEnter={() => setAcIdx(i)}
              onClick={() => void choose(i)}
            >
              {o.kind === "create" ? (
                <span className="text-muted-foreground">
                  + Create “<span className="text-foreground">{o.label}</span>”
                </span>
              ) : (
                o.label
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
