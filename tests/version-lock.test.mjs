import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./load-ts.mjs";

const { lockedSelectionIds, taskStarted } = await loadTs("src/lib/version-lock.ts");

const selections = [
  { id: "a", work_session_id: "s1", formula_version_id: "v1" },
  { id: "b", work_session_id: "s1", formula_version_id: "v2" },
  { id: "c", work_session_id: "s2", formula_version_id: "v1" },
];
const task = (over) => ({
  id: "t",
  work_session_id: "s1",
  formula_version_id: null,
  status: "NOT_STARTED",
  actual_started_at: null,
  timers: [],
  ...over,
});

test("nothing started → nothing locked (rows keep following the newest version)", () => {
  const locked = lockedSelectionIds({
    selections,
    progress: [{ work_session_formula_version_id: "a", status: "NOT_STARTED" }],
    tasks: [task({ id: "t1" })],
    blocks: [{ work_session_formula_version_id: "a", work_session_task_id: "t1" }],
  });
  assert.deepEqual([...locked], []);
});

test("weighing a line locks that row only", () => {
  const locked = lockedSelectionIds({
    selections,
    progress: [{ work_session_formula_version_id: "b", status: "DONE" }],
    tasks: [],
    blocks: [],
  });
  assert.deepEqual([...locked], ["b"]);
});

test("a started timer on a block's task locks the row", () => {
  const locked = lockedSelectionIds({
    selections,
    progress: [],
    tasks: [task({ id: "t1", timers: [{ id: "x", started_at: "2026-12-14T01:00:00Z" }] })],
    blocks: [{ work_session_formula_version_id: "c", work_session_task_id: "t1" }],
  });
  assert.deepEqual([...locked], ["c"]);
});

test("a started task tied to the same session + version locks the row, not other sessions", () => {
  const locked = lockedSelectionIds({
    selections,
    progress: [],
    tasks: [task({ id: "t2", formula_version_id: "v1", status: "IN_PROGRESS" })],
    blocks: [],
  });
  assert.deepEqual([...locked], ["a"]);
});

test("taskStarted reads status, start time and timers", () => {
  assert.equal(taskStarted(task({ status: "DONE" })), true);
  assert.equal(taskStarted(task({ actual_started_at: "2026-12-14T01:00:00Z" })), true);
  assert.equal(taskStarted(task({ timers: [{ started_at: null }] })), false);
  assert.equal(taskStarted(task({ status: "SKIPPED" })), false);
  assert.equal(taskStarted(task({ timers: null })), false);
});
