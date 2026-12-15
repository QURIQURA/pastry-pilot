/**
 * PRODUCTION WORKFLOW TIMELINE — Work Session Task 도메인 헬퍼
 *
 * 절대 규칙:
 * - "계획(planned_start_at/planned_end_at)" 개념은 폐기했다(2026-09-23) — 시간을 미리 정하지
 *   않아도 TASK를 만들 수 있고, 작업 순서는 sort_order(위/아래 재정렬)로 미리 그려본다.
 *   타임라인은 오직 실제 시작/완료 시각(actual_started_at/completed_at)만 기준으로 그린다.
 * - duration은 저장하지 않는다 — 항상 completed_at - actual_started_at으로 계산한다.
 * - Time gap(대기 시간)은 별도 엔티티가 아니다 — 두 Task 사이의 빈 타임라인 공간일 뿐이다.
 * - 자동 scheduling / dependency 엔진은 여기 없다 — predecessor_task_id는 순서 표시용 데이터일 뿐이다.
 */
import type { Tables } from "@/integrations/supabase/types";
import { localDateTimeToISO, toLocalDateString } from "@/lib/datetime";

export type WorkSessionTask = Tables<"work_session_tasks">;

export const TASK_STATUSES = ["NOT_STARTED", "IN_PROGRESS", "DONE", "SKIPPED"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_STATUS_ICON: Record<TaskStatus, string> = {
  NOT_STARTED: "○",
  IN_PROGRESS: "●",
  DONE: "☑",
  SKIPPED: "⊘",
};

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  NOT_STARTED: "NOT STARTED",
  IN_PROGRESS: "IN PROGRESS",
  DONE: "DONE",
  SKIPPED: "SKIPPED",
};

/** UI 빠른 선택용 제안일 뿐 — DB enum 아님, 사용자가 자유 입력 가능 */
export const TASK_TYPE_SUGGESTIONS = [
  "Mix",
  "Cook",
  "Bake",
  "Cool",
  "Chill",
  "Rest",
  "Freeze",
  "Prepare",
  "Assemble",
  "Finish",
  "Pack",
];

/**
 * 관찰값(observation_status/observation_height_*_mm) 입력칸을 보여줄 TASK TYPE 목록(2026-09-23).
 * 지금은 BAKE 하나뿐이지만, 나중에 다른 TASK TYPE도 관찰값을 기록하고 싶어질 수 있어 Set으로 두고
 * 여기에 소문자로 추가만 하면 되도록 설계했다 — 필드 자체(상태/시작·중간·종료 높이)는 공통.
 */
export const OBSERVATION_TASK_TYPES = new Set(["bake"]);

/**
 * overrides는 SETTINGS에서 사용자가 TASK TYPE별로 직접 켠/끈 "관찰값 입력칸 보이기" 값
 * (task_type_definitions.has_observation_fields, 2026-09-30)이다 — 값이 있으면 그걸 그대로
 * 따르고, 그 TASK TYPE에 대해 아직 한 번도 설정한 적이 없으면(overrides에 키 자체가 없으면)
 * 기존 하드코딩 기본값(OBSERVATION_TASK_TYPES)으로 대체한다.
 */
export function hasObservationFields(
  taskType: string | null | undefined,
  overrides?: Record<string, boolean>,
): boolean {
  if (!taskType) return false;
  const key = taskType.trim().toLowerCase();
  if (overrides && key in overrides) return overrides[key]!;
  return OBSERVATION_TASK_TYPES.has(key);
}

/**
 * TIMER/WAIT류 TASK TYPE 목록(2026-09-24) — hasObservationFields와 같은 패턴: 지금은
 * WAIT/TIMER만 있지만 나중에 CHILL/FREEZE 등도 타이머로 다루고 싶어지면 여기에 추가만 하면 된다.
 * 이 TYPE의 TASK는 timer_minutes(기본 길이)를 갖고, ACTIVE 상태일 때 카운트다운/경과시간을 함께
 * 보여준다 — 단, 시간이 다 됐다고 자동으로 COMPLETE 처리하지는 않는다(실제 완료는 항상 사용자가
 * 직접 누른다).
 */
export const TIMER_TASK_TYPES = new Set(["wait", "timer"]);

export function hasTimerField(taskType: string | null | undefined): boolean {
  if (!taskType) return false;
  return TIMER_TASK_TYPES.has(taskType.trim().toLowerCase());
}

/** work_session_tasks.checklist_items / workflow_template_tasks가 만드는 체크리스트 항목 하나 */
export interface ChecklistItem {
  label: string;
  done: boolean;
}

