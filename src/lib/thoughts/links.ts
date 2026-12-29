/**
 * Thought Library — [[wiki link]] handling.
 *
 * Links are stored by note ID so renaming a note never breaks them:
 *   stored text:  [[<uuid>]]  or  [[<uuid>|alias]]
 *   editor text:  [[Title]]   or  [[Title|alias]]
 * The editor converts between the two forms on load/save. A [[Title]] that
 * matches no note stays as plain text in storage and is shown as an
 * "unresolved" link that can create the note on click.
 *
 * Pure functions only (no imports) so they run under `node --test`.
 */

export const WIKI_RE = /\[\[([^[\]\n]+?)\]\]/g;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(s: string): boolean {
  return UUID_RE.test(s.trim());
}

export interface LinkableNote {
  id: string;
  title: string;
  content?: string;
  excerpt?: string;
}

/** Title used in lists, links and the graph; untitled notes use their first line. */
export function displayTitle(note: LinkableNote | undefined | null): string {
  if (!note) return "Missing note";
  const t = note.title.trim();
  if (t) return t;
  const first = (note.content ?? note.excerpt ?? "")
    .split("\n")
    .map((l) =>
      l
        .replace(/^[#>\-*\s]+|\[[ x]\]\s*/gi, "")
        .replace(WIKI_RE, "$1")
        .trim(),
    )
    .find((l) => l.length > 0);
  if (!first) return "Untitled";
  return first.length > 60 ? `${first.slice(0, 60)}…` : first;
}

/** Characters that would break [[...]] parsing are replaced in link labels. */
export function safeLabel(s: string): string {
  return s.replace(/[[\]|\n]/g, " ").trim() || "Untitled";
}

function splitInner(inner: string): { target: string; alias: string | null } {
  const i = inner.indexOf("|");
  if (i === -1) return { target: inner.trim(), alias: null };
  return { target: inner.slice(0, i).trim(), alias: inner.slice(i + 1).trim() || null };
}

/** Stored → editor. Fills `titleMap` (lower-case label → id) for the reverse step. */
export function toEditorText(
  stored: string,
  notesById: Map<string, LinkableNote>,
  titleMap: Map<string, string>,
): string {
  return stored.replace(WIKI_RE, (whole, inner: string) => {
    const { target, alias } = splitInner(inner);
    if (!isUuid(target)) return whole;
    const note = notesById.get(target);
    if (!note) return whole; // deleted note: keep the id so it never re-resolves to another note
    const label = safeLabel(displayTitle(note));
    titleMap.set(label.toLowerCase(), note.id);
    return alias ? `[[${label}|${alias}]]` : `[[${label}]]`;
  });
}

/** Editor → stored. Unknown titles are left as written. */
export function toStoredText(
  editor: string,
  notes: LinkableNote[],
  titleMap: Map<string, string>,
): string {
  const byId = new Map(notes.map((n) => [n.id, n]));
  const byTitle = new Map<string, string>();
  for (const n of notes) {
    const k = safeLabel(displayTitle(n)).toLowerCase();
    if (!byTitle.has(k)) byTitle.set(k, n.id);
    const raw = n.title.trim().toLowerCase();
    if (raw && !byTitle.has(raw)) byTitle.set(raw, n.id);
  }
  return editor.replace(WIKI_RE, (whole, inner: string) => {
    const { target, alias } = splitInner(inner);
    if (isUuid(target)) return whole;
    const key = target.toLowerCase();
    const mapped = titleMap.get(key);
    const id = mapped && byId.has(mapped) ? mapped : byTitle.get(key);
    if (!id) return whole;
    return alias ? `[[${id}|${alias}]]` : `[[${id}]]`;
  });
}

/** IDs of notes linked from stored text, in order of first appearance. */
export function extractLinkIds(stored: string): string[] {
  const out: string[] = [];
  for (const m of stored.matchAll(WIKI_RE)) {
    const { target } = splitInner(m[1]!);
    if (isUuid(target) && !out.includes(target.toLowerCase())) out.push(target.toLowerCase());
  }
  return out;
}

/** Titles of [[links]] that match no note (stored form). */
export function extractUnresolved(stored: string): string[] {
  const out: string[] = [];
  for (const m of stored.matchAll(WIKI_RE)) {
    const { target } = splitInner(m[1]!);
    if (!isUuid(target) && !out.includes(target)) out.push(target);
  }
  return out;
}

export const NOTE_HREF = "thought-note:";
export const NEW_NOTE_HREF = "thought-new:";
export const IMAGE_SCHEME = "thought-image:";

/** Stored → markdown for read mode: wiki links become markdown links with custom schemes. */
export function toViewMarkdown(stored: string, notesById: Map<string, LinkableNote>): string {
  return stored.replace(WIKI_RE, (_whole, inner: string) => {
    const { target, alias } = splitInner(inner);
    if (isUuid(target)) {
      const note = notesById.get(target.toLowerCase()) ?? notesById.get(target);
      const label = alias ?? (note ? displayTitle(note) : "Missing note");
      return `[${escapeMd(label)}](${NOTE_HREF}${target})`;
    }
    return `[${escapeMd(alias ?? target)}](${NEW_NOTE_HREF}${encodeURIComponent(target)})`;
  });
}

function escapeMd(s: string): string {
  return s.replace(/([[\]\\])/g, "\\$1");
}

/** The line of stored text around the first link to `id` (for backlink context). */
export function linkContext(
  stored: string,
  id: string,
  notesById: Map<string, LinkableNote>,
): string | null {
  const lines = stored.split("\n");
  const needle = id.toLowerCase();
  const line = lines.find((l) => l.toLowerCase().includes(`[[${needle}`));
  if (!line) return null;
  return line
    .replace(WIKI_RE, (_w, inner: string) => {
      const { target, alias } = splitInner(inner);
      if (alias) return alias;
      return isUuid(target) ? displayTitle(notesById.get(target)) : target;
    })
    .replace(/^[#>\-*\s]+/, "")
    .trim();
}

/** Toggle the GFM task checkbox ("- [ ]" / "- [x]") on a 1-based line. */
export function toggleCheckboxAtLine(text: string, line: number): string {
  const lines = text.split("\n");
  const l = lines[line - 1];
  if (l === undefined) return text;
  lines[line - 1] = l.replace(
    /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+)\[( |x|X)\]/,
    (_w, pre: string, mark: string) => `${pre}[${mark === " " ? "x" : " "}]`,
  );
  return lines.join("\n");
}

const LINE_PREFIX_RE = /^(\s*(?:(?:>|#{1,6}|[-*+](?: \[[ xX]\])?|\d+[.)])\s+)*)(.*)$/;

/** Split a line into its markdown prefix and the note title it would link to, or null to skip it. */
export function lineToTitle(line: string): { prefix: string; title: string } | null {
  if (/\[\[|\]\(|https?:\/\//.test(line) || /^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) return null;
  const m = LINE_PREFIX_RE.exec(line);
  if (!m) return null;
  const title = m[2]!
    .replace(/\*\*|`/g, "")
    .replace(/[[\]|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return title ? { prefix: m[1]!, title } : null;
}

/** Unique titles (first spelling wins) that `linkLines` would link in this block. */
export function linkableTitles(block: string): string[] {
  const out = new Map<string, string>();
  for (const line of block.split("\n")) {
    const t = lineToTitle(line)?.title;
    if (t && !out.has(t.toLowerCase())) out.set(t.toLowerCase(), t);
  }
  return [...out.values()];
}

/** Turn each line into `[[label]]`; titles missing from `labels` (lower-case keys) stay as text. */
export function linkLines(block: string, labels: Map<string, string>): string {
  return block
    .split("\n")
    .map((line) => {
      const p = lineToTitle(line);
      const label = p && labels.get(p.title.toLowerCase());
      return p && label ? `${p.prefix}[[${label}]]` : line;
    })
    .join("\n");
}

/** Target of the [[link]] that position `pos` falls inside, or null. */
export function linkTargetAt(text: string, pos: number): string | null {
  for (const m of text.matchAll(WIKI_RE)) {
    if (m.index < pos && pos < m.index + m[0].length) return splitInner(m[1]!).target;
  }
  return null;
}

/** Storage paths of the images used in a note's text. */
export function noteImagePaths(content: string): string[] {
  return [
    ...new Set([...content.matchAll(/!\[[^\]]*\]\(thought-image:([^)\s]+)\)/g)].map((m) => m[1]!)),
  ];
}
