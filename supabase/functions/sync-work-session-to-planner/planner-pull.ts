// Planner → PILOT 완료 가져오기 규칙 (pastry-pilot#107). 순수 함수만 — edge function과 node 테스트가 같이 쓴다.
//
// - Planner에서 체크된 생산 블록 TASK → 그 블록의 work_session_tasks를 DONE으로.
//   시작/종료가 비어 있으면 블록 계획 시각으로 채운다(src/lib/complete-blocks.ts와 같은 규칙).
//   이미 시작한 작업(타이머를 누른 작업)은 Planner 체크 시각을 종료로 쓴다.
// - Planner에서 체크된 데일리 태스크 TASK → daily_tasks.completed_at을 Planner 체크 시각으로.
// - 되돌리지 않는다: Planner 체크 해제, 이미 DONE인 작업, 이미 완료된 데일리 태스크는 건드리지 않는다.
// - 닫힌 오더(COMPLETED/CANCELLED/REJECTED)의 작업은 가져오지 않는다. 오더 완료 때 PILOT이 그 프로젝트
//   TASK를 일괄 체크하므로(closeOrderProject), 그건 실제 작업 기록이 아니다.

export const CLOSED_ORDER_STATUSES = ["COMPLETED", "CANCELLED", "REJECTED"];

/** Australia/Sydney 기준 날짜+시각(HH:mm[:ss])을 ISO(UTC)로. 시각이 없으면 null. */
export function sydneyIso(date: string, time: string | null | undefined): string | null {
  if (!date || !time) return null;
  const naive = Date.parse(`${date}T${time.slice(0, 5)}:00Z`);
  if (Number.isNaN(naive)) return null;
  const offsetAt = (ms: number) => {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone: "Australia/Sydney",
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
        .formatToParts(new Date(ms))
        .map((p) => [p.type, p.value]),
    );
    const asUtc = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
    );
    return asUtc - ms;
  };
  // 두 번 맞춰서 DST 경계에서도 그 시각의 오프셋을 쓴다.
  let utc = naive - offsetAt(naive);
  utc = naive - offsetAt(utc);
  return new Date(utc).toISOString();
}

export type BlockCandidate = {
  planner_task_id: string;
  work_session_task_id: string;
  block_date: string;
  start_time: string | null;
  end_time: string | null;
  status: string | null;
  actual_started_at: string | null;
  completed_at: string | null;
  /** 이 작업의 오더(또는 팝업)가 닫혔으면 true */
  closed: boolean;
};

export type BlockCompletion = {
  work_session_task_id: string;
  actual_started_at: string | null;
  completed_at: string;
};

/** plannerDone: Planner에서 체크된 TASK id → completed_at */
export function planBlockCompletions(
  candidates: BlockCandidate[],
  plannerDone: Map<string, string | null>,
  now: string = new Date().toISOString(),
): BlockCompletion[] {
  const out = new Map<string, BlockCompletion>();
  for (const c of candidates) {
    if (c.closed || c.status === "DONE") continue;
    if (!plannerDone.has(c.planner_task_id)) continue;
    if (out.has(c.work_session_task_id)) continue;
    const checkedAt = plannerDone.get(c.planner_task_id) ?? now;
    const start = c.actual_started_at ?? sydneyIso(c.block_date, c.start_time);
    let end =
      c.completed_at ??
      (c.actual_started_at
        ? checkedAt
        : (sydneyIso(c.block_date, c.end_time) ?? start ?? checkedAt));
    if (start && Date.parse(end) < Date.parse(start)) end = checkedAt;
    out.set(c.work_session_task_id, {
      work_session_task_id: c.work_session_task_id,
      actual_started_at: start,
      completed_at: end,
    });
  }
  return [...out.values()];
}

export type DailyCandidate = {
  id: string;
  planner_task_id: string;
  completed_at: string | null;
  closed: boolean;
};

export function planDailyCompletions(
  rows: DailyCandidate[],
  plannerDone: Map<string, string | null>,
  now: string = new Date().toISOString(),
): { id: string; completed_at: string }[] {
  return rows
    .filter((r) => !r.closed && !r.completed_at && plannerDone.has(r.planner_task_id))
    .map((r) => ({ id: r.id, completed_at: plannerDone.get(r.planner_task_id) ?? now }));
}

/**
 * 데일리 태스크를 Planner로 보낼 때의 완료 필드.
 * - PILOT 완료 → Planner 체크
 * - PILOT에서 명시적으로 해제(explicitUncheck) → Planner 해제
 * - 그 외(시간·이름만 바꾼 재동기화)는 Planner 체크를 건드리지 않는다 — 아직 못 가져온 Planner 체크를
 *   지우지 않기 위해서. 대신 Planner가 체크돼 있으면 pullFromPlanner로 PILOT에 가져온다.
 */
export function dailyCompletionSync(
  pilotCompletedAt: string | null,
  explicitUncheck: boolean,
  planner: { completed: boolean; completed_at: string | null } | null,
): {
  plannerPatch: { completed: boolean; completed_at: string | null } | null;
  pullFromPlanner: string | null;
} {
  if (pilotCompletedAt) {
    return {
      plannerPatch: planner?.completed ? null : { completed: true, completed_at: pilotCompletedAt },
      pullFromPlanner: null,
    };
  }
  if (explicitUncheck) {
    return {
      plannerPatch: planner?.completed ? { completed: false, completed_at: null } : null,
      pullFromPlanner: null,
    };
  }
  if (planner?.completed) {
    return {
      plannerPatch: null,
      pullFromPlanner: planner.completed_at ?? new Date().toISOString(),
    };
  }
  return { plannerPatch: null, pullFromPlanner: null };
}