/** 자유 텍스트(한 줄에 하나)를 체크리스트 항목 배열로 변환 — 빈 줄은 버린다 */
export function parseChecklistLines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/**
 * TASK 진행 단계 — "계획을 없애고 실제 시작/완료만 기록"하는 기존 원칙은 그대로 두고, 여기에
 * "선행 TASK가 다 끝났는가"만 추가로 계산한다(2026-09-24, DB에 새 상태값을 저장하지 않고 항상
 * 다시 계산 가능하게 설계 — status/predecessor 데이터만 있으면 된다).
 *
 * - LOCKED: 아직 시작 전(NOT_STARTED)인데 선행 TASK 중 끝나지 않은 게 있다 — 지금은 시작 불가.
 * - READY: 아직 시작 전(NOT_STARTED)이고 선행 TASK가 전부 DONE(또는 선행이 없음) — 지금 시작 가능.
 * - ACTIVE: IN_PROGRESS — 사용자가 START를 눌러 지금 진행 중.
 * - DONE: 완료(DONE)로 처리됨.
 * - SKIPPED: 건너뜀 처리됨.
 */
export type TaskPhase = "LOCKED" | "READY" | "ACTIVE" | "DONE" | "SKIPPED";

export const TASK_PHASE_LABEL: Record<TaskPhase, string> = {
  LOCKED: "LOCKED",
  READY: "READY",
  ACTIVE: "ACTIVE",
  DONE: "DONE",
  SKIPPED: "SKIPPED",
};

export const TASK_PHASE_ICON: Record<TaskPhase, string> = {
  LOCKED: "◌",
  READY: "○",
  ACTIVE: "●",
  DONE: "✓",
  SKIPPED: "⊘",
};

export function computeTaskPhase(
  task: Pick<WorkSessionTask, "status">,
  predecessorTaskIds: string[],
  tasksById: Map<string, Pick<WorkSessionTask, "status">>,
): TaskPhase {
  if (task.status === "DONE") return "DONE";
  if (task.status === "SKIPPED") return "SKIPPED";
  if (task.status === "IN_PROGRESS") return "ACTIVE";
  // NOT_STARTED — 선행 TASK가 전부 DONE(또는 SKIPPED로 건너뜀)이어야 READY, 아니면 LOCKED.
  const blocked = predecessorTaskIds.some((id) => {
    const pred = tasksById.get(id);
    if (!pred) return false; // 참조가 깨졌으면(삭제됨 등) 막지 않는다
    return pred.status !== "DONE" && pred.status !== "SKIPPED";
  });
  return blocked ? "LOCKED" : "READY";
}

export function nextTaskStatus(current: TaskStatus): TaskStatus {
  const idx = TASK_STATUSES.indexOf(current);
  return TASK_STATUSES[(idx + 1) % TASK_STATUSES.length] ?? "NOT_STARTED";
}

/**
 * TASK TYPE별 색상 팔레트 — 배지(badge)용 연한 색과 타임라인 연결선(line)용 진한 색이 짝을 이룬다.
 * 사용자가 TASK TYPE마다 이 팔레트 중 하나를 직접 골라 task_type_colors에 저장할 수 있다(2026-09-23).
 */
export const TASK_TYPE_PALETTE: { badge: string; line: string }[] = [
  { badge: "bg-amber-100 text-amber-900 border-amber-300", line: "bg-amber-400" },
  { badge: "bg-blue-100 text-blue-900 border-blue-300", line: "bg-blue-400" },
  { badge: "bg-emerald-100 text-emerald-900 border-emerald-300", line: "bg-emerald-400" },
  { badge: "bg-rose-100 text-rose-900 border-rose-300", line: "bg-rose-400" },
  { badge: "bg-violet-100 text-violet-900 border-violet-300", line: "bg-violet-400" },
  { badge: "bg-cyan-100 text-cyan-900 border-cyan-300", line: "bg-cyan-400" },
  { badge: "bg-orange-100 text-orange-900 border-orange-300", line: "bg-orange-400" },
  { badge: "bg-lime-100 text-lime-900 border-lime-300", line: "bg-lime-400" },
];

/** 하위 호환/색상 선택 UI용 — 배지 클래스만 뽑아둔 목록 */
export const TASK_TYPE_COLOR_CLASSES = TASK_TYPE_PALETTE.map((p) => p.badge);

/** TASK TYPE 이름 → color_class 매핑 키(대소문자/양끝 공백 무시) */
export function taskTypeColorKey(taskType: string): string {
  return taskType.trim().toLowerCase();
}

function paletteIndexForType(taskType: string): number {
  let hash = 0;
  for (let i = 0; i < taskType.length; i++) hash = (hash * 31 + taskType.charCodeAt(i)) >>> 0;
  return hash % TASK_TYPE_PALETTE.length;
}

