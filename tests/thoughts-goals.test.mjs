import { strict as assert } from "node:assert";
import { test } from "node:test";
import { loadTs } from "./load-ts.mjs";

const { summarizeGoalNote } = await loadTs("src/lib/thoughts/goals.ts");

test("each top-level checklist item is a goal; indented items are its steps", () => {
  const s = summarizeGoalNote(
    [
      "# 2027 목표",
      "",
      "> 올해는 **몸**을 먼저 챙기기",
      "",
      "- [x] 운동 등록",
      "- [ ] 주 3회 수영 [[11111111-1111-4111-8111-111111111111|수영장]]",
      "  - [X] 수영복 사기",
      "  - [ ] 강습 신청",
      "1. [ ] 책 12권",
    ].join("\n"),
  );
  assert.equal(s.total, 3);
  assert.deepEqual(
    s.goals.map((g) => [g.text, g.percent, g.steps, g.stepsDone]),
    [
      ["운동 등록", 100, 0, 0],
      ["주 3회 수영 수영장", 50, 2, 1],
      ["책 12권", 0, 0, 0],
    ],
  );
  assert.equal(s.done, 1);
  assert.equal(s.percent, 50);
  assert.equal(s.next, "주 3회 수영 수영장");
  assert.equal(s.summary, "올해는 몸을 먼저 챙기기");
});

test("splits 'goal < How? method' and ignores text after the first task for the summary", () => {
  const s = summarizeGoalNote(
    "- [ ] 잡생각 멈추기. < HOW? 명상수업 참여하기.\n매주 토요일 아침\n- [x] 사진정리",
  );
  assert.equal(s.goals[0].text, "잡생각 멈추기.");
  assert.equal(s.goals[0].how, "HOW? 명상수업 참여하기.");
  assert.equal(s.summary, null);
  assert.equal(s.goals[1].percent, 100);
});

test("a ticked goal is 100% even with open steps", () => {
  const s = summarizeGoalNote("- [x] goal\n  - [ ] step");
  assert.equal(s.goals[0].percent, 100);
});

test("no tasks and no text", () => {
  const s = summarizeGoalNote("");
  assert.equal(s.total, 0);
  assert.equal(s.percent, 0);
  assert.equal(s.next, null);
  assert.equal(s.summary, null);
});

test("ignores checkboxes inside code fences and bare URLs as summary", () => {
  const s = summarizeGoalNote("https://example.com\n```\n- [ ] not a task\n```\n- [ ] task");
  assert.equal(s.total, 1);
  assert.equal(s.next, "task");
  assert.equal(s.summary, null);
});
