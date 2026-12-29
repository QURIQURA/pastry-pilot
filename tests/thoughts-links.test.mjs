import { strict as assert } from "node:assert";
import { test } from "node:test";
import { loadTs } from "./load-ts.mjs";

const {
  displayTitle,
  toEditorText,
  toStoredText,
  extractLinkIds,
  extractUnresolved,
  toViewMarkdown,
  linkContext,
  toggleCheckboxAtLine,
  linkableTitles,
  linkLines,
  linkTargetAt,
} = await loadTs("src/lib/thoughts/links.ts");

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const notes = [
  { id: A, title: "Identity", content: "" },
  { id: B, title: "", content: "# first line here\nmore" },
  { id: C, title: "Rights", content: "" },
];
const byId = new Map(notes.map((n) => [n.id, n]));

test("displayTitle falls back to first content line", () => {
  assert.equal(displayTitle(notes[0]), "Identity");
  assert.equal(displayTitle(notes[1]), "first line here");
  assert.equal(displayTitle({ id: "x", title: "", content: "" }), "Untitled");
});

test("round trip keeps ids and resolves typed titles", () => {
  const stored = `see [[${A}]] and [[${B}|alias]] and [[Unknown]]`;
  const map = new Map();
  const ed = toEditorText(stored, byId, map);
  assert.equal(ed, "see [[Identity]] and [[first line here|alias]] and [[Unknown]]");
  const back = toStoredText(ed + " plus [[rights]]", notes, map);
  assert.equal(back, `see [[${A}]] and [[${B}|alias]] and [[Unknown]] plus [[${C}]]`);
  assert.deepEqual(extractLinkIds(back), [A, B, C]);
  assert.deepEqual(extractUnresolved(back), ["Unknown"]);
});

test("rename keeps link: stored id renders new title", () => {
  const stored = `x [[${A}]]`;
  const renamed = new Map(byId);
  renamed.set(A, { id: A, title: "Identity v2", content: "" });
  assert.equal(toEditorText(stored, renamed, new Map()), "x [[Identity v2]]");
  assert.equal(toViewMarkdown(stored, renamed), `x [Identity v2](thought-note:${A})`);
});

test("session title map wins over duplicate titles", () => {
  const dup = [...notes, { id: C.replace("3333", "4444"), title: "Identity", content: "" }];
  const map = new Map([["identity", dup[3].id]]);
  assert.equal(toStoredText("[[Identity]]", dup, map), `[[${dup[3].id}]]`);
});

test("deleted note id stays as id", () => {
  const gone = "99999999-9999-4999-8999-999999999999";
  assert.equal(toEditorText(`[[${gone}]]`, byId, new Map()), `[[${gone}]]`);
});

test("unresolved view link and context", () => {
  assert.equal(toViewMarkdown("[[New idea]]", byId), "[New idea](thought-new:New%20idea)");
  assert.equal(linkContext(`a\n- because [[${A}]] matters`, A, byId), "because Identity matters");
});

test("toggle nth checkbox", () => {
  const t = "- [ ] a\n- [x] b\n1. [ ] c";
  assert.equal(toggleCheckboxAtLine(t, 2), "- [ ] a\n- [ ] b\n1. [ ] c");
  assert.equal(toggleCheckboxAtLine(t, 3), "- [ ] a\n- [x] b\n1. [x] c");
  assert.equal(toggleCheckboxAtLine("plain", 1), "plain");
});

test("lines become links, keeping list markers and skipping links, images and dividers", () => {
  const block = "- [ ] Rights\n\n# New   idea\nnew idea\n---\n[[Identity]]\n![x](thought-image:a)";
  assert.deepEqual(linkableTitles(block), ["Rights", "New idea"]);
  const labels = new Map([
    ["rights", "Rights"],
    ["new idea", "New idea"],
  ]);
  assert.equal(
    linkLines(block, labels),
    "- [ ] [[Rights]]\n\n# [[New idea]]\n[[New idea]]\n---\n[[Identity]]\n![x](thought-image:a)",
  );
  assert.equal(linkLines("Rights\nOther", new Map([["rights", "Rights"]])), "[[Rights]]\nOther");
});

test("a position inside a link gives its target, the edges do not", () => {
  const t = "a [[Rights|r]] b";
  assert.equal(linkTargetAt(t, 3), "Rights");
  assert.equal(linkTargetAt(t, 13), "Rights");
  assert.equal(linkTargetAt(t, 2), null);
  assert.equal(linkTargetAt(t, 14), null);
});