/**
 * TASK TYPE 배지 색상 — overrides에 사용자가 직접 고른 색이 있으면 그걸 쓰고, 없으면 기존처럼
 * 이름 해시로 항상 같은 기본색을 고정 배정한다(2026-09-23: 사용자 지정 색 기능 추가).
 */
export function taskTypeColorClass(
  taskType: string | null | undefined,
  overrides?: Record<string, string>,
): string {
  if (!taskType) return "bg-muted text-muted-foreground border-border";
  const override = overrides?.[taskTypeColorKey(taskType)];
  if (override) return override;
  return TASK_TYPE_PALETTE[paletteIndexForType(taskType)]!.badge;
}

/** taskTypeColorClass와 짝을 이루는 진한 색 — 타임라인의 시작-종료 연결선에 쓴다(2026-09-24) */
export function taskTypeLineColorClass(
  taskType: string | null | undefined,
  overrides?: Record<string, string>,
): string {
  if (!taskType) return "bg-muted-foreground/40";
  const override = overrides?.[taskTypeColorKey(taskType)];
  if (override) {
    const idx = TASK_TYPE_PALETTE.findIndex((p) => p.badge === override);
    if (idx >= 0) return TASK_TYPE_PALETTE[idx]!.line;
  }
  return TASK_TYPE_PALETTE[paletteIndexForType(taskType)]!.line;
}

/* ── Timeline 좌표 계산 (compute, don't store) ───────────────────── */
/* 세로형 24시간 축: 행(row)=시간, 열(column)=품목(Formula/GENERAL) */

export const DEFAULT_TIMELINE_START_HOUR = 0;
export const DEFAULT_TIMELINE_END_HOUR = 24;
/** 타임라인에 한 번에 보여주는 창(window) 길이 — 24시간 전체 대신 시작 시각 기준 4시간만 표시(2026-09-24) */
export const TIMELINE_WINDOW_HOURS = 4;

/** 두 ISO 타임스탬프 사이의 분(minute) 차이 (end - start) */
export function minutesBetween(startIso: string, endIso: string): number {
  return (new Date(endIso).getTime() - new Date(startIso).getTime()) / 60000;
}

/** 주어진 로컬 날짜("YYYY-MM-DD") 자정부터 ISO 타임스탬프까지 경과한 분 */
export function minutesFromDayStart(iso: string, dayStr: string): number {
  const dayStartIso = localDateTimeToISO(dayStr, "00:00");
  return minutesBetween(dayStartIso, iso);
}

export interface TimelineRange {
  /** Timeline의 기준 날짜(로컬) — Task가 하나도 없으면 오늘 */
  dayStr: string;
  /** 자정 기준 시작 분 — 항상 0(00:00), 24시간 전체를 보여준다 */
  startMinute: number;
  /** 자정 기준 끝 분 — 항상 1440(24:00) */
  endMinute: number;
}

/**
 * TASK의 "실제 표시 시작 시각" — "계획" 개념을 없앤 뒤로는 실제 시작 시각(actual_started_at)만
 * 쓴다(2026-09-23). 아직 시작 전(NOT_STARTED)인 TASK는 시각이 없으므로 타임라인에 올리지 않고,
 * 대신 "TASK 순서" 목록에서 sort_order로 미리 순서를 그려본다.
 */
function effectiveStartAt(
  task: Pick<WorkSessionTask, "actual_started_at">,
): string | null {
  return task.actual_started_at ?? null;
}

/** 위와 대칭 — 실제 완료 시각 */
function effectiveEndAt(
  task: Pick<WorkSessionTask, "completed_at">,
): string | null {
  return task.completed_at ?? null;
}

/**
 * Timeline은 24시간 전체 대신, 실제로 시작한 Task 중 가장 이른 시각을 기준으로
 * TIMELINE_WINDOW_HOURS(4시간)만 보여준다(2026-09-24, 하루 전체는 스크롤이 너무 길다는 피드백).
 * 오늘 세션은 창을 현재 시각까지 늘리고, 화면은 열릴 때 현재 시각으로 스크롤한다(#113).
 * 아직 실제로 시작하지 않은 Task는 이 범위 계산에 포함되지 않는다.
 * 어느 Task도 아직 시작하지 않았으면 현재 시각이 속한 시(hour)를 기준으로 삼는다.
 */
