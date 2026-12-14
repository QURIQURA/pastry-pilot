/**
 * 생산이 시작된 컴포넌트 행의 레시피 버전 잠금 — 2026-12-14 사용자 확정.
 * 레시피는 평소 "버전 번호가 가장 높은 것"을 자동으로 따라가지만(follow-latest-versions),
 * 계량을 시작했거나 작업 타이머/작업 상태가 시작된 행은 그 버전에 고정한다.
 * 계량 도중 레시피를 고쳐도 진행 중인 생산의 숫자가 바뀌지 않게 하려는 것.
 * DB 컬럼을 새로 쓰지 않고 이미 있는 기록(계량 진행, 작업 상태·타이머)만 보고 판단한다.
 */

export interface LockSelection {
  id: string;
  work_session_id: string;
  formula_version_id: string;
}

export interface LockProgress {
  work_session_formula_version_id: string;
  status: string;
}

export interface LockTask {
  id: string;
  work_session_id: string;
  formula_version_id: string | null;
  status: string;
  actual_started_at: string | null;
  timers: unknown;
}

export interface LockBlock {
  work_session_formula_version_id: string;
  work_session_task_id: string | null;
}

/** 작업(TASK)이 시작됐는지 — 상태가 진행/완료이거나, 시작 시각이 있거나, 타이머 하나라도 시작됐으면 시작. */
export function taskStarted(task: Pick<LockTask, "status" | "actual_started_at" | "timers">) {
  if (task.status === "IN_PROGRESS" || task.status === "DONE") return true;
  if (task.actual_started_at) return true;
  if (!Array.isArray(task.timers)) return false;
  return task.timers.some(
    (t) =>
      typeof t === "object" &&
      t !== null &&
      typeof (t as Record<string, unknown>)["started_at"] === "string",
  );
}

/**
 * 생산이 시작돼 버전을 바꾸면 안 되는 컴포넌트 행 id 목록.
 *  1) 그 행의 계량 줄 중 하나라도 NOT_STARTED가 아님(DONE/SHORTAGE/SKIPPED)
 *  2) 그 행의 시간 블록에 연결된 작업이 시작됨
 *  3) 같은 세션에서 같은 배합 버전에 묶인 작업이 시작됨
 */
export function lockedSelectionIds(input: {
  selections: LockSelection[];
  progress: LockProgress[];
  tasks: LockTask[];
  blocks: LockBlock[];
}): Set<string> {
  const locked = new Set<string>();
  const ids = new Set(input.selections.map((s) => s.id));

  for (const p of input.progress)
    if (p.status !== "NOT_STARTED" && ids.has(p.work_session_formula_version_id))
      locked.add(p.work_session_formula_version_id);

  const started = new Map(input.tasks.map((t) => [t.id, taskStarted(t)]));
  for (const b of input.blocks)
    if (
      b.work_session_task_id &&
      started.get(b.work_session_task_id) &&
      ids.has(b.work_session_formula_version_id)
    )
      locked.add(b.work_session_formula_version_id);

  const startedByVersion = new Set(
    input.tasks
      .filter((t) => t.formula_version_id && taskStarted(t))
      .map((t) => `${t.work_session_id}:${t.formula_version_id}`),
  );
  for (const s of input.selections)
    if (startedByVersion.has(`${s.work_session_id}:${s.formula_version_id}`)) locked.add(s.id);

  return locked;
}
