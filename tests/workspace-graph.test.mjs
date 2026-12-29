import assert from "node:assert/strict";
import test from "node:test";
import { loadTs } from "./load-ts.mjs";

const G = await loadTs("src/lib/thoughts/graph.ts");
const NOW = Date.parse("2027-01-31T00:00:00Z");
const day = (n) => new Date(NOW - n * 86_400_000).toISOString();
const note = (id, x = {}) => ({
  id,
  title: id,
  note_type: null,
  pinned: false,
  archived: false,
  created_at: day(100),
  updated_at: day(100),
  last_opened_at: null,
  ...x,
});
const board = (id, kind, x = {}) => ({
  id,
  kind,
  title: id,
  created_at: day(100),
  updated_at: day(100),
  last_opened_at: null,
  ...x,
});
const link = (x) => ({
  id: JSON.stringify(x),
  note_id: null,
  board_id: null,
  element_id: null,
  task_id: null,
  ...x,
});

function graph(over = {}) {
  const notes = [
    note("a", { last_opened_at: day(2) }),
    note("b", { note_type: "concept" }),
    note("alone", { updated_at: day(40) }),
    note("old", { archived: true }),
    note("doing", { in_progress: true }),
  ];
  return G.buildGraph({
    index: {
      notes,
      links: [
        {
          id: "ab",
          source_note_id: "a",
          target_note_id: "b",
          relationship_type: "explains",
          description: "",
        },
        {
          id: "gone",
          source_note_id: "a",
          target_note_id: "deleted",
          relationship_type: null,
          description: "",
        },
      ],
      themesOfNote: new Map([["b", ["t-sub"]]]),
      tagsOfNote: new Map([["a", ["tag"]]]),
    },
    boards: [board("mind", "MIND"), board("mood", "MOOD", { pinned: true })],
    links: [
      link({ note_id: "b", board_id: "mind", element_id: "n1" }),
      link({ note_id: "b", board_id: "mind", element_id: "removed" }),
      link({ note_id: "a", task_id: "t-open" }),
      link({ note_id: "a", task_id: "t-deleted" }),
    ],
    boardThemes: [{ board_id: "mind", theme_id: "t-sub" }],
    boardTags: [],
    tasks: new Map([
      ["t-open", { id: "t-open", title: "Open", completed: false }],
      ["t-done", { id: "t-done", title: "Done", completed: true }],
      ["t-other", { id: "t-other", title: "Not linked", completed: false }],
    ]),
    expanded: new Set(),
    elementsOf: (b) =>
      b.id === "mind"
        ? [
            { id: "n1", title: "Node 1", taskIds: ["t-done"] },
            { id: "n2", title: "Node 2", taskIds: ["t-done"] },
          ]
        : [],
    titleOf: (n) => n.title,
    ...over,
  });
}
const show = (g, f = {}) => {
  const r = G.filterGraph(
    g,
    {
      view: "workspace",
      center: null,
      depth: 1,
      themes: null,
      tag: null,
      hiddenKinds: [],
      hiddenTypes: [],
      unlinked: true,
      archived: false,
      recentDays: 14,
      forgottenDays: 60,
      ...f,
    },
    NOW,
  );
  return [...r.items.keys()].sort();
};

test("whole workspace: notes, boards and only the linked tasks", () => {
  const g = graph();
  assert.deepEqual(show(g), [
    "b:mind",
    "b:mood",
    "n:a",
    "n:alone",
    "n:b",
    "n:doing",
    "t:t-done",
    "t:t-open",
  ]);
  assert.equal(g.items.has("t:t-other"), false);
  assert.equal(g.edges.filter((e) => e.a === "n:b" && e.b === "b:mind").length, 1);
});

test("one task on two nodes counts once for the board", () => {
  const b = graph().items.get("b:mind");
  assert.deepEqual([b.tasksTotal, b.tasksOpen], [1, 0]);
});

test("expanding a board moves its links to the node; a removed node falls back to the board", () => {
  const g = graph({ expanded: new Set(["mind"]) });
  const has = (a, b) => g.edges.some((e) => e.a === a && e.b === b);
  assert.ok(has("n:b", "e:mind:n1") && has("n:b", "b:mind") && has("e:mind:n2", "t:t-done"));
  assert.ok(!has("b:mind", "t:t-done"));
  assert.ok(show(g).includes("e:mind:n2"));
  assert.ok(!show(g, { hiddenKinds: ["MIND"] }).some((k) => k.startsWith("e:")));
});

test("views", () => {
  const g = graph();
  assert.deepEqual(show(g, { view: "thoughts" }), ["n:a", "n:alone", "n:b", "n:doing"]);
  assert.deepEqual(show(g, { view: "unlinked" }), ["n:alone", "n:doing"]);
  assert.deepEqual(show(g, { view: "unlinked", unlinked: false }), ["n:alone", "n:doing"]);
  assert.deepEqual(show(g, { view: "recent" }), ["n:a"]);
  assert.deepEqual(show(g, { view: "forgotten" }), ["b:mind", "b:mood", "n:b", "n:doing"]);
  assert.deepEqual(show(g, { view: "forgotten", forgottenDays: 30 }).includes("n:alone"), true);
  assert.deepEqual(show(g, { view: "pinned" }), ["b:mood"]);
  assert.deepEqual(show(g, { archived: true }).includes("n:old"), true);
});

test("in progress needs a mark or an open task, never a recent date", () => {
  const g = graph();
  assert.deepEqual(show(g, { view: "progress" }), ["n:a", "n:doing", "t:t-open"]);
});

test("theme, tag, kind and note type filters", () => {
  const g = graph();
  assert.deepEqual(show(g, { themes: new Set(["t", "t-sub"]) }), ["b:mind", "n:b", "t:t-done"]);
  assert.deepEqual(show(g, { tag: "tag" }), ["n:a", "t:t-open"]);
  assert.deepEqual(show(g, { hiddenKinds: ["TASK", "NOTE"] }), ["b:mind", "b:mood"]);
  assert.deepEqual(show(g, { view: "thoughts", hiddenTypes: ["__none"] }), ["n:b"]);
  assert.ok(!show(g, { unlinked: false }).includes("n:alone"));
});

test("local graph walks step by step; a board brings its open nodes along", () => {
  const g = graph();
  assert.deepEqual(show(g, { center: "n:a" }), ["n:a", "n:b", "t:t-open"]);
  assert.deepEqual(show(g, { center: "n:a", depth: 2 }), ["b:mind", "n:a", "n:b", "t:t-open"]);
  const open = graph({ expanded: new Set(["mind"]) });
  assert.deepEqual(show(open, { center: "b:mind" }), [
    "b:mind",
    "e:mind:n1",
    "e:mind:n2",
    "n:b",
    "t:t-done",
  ]);
});

test("labels never cover each other, and the selected one always shows", () => {
  const box = (key, x, force = false) => ({
    key,
    x,
    y: 10,
    text: "완연당과 연구",
    size: 11,
    force,
  });
  assert.deepEqual(
    [...G.pickLabels([box("1", 100), box("2", 110), box("3", 300)], 400, 200)],
    ["1", "3"],
  );
  assert.deepEqual([...G.pickLabels([box("1", 100), box("2", 110, true)], 400, 200)], ["1", "2"]);
  assert.equal(G.pickLabels([box("1", 100)], 400, 200, [{ x: 100, y: 15 }]).size, 0);
  assert.equal(G.shorten("짧은 제목"), "짧은 제목");
  assert.ok(G.shorten("아주 길어서 그래프에서 다 보이지 않는 노트 제목").endsWith("…"));
});
