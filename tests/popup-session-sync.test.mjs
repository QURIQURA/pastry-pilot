import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadTs } from "./load-ts.mjs";
const { readPopupSessionSync, describePopupSessionSync, popupItemRemoveMessage } =
  await loadTs("src/lib/popup.ts");

test("session sync summary reads the server result defensively (#114)", () => {
  assert.deepEqual(readPopupSessionSync(null), { deleted: [], kept: [], planner_task_ids: [] });
  const sync = readPopupSessionSync({
    deleted: [{ session_id: "a", item_label: "Tart" }, { bad: 1 }],
    kept: [{ session_id: "b", item_label: "Chiffon" }],
    planner_task_ids: ["t1", 2],
  });
  assert.equal(sync.deleted.length, 1);
  assert.deepEqual(sync.planner_task_ids, ["t1"]);
  const text = describePopupSessionSync(sync);
  assert.match(text, /삭제 \(Tart\)/);
  assert.match(text, /보존 \(Chiffon\)/);
  assert.equal(describePopupSessionSync(readPopupSessionSync({})), null);
});

test("remove confirmation says whether the session is deleted or kept (#114)", () => {
  assert.match(popupItemRemoveMessage(true, false), /함께 삭제/);
  assert.match(popupItemRemoveMessage(true, true), /보존/);
  // Unknown (check failed) never promises a delete.
  assert.match(popupItemRemoveMessage(true, null), /보존/);
});

test("removing a pop-up item never deletes a session with recorded work (#114 SQL contract)", () => {
  const sql = readFileSync(
    new URL(
      "../supabase/migrations/20261215010000_popup_session_two_way_sync.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const save = sql.slice(sql.indexOf("create or replace function public.save_popup_order("));
  const keep = save.indexOf("if public.work_session_has_recorded_work(sid) then");
  const del = save.indexOf("delete from public.work_sessions where id=sid");
  assert.ok(keep > 0 && del > keep, "delete must sit in the no-recorded-work branch");
  assert.match(sql, /after delete on public\.work_sessions/);
});
