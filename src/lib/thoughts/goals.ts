/**
 * Thought Library — goal rollup for linked notes.
 *
 * A note that links to other notes with checklists ("- [ ] ...") shows one
 * collapsible box per linked note, with a progress bar per goal. Everything
 * here is derived from the linked note's stored text; nothing is written back.
 *
 * A goal is a top-level checklist item. Indented checklist items under it are
 * its steps and decide its progress; without steps the goal is 0% or 100%.
 * "Goal < How? method" splits into the goal text and a "how" line.
 *
 * Pure functions only (no imports) so they run under `node --test`.
 */

const TASK_RE = /^(\s*)(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[( |x|X)\]\s*(.*)$/;
const LINK_RE = /\[\[([^[\]\n]+?)\]\]/g;

export interface Goal {
  text: string;
  /** Text after "<" (e.g. "How? 명상수업 참여하기"), or null. */
  how: string | null;
  /** The goal's own checkbox is ticked. */
  checked: boolean;
  /** Steps (indented checklist items) under this goal. */
  steps: number;
  stepsDone: number;
  /** 0–100. From steps when there are any, else 0 or 100 from the goal's own box. */
  percent: number;
}

export interface GoalSummary {
  /** Number of goals (top-level checklist items). */
  total: number;
  /** Goals that are complete (100%). */
  done: number;
  /** Average of goal percentages, rounded. 0 when there are no goals. */
  percent: number;
  goals: Goal[];
  /** Text of the first goal that is not complete, or null when all are done. */
  next: string | null;
  /** First plain-text line above the first checklist item, or null. */
  summary: string | null;
}

/** Plain text of a markdown line: wiki links show their alias, emphasis marks dropped. */
function plain(s: string): string {
  return s
    .replace(LINK_RE, (_w, inner: string) => {
      const i = inner.indexOf("|");
      return i === -1 ? "" : inner.slice(i + 1).trim();
    })
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|~~|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function indentWidth(ws: string): number {
  return ws.replace(/\t/g, "    ").length;
}

function splitHow(text: string): { text: string; how: string | null } {
  const i = text.indexOf(" < ");
  if (i === -1) return { text, how: null };
  const how = text.slice(i + 3).trim();
  return { text: text.slice(0, i).trim() || text, how: how || null };
}

function finish(g: Goal): Goal {
  g.percent = g.steps ? Math.round((g.stepsDone / g.steps) * 100) : g.checked ? 100 : 0;
  if (g.checked) g.percent = 100;
  return g;
}

export function summarizeGoalNote(content: string): GoalSummary {
  const goals: Goal[] = [];
  let current: Goal | null = null;
  let baseIndent = -1;
  let summary: string | null = null;
  let seenTask = false;
  let inFence = false;
  for (const raw of content.split("\n")) {
    if (/^\s*(```|~~~)/.test(raw)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = raw.match(TASK_RE);
    if (m) {
      seenTask = true;
      const indent = indentWidth(m[1]!);
      const checked = m[2] !== " ";
      if (baseIndent === -1) baseIndent = indent;
      if (current && indent > baseIndent) {
        current.steps += 1;
        if (checked) current.stepsDone += 1;
        continue;
      }
      if (indent < baseIndent) baseIndent = indent;
      const { text, how } = splitHow(plain(m[3]!));
      current = { text: text || "Untitled goal", how, checked, steps: 0, stepsDone: 0, percent: 0 };
      goals.push(current);
      continue;
    }
    if (seenTask || summary !== null) continue;
    const line = raw.trim();
    if (!line || /^#{1,6}\s/.test(line) || /^(-{3,}|\*{3,}|_{3,})$/.test(line)) continue;
    if (/^(?:[-*+]|\d+[.)])\s/.test(line)) continue;
    const text = plain(line.replace(/^(?:>\s*)+/, ""));
    if (!text || /^https?:\/\/\S+$/.test(text)) continue;
    summary = text.length > 90 ? `${text.slice(0, 90)}…` : text;
  }
  goals.forEach(finish);
  const total = goals.length;
  const done = goals.filter((g) => g.percent === 100).length;
  const next = goals.find((g) => g.percent < 100)?.text ?? null;
  return {
    total,
    done,
    percent: total ? Math.round(goals.reduce((a, g) => a + g.percent, 0) / total) : 0,
    goals,
    next,
    summary,
  };
}
