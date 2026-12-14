import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./load-ts.mjs";

// pastry-pilot#107 — Planner 완료 → PILOT 규칙
const lib = await loadTs("supabase/functions/sync-work-session-to-planner/planner-pull.ts");

const block = (over = {}) => ({
  planner_task_id: "p1",
  work_session_task_id: "w1",
  block_date: "2026-12-10",
  start_time: "09:00:00",
  end_time: "10:30:00",
  status: "NOT_STARTED",
  actual_started_at: null,
  completed_at: null,
  closed: false,
  ...over,
});
const checked = new Map([["p1", "2026-12-10T05:00:00.000Z"]]);

test("sydneyIso converts Sydney wall time (AEDT, UTC+11) to UTC", () => {
  assert.equal(lib.sydneyIso("2026-12-10", "09:00:00"), "2026-12-09T22:00:00.000Z");
  // AEST winter, UTC+10
  assert.equal(lib.sydneyIso("2026-07-01", "09:00"), "2026-06-30T23:00:00.000Z");
  assert.equal(lib.sydneyIso("2026-12-10", null), null);
});

test("Planner-checked block becomes DONE with planned times", () => {
  assert.deepEqual(lib.planBlockCompletions([block()], checked), [
    {
      work_session_task_id: "w1",
      actual_started_at: "2026-12-09T22:00:00.000Z",
      completed_at: "2026-12-09T23:30:00.000Z",
    },
  ]);
});

test("recorded times are kept; started task ends at the Planner check time", () => {
  const [kept] = lib.planBlockCompletions(
    [
      block({
        actual_started_at: "2026-12-09T22:10:00.000Z",
        completed_at: "2026-12-09T23:00:00.000Z",
      }),
    ],
    checked,
  );
  assert.equal(kept.actual_started_at, "2026-12-09T22:10:00.000Z");
  assert.equal(kept.completed_at, "2026-12-09T23:00:00.000Z");
  const [running] = lib.planBlockCompletions(
    [block({ status: "IN_PROGRESS", actual_started_at: "2026-12-10T03:00:00.000Z" })],
    checked,
  );
  assert.equal(running.completed_at, "2026-12-10T05:00:00.000Z");
});

test("skips DONE, unchecked, closed-order tasks and dedupes split blocks", () => {
  assert.deepEqual(lib.planBlockCompletions([block({ status: "DONE" })], checked), []);
  assert.deepEqual(lib.planBlockCompletions([block({ planner_task_id: "p2" })], checked), []);
  assert.deepEqual(lib.planBlockCompletions([block({ closed: true })], checked), []);
  const both = new Map([...checked, ["p2", null]]);
  assert.equal(
    lib.planBlockCompletions([block(), block({ planner_task_id: "p2" })], both).length,
    1,
  );
});

test("daily tasks take the Planner check time, never reopen or touch closed orders", () => {
  const rows = [
    { id: "d1", planner_task_id: "p1", completed_at: null, closed: false },
    { id: "d2", planner_task_id: "p1", completed_at: "2026-12-01T00:00:00.000Z", closed: false },
    { id: "d3", planner_task_id: "p1", completed_at: null, closed: true },
    { id: "d4", planner_task_id: "p9", completed_at: null, closed: false },
  ];
  assert.deepEqual(lib.planDailyCompletions(rows, checked), [
    { id: "d1", completed_at: "2026-12-10T05:00:00.000Z" },
  ]);
});

test("daily sync: PILOT check pushes, explicit uncheck clears, plain re-sync pulls", () => {
  const off = { completed: false, completed_at: null };
  const on = { completed: true, completed_at: "2026-12-10T05:00:00.000Z" };
  assert.deepEqual(lib.dailyCompletionSync("2026-12-10T01:00:00.000Z", false, off), {
    plannerPatch: { completed: true, completed_at: "2026-12-10T01:00:00.000Z" },
    pullFromPlanner: null,
  });
  assert.deepEqual(lib.dailyCompletionSync(null, true, on), {
    plannerPatch: { completed: false, completed_at: null },
    pullFromPlanner: null,
  });
  // a time edit must not wipe a Planner check that has not been pulled yet
  assert.deepEqual(lib.dailyCompletionSync(null, false, on), {
    plannerPatch: null,
    pullFromPlanner: "2026-12-10T05:00:00.000Z",
  });
  assert.deepEqual(lib.dailyCompletionSync(null, false, off), {
    plannerPatch: null,
    pullFromPlanner: null,
  });
  // new Planner task (none yet) with PILOT already done
  assert.deepEqual(lib.dailyCompletionSync("2026-12-10T01:00:00.000Z", false, null).plannerPatch, {
    completed: true,
    completed_at: "2026-12-10T01:00:00.000Z",
  });
});