export function computeTimelineRange(tasks: WorkSessionTask[]): TimelineRange {
  const starts = tasks
    .map((t) => effectiveStartAt(t))
    .filter((v): v is string => Boolean(v));
  const earliestIso = starts.length > 0 ? starts.reduce((a, b) => (a < b ? a : b)) : null;
  const dayStr = earliestIso ? toLocalDateString(new Date(earliestIso)) : toLocalDateString();
  const anchorMinute = earliestIso
    ? minutesFromDayStart(earliestIso, dayStr)
    : minutesFromDayStart(new Date().toISOString(), dayStr);
  const startMinute = Math.floor(anchorMinute / 60) * 60;

  // 2026-12-15(#113): 4시간 창이 "지금"을 넘어가면 현재 시각 줄이 아예 안 보였다 — 오늘 세션이면
  // 창 끝을 현재 시각(시드니)과 마지막 TASK 시작/완료 시각 이후 1시간까지 늘린다(최소 4시간, 최대 24시간).
  const marks = tasks
    .flatMap((t) => [effectiveStartAt(t), effectiveEndAt(t)])
    .filter((v): v is string => Boolean(v))
    .map((iso) => minutesFromDayStart(iso, dayStr));
  if (dayStr === toLocalDateString())
    marks.push(minutesFromDayStart(new Date().toISOString(), dayStr));
  const lastMinute = marks.length > 0 ? Math.max(...marks) : startMinute;
  const endMinute = Math.min(
    startMinute + 24 * 60,
    Math.max(startMinute + TIMELINE_WINDOW_HOURS * 60, Math.ceil(lastMinute / 60) * 60 + 60),
  );

  return {
    dayStr,
    startMinute,
    endMinute,
  };
}

/**
 * Timeline 위 task block의 top/height(px) — range와 px-per-minute만 있으면 항상 다시 계산 가능.
 *
 * 실제 시작 시각(actual_started_at)이 있어야만 블록을 그린다 — "계획" 개념이 없어졌으므로
 * 아직 시작 전인 TASK는 타임라인에 아예 올라가지 않고 "TASK 순서" 목록에만 보인다(2026-09-23).
 * 종료 시각은 우선순위대로: 실제 완료(completed_at) → 진행 중이면 "지금" → 그마저 없으면
 * 화면 표시용으로만 30분 폭을 임시로 준다(저장하지 않음, 순수 표시용).
 */
export function taskBlockPosition(
  task: Pick<WorkSessionTask, "actual_started_at" | "completed_at" | "status">,
  range: TimelineRange,
  pxPerMinute: number,
): { top: number; height: number } | null {
  const effectiveStart = effectiveStartAt(task);
  if (!effectiveStart) return null;
  const effectiveEnd =
    effectiveEndAt(task) ??
    (task.status === "IN_PROGRESS" ? new Date().toISOString() : null) ??
    new Date(new Date(effectiveStart).getTime() + 30 * 60000).toISOString();
  const startMin = minutesFromDayStart(effectiveStart, range.dayStr);
  const endMin = minutesFromDayStart(effectiveEnd, range.dayStr);
  const top = (startMin - range.startMinute) * pxPerMinute;
  const height = Math.max((endMin - startMin) * pxPerMinute, 4);
  return { top, height };
}

/**
 * 같은 열(품목) 안에서 시간대가 겹치는 TASK들을 서로 다른 "레인"에 배정한다(2026-09-24,
 * wann-planner TIMELINE의 레일 패턴 참고 — 긴 TASK 도중에 다른 TASK가 시작해도 각자 자기 레인의
 * 연결선을 가지므로 구분이 명확해진다). 회의실 배정과 같은 그리디 구간 스케줄링: 시작 시각 순으로
 * 정렬해 각 TASK를 "이미 끝난" 레인 중 가장 먼저 찾은 곳에 배정, 없으면 새 레인을 만든다.
 */
export function assignTimelineLanes(
  items: { id: string; top: number; bottom: number }[],
): { laneOf: Map<string, number>; laneCount: number } {
  const sorted = [...items].sort((a, b) => a.top - b.top);
  const laneEnds: number[] = [];
  const laneOf = new Map<string, number>();
  for (const item of sorted) {
    let placed = false;
    for (let i = 0; i < laneEnds.length; i++) {
      if (laneEnds[i]! <= item.top) {
        laneEnds[i] = item.bottom;
        laneOf.set(item.id, i);
        placed = true;
        break;
      }
    }
    if (!placed) {
      laneEnds.push(item.bottom);
      laneOf.set(item.id, laneEnds.length - 1);
    }
  }
  return { laneOf, laneCount: laneEnds.length };
}

/** "지금"의 timeline 위 px 위치(세로축 top) — 오늘 날짜(range.dayStr)일 때만 의미 있음 */
export function nowLineOffset(range: TimelineRange, pxPerMinute: number): number | null {
  const today = toLocalDateString();
  if (today !== range.dayStr) return null;
  const nowMin = minutesFromDayStart(new Date().toISOString(), range.dayStr);
  if (nowMin < range.startMinute || nowMin > range.endMinute) return null;
  return (nowMin - range.startMinute) * pxPerMinute;
}
