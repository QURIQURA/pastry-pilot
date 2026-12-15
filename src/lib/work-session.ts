/**
 * PRODUCTION / WEIGHING DASHBOARD — Work Session 도메인 헬퍼
 *
 * 절대 규칙:
 * - Formula Version의 원본 amount/unit은 여기서 절대 변경하지 않는다.
 * - Working quantity(= original_amount × multiplier)는 저장하지 않고 항상 read-time 계산한다.
 * - 동일 Ingredient가 여러 Formula에 등장해도 quantity를 합산하지 않는다 — grouping은 표시 편의일 뿐이다.
 */
import type { Tables, TablesUpdate } from "@/integrations/supabase/types";
import { supabase } from "@/integrations/supabase/client";
import { toGrams } from "@/lib/formula";
import { generateTitle } from "@/lib/datetime";
import { ingredientDisplayName } from "@/lib/pilot";
import type { VersionIngredientRow } from "@/lib/queries";
import { alignIngredientOccurrences } from "@/lib/version-comparison-occurrences";

export type WorkSession = Tables<"work_sessions">;
export type WorkSessionFormulaVersion = Tables<"work_session_formula_versions">;
export type WorkSessionMultiplierHistory = Tables<"work_session_multiplier_history">;
export type WorkSessionProgress = Tables<"work_session_progress">;

export const WORK_SESSION_STATUSES = [
  "PLANNED",
  "IN_PROGRESS",
  "PAUSED",
  "COMPLETED",
  "CANCELLED",
] as const;
export type WorkSessionStatus = (typeof WORK_SESSION_STATUSES)[number];

export const WORK_SESSION_PROGRESS_STATUSES = [
  "NOT_STARTED",
  "DONE",
  "SHORTAGE",
  "SKIPPED",
] as const;
export type WorkSessionProgressStatus = (typeof WORK_SESSION_PROGRESS_STATUSES)[number];

export const PROGRESS_STATUS_ICON: Record<WorkSessionProgressStatus, string> = {
  NOT_STARTED: "○",
  DONE: "☑",
  SHORTAGE: "⚠",
  SKIPPED: "⊘",
};

export const PROGRESS_STATUS_LABEL: Record<WorkSessionProgressStatus, string> = {
  NOT_STARTED: "NOT STARTED",
  DONE: "DONE",
  SHORTAGE: "SHORTAGE",
  SKIPPED: "SKIPPED",
};

/** 원본 amount × multiplier — 저장하지 않고 화면에 표시할 때만 계산한다 */
export function workingAmount(originalAmount: number, multiplier: number): number {
  return originalAmount * multiplier;
}

/* ── Weighing View grouping (Ingredient Master ID 기준) ─────────── */

export interface WeighingCell {
  members?: {
    selectionId: string;
    sessionId: string;
    status: WorkSessionProgressStatus;
    note: string | null;
  }[];
  /** work_session_formula_versions.id — 열(컬럼)의 실제 식별자. 같은 FORMULA VERSION이 두 번
   * 이상 선택돼도(2026-10-07, 동일 포뮬라 중복 추가 허용) 각 선택마다 고유하다. */
  selectionId: string;
  formulaVersionId: string;
  formulaName: string;
  ingredientLineId: string;
  amount: number;
  unit: string;
  multiplier: number;
  workingAmount: number;
  progressStatus: WorkSessionProgressStatus;
  note: string | null;
  /** 표시 전용 보조 계량(예: 계란 개수) — Formula 페이지/버전 비교 시트와 동일하게, 배수만큼
   * 곱해서 함께 보여준다. %/계산에는 관여하지 않는다. */
  secondaryAmount: number | null;
  secondaryUnit: string | null;
  /** 포뮬라 재료 줄에 적어둔 코멘트(예: 유청 분리한 것) — 계량 진행 메모(note)와는 별개 */
  lineNote: string | null;
  /** 1 = 처음부터, 2·3·4… = 나중 단계(N차)에 넣는 재료. 여러 단계 포뮬라의 계량 완료 판단에 쓴다. */
  stage: number;
}

export interface WeighingGroup {
  /** Unique visual row identity; one row per ingredient occurrence/process step. */
  rowKey: string;
  /** The actual Ingredient Master ID, never replaced by the visual key. */
  ingredientId: string;
  ingredientName: string;
  cells: WeighingCell[];
}

export interface WeighingSelection {
  /** work_session_formula_versions.id — 열의 고유 키(동일 FORMULA VERSION 중복 추가 시에도 구분됨) */
  selectionId: string;
  formulaVersionId: string;
  formulaName: string;
  multiplier: number;
  sortOrder: number;
}

/**
 * Ingredient Master ID + occurrence (process note/ordinal) 기준으로 그룹화한다.
 * 같은 재료를 두 번 쓰는 작업은 별도 행으로 표시하고 이름 문자열로 병합하지 않는다.
 * quantity는 절대 합산하지 않고, Formula×Ingredient 라인 하나하나가 독립된 cell로 남는다.
 *
 * 정렬 기준: 재료 이름순이 아니라 "어느 Formula 열(컬럼)에 걸쳐 있는지"로 정렬한다.
 * 특정 Formula에만 쓰이는 재료는 그 Formula 열 쪽으로 몰리고, 여러 Formula에 공통으로 쓰이는
 * 재료는 그 Formula들 사이(중간)에 자연스럽게 위치하게 된다 — 겹치는 재료를 한눈에 찾기 위함.
 * (컬럼 index의 최소~최대 구간으로 정렬 → 구간이 겹치면 이름순으로 tie-break)
 *
 * 열(컬럼) 식별은 formula_version_id가 아니라 selectionId(work_session_formula_versions.id)로
 * 한다(2026-10-07) — 같은 FORMULA VERSION을 두 번 추가해도(예: 같은 레시피를 다른 몰드/배치로)
 * 서로 다른 열로 분리되고, 계량 진행상태도 선택마다 독립적으로 유지된다. 재료 목록 자체는
 * formula_version_id로 조회하므로(ingredientsByVersion) 같은 포뮬라의 두 선택이 같은 재료
 * 목록을 그대로 공유하는 건 의도된 동작이다.
 */
export function buildWeighingGroups(params: {
  selections: WeighingSelection[];
  ingredientsByVersion: Record<string, VersionIngredientRow[]>;
  /** key: `${selectionId}:${formula_version_ingredient_id}` */
  progressBySelectionAndLine: Record<string, { status: string; note: string | null }>;
}): WeighingGroup[] {
  const ordered = [...params.selections].sort((a, b) => a.sortOrder - b.sortOrder);
  // A repeated Ingredient Master ID is not one production step. Align
  // individual occurrences across columns by process note, then ordinal,
  // while keeping the real line UUID for progress and actual quantity.
  const occurrences = alignIngredientOccurrences(
    ordered.map((sel) => ({ id: sel.selectionId })),
    ordered.map((sel) => params.ingredientsByVersion[sel.formulaVersionId] ?? []),
  );
  const rows = occurrences.map((occurrence) => {
    let minCol = Infinity;
    let maxCol = -1;
    let ingredientName = "—";
    const cells: WeighingCell[] = [];
    ordered.forEach((sel, colIdx) => {
      const line = occurrence.byVersion.get(sel.selectionId);
      if (!line) return;
      minCol = Math.min(minCol, colIdx);
      maxCol = Math.max(maxCol, colIdx);
      ingredientName = ingredientDisplayName(line.ingredients);
      const progress = params.progressBySelectionAndLine[`${sel.selectionId}:${line.id}`];
      cells.push({
        selectionId: sel.selectionId,
        formulaVersionId: sel.formulaVersionId,
        formulaName: sel.formulaName,
        ingredientLineId: line.id,
        amount: Number(line.amount),
        unit: line.unit,
        multiplier: sel.multiplier,
        workingAmount: workingAmount(Number(line.amount), sel.multiplier),
        progressStatus: (progress?.status as WorkSessionProgressStatus) ?? "NOT_STARTED",
        note: progress?.note ?? null,
        secondaryAmount: line.secondary_amount != null ? Number(line.secondary_amount) : null,
        secondaryUnit: line.secondary_unit ?? null,
        lineNote: line.note?.trim() || null,
        stage: Math.max(1, Math.round(Number(line.stage ?? 1)) || 1),
      });
    });
    return {
      // Preserve historical row IDs for the first occurrence so existing view
      // preferences remain stable; additional uses of one ingredient get new keys.
      rowKey: occurrence.id.endsWith("::0") ? occurrence.ingredientId : occurrence.id,
      ingredientId: occurrence.ingredientId,
      ingredientName,
      cells,
      minCol,
      maxCol,
      firstSortOrder: occurrence.sortOrder,
      // 나중 단계(2차, 3차…) 재료 줄은 같은 열 묶음 안에서 단계 순서대로 — 계량 순서대로 보이게.
      lateStage: cells.length > 0 ? Math.min(...cells.map((cell) => cell.stage)) : 1,
    };
  });
  return rows
    .sort(
      (a, b) =>
        a.minCol - b.minCol ||
        a.maxCol - b.maxCol ||
        a.lateStage - b.lateStage ||
        a.firstSortOrder - b.firstSortOrder ||
        a.rowKey.localeCompare(b.rowKey),
    )
    .map(
      ({ minCol: _min, maxCol: _max, firstSortOrder: _sort, lateStage: _late, ...group }) => group,
    );
}

/** Multiplier History에 남길 스냅샷 — 적용 당시 계산된 working quantity를 그대로 기록한다 */
export function buildMultiplierSnapshot(
  lines: VersionIngredientRow[],
  multiplier: number,
): {
  ingredient_line_id: string;
  ingredient_id: string;
  ingredient_name: string;
  original_amount: number;
  unit: string;
  working_amount: number;
}[] {
  return lines.map((line) => ({
    ingredient_line_id: line.id,
    ingredient_id: line.ingredient_id,
    ingredient_name: ingredientDisplayName(line.ingredients),
    original_amount: Number(line.amount),
    unit: line.unit,
    working_amount: workingAmount(Number(line.amount), multiplier),
  }));
}

/* ── PRODUCTION: 목표(몰드 또는 기본중량) 기준 배수 자동 계산 ─────────
 * 목표(몰드의 "기준 반죽량(g)", 또는 기본중량 프리셋의 "기준중량(g)")와 개수,
 * 그리고 BASE(×1) 레시피의 총 반죽량을 알면 목표를 몇 개 만들지로부터
 * 필요한 배수를 역산할 수 있다.
 *   배수 = (기준값 × 개수) ÷ BASE 총 반죽량
 * 제품군(COMPONENT)의 scaling_mode에 따라 "목표"가 몰드(reference_weight_g)인지
 * 기본중량 프리셋(weight_g)인지만 다를 뿐, 계산식 자체는 동일하다.
 */

/** BASE(×1) 재료 라인들의 총 무게(g) — %/배수 계산과 동일하게 amount(그램) 합산만 사용한다 */
export function sumBaseGrams(lines: VersionIngredientRow[]): number {
  return lines.reduce((sum, line) => sum + (toGrams(Number(line.amount), line.unit) ?? 0), 0);
}

const MULTIPLIER_MATCH_EPSILON = 0.01;

/** 목표 기준값(g) + 개수 + BASE 총량으로부터 제안 배수를 계산한다. 필요한 값이 없으면 null. */
export function suggestedMultiplierFromTarget(
  targetWeightG: number | null | undefined,
  qty: number | null,
  baseTotalGrams: number | null,
): number | null {
  if (targetWeightG == null) return null;
  if (qty == null || !(qty > 0)) return null;
  if (baseTotalGrams == null || !(baseTotalGrams > 0)) return null;
  return (targetWeightG * qty) / baseTotalGrams;
}

/** 몰드 + 개수 + BASE 총량으로부터 제안 배수를 계산한다. 필요한 값이 없으면 null. */
export function suggestedMultiplierFromMould(
  mould: { reference_weight_g: number | null } | null | undefined,
  qty: number | null,
  baseTotalGrams: number | null,
): number | null {
  return suggestedMultiplierFromTarget(mould?.reference_weight_g, qty, baseTotalGrams);
}

/** 기본중량 프리셋 + 개수 + BASE 총량으로부터 제안 배수를 계산한다. 필요한 값이 없으면 null. */
export function suggestedMultiplierFromBaseWeight(
  baseWeight: { weight_g: number | null } | null | undefined,
  qty: number | null,
  baseTotalGrams: number | null,
): number | null {
  return suggestedMultiplierFromTarget(baseWeight?.weight_g, qty, baseTotalGrams);
}

/**
 * 목표(몰드/기본중량)+개수가 선택된 상태에서, 현재 배수 입력값이 그 조합의 제안 배수와
 * 다르면 "CUSTOM"(수동으로 어긋난 값)으로 취급한다. 목표가 선택되지 않았다면 원래부터
 * 목표와 무관한 수동 배수이므로 CUSTOM 취급하지 않는다.
 */
export function isCustomMultiplier(current: number | null, suggested: number | null): boolean {
  if (suggested == null) return false;
  if (current == null) return true;
  return Math.abs(current - suggested) > MULTIPLIER_MATCH_EPSILON;
}

/* ── WORK SESSION 병합(2026-10-07) ────────────────────────────────
 * 사용자 요청: "work session끼리 병합하는 기능" — 예를 들어 서로 다른 주문(hamish, geeky
 * couple tiramisu)으로 각각 만들어진 Work Session을 실제로는 같이 작업할 때 하나로 합친다.
 *
 * sourceId를 targetId로 흡수시킨다: sourceId의 CORE/DECORATIVE 배합 선택, 계량 진행상태,
 * 배수 히스토리, 워크플로 TASK를 모두 targetId로 옮기고 sourceId는 삭제한다.
 *
 * 2026-10-07 수정: "같은 FORMULA VERSION도 중복 추가 가능하게" 요청에 맞춰, 병합 시에도 더 이상
 * 중복 선택을 버리거나 CORE 슬롯 충돌을 이유로 DECORATIVE로 내리지 않는다 — source의 모든 선택을
 * 그대로 옮긴다. 계량 진행상태/배수 히스토리는 이제 "어느 선택(work_session_formula_versions
 * 행)"인지로 식별되므로(formula_version_id가 같아도 선택 id는 서로 다름), 두 세션에 같은
 * 포뮬라가 있었더라도 충돌 없이 전부 옮겨진다.
 *
 * - TASK 목록은 sort_order를 target 뒤로 이어붙인다. task_id/predecessor_task_id 자체는
 *   바뀌지 않으므로(행이 그대로 이동할 뿐) 선후관계는 그대로 유지된다.
 * - source의 주문 연결(order_id)은 target에 아직 연결된 주문이 없을 때만 넘겨받고, 그 외의
 *   경우 어느 주문에서 왔는지를 target의 NOTES에 남겨서 정보가 사라지지 않게 한다.
 * - 진짜 DB 트랜잭션은 아니지만(Supabase 클라이언트 제약 — 이 코드베이스의 다른 다단계
 *   mutation들과 동일한 패턴), 중간에 실패하면 에러를 그대로 던져 호출부에서 보이게 한다.
 */
export async function mergeWorkSessions(sourceId: string, targetId: string): Promise<void> {
  if (sourceId === targetId) throw new Error("같은 WORK SESSION입니다");

  const { data: sourceRows, error: srcErr } = await supabase
    .from("work_session_formula_versions")
    .select("id, sort_order")
    .eq("work_session_id", sourceId)
    .order("sort_order", { ascending: true });
  if (srcErr) throw srcErr;

  const { data: targetRows, error: tgtErr } = await supabase
    .from("work_session_formula_versions")
    .select("sort_order")
    .eq("work_session_id", targetId);
  if (tgtErr) throw tgtErr;

  let nextSort = (targetRows ?? []).reduce((max, r) => Math.max(max, r.sort_order), -1) + 1;

  // 선택(동일 FORMULA VERSION 중복 포함)을 그대로 전부 옮긴다 — kind/slot도 바꾸지 않는다.
  for (const row of sourceRows ?? []) {
    const { error } = await supabase
      .from("work_session_formula_versions")
      .update({ work_session_id: targetId, sort_order: nextSort })
      .eq("id", row.id);
    if (error) throw error;
    nextSort += 1;
  }

  // 계량 진행상태/배수 히스토리는 선택(work_session_formula_versions 행) 단위로 식별되어
  // 더 이상 충돌할 수 없으므로, work_session_id만 그대로 옮기면 된다.
  {
    const { error } = await supabase
      .from("work_session_progress")
      .update({ work_session_id: targetId })
      .eq("work_session_id", sourceId);
    if (error) throw error;
  }
  {
    const { error } = await supabase
      .from("work_session_multiplier_history")
      .update({ work_session_id: targetId })
      .eq("work_session_id", sourceId);
    if (error) throw error;
  }

  // TASK — target 뒤로 sort_order를 이어붙여서 옮긴다. predecessor 관계는 task id 자체가
  // 바뀌지 않으므로(행이 그대로 이동) 손댈 필요가 없다.
  const { data: targetTasks, error: ttErr } = await supabase
    .from("work_session_tasks")
    .select("sort_order")
    .eq("work_session_id", targetId);
  if (ttErr) throw ttErr;
  let nextTaskSort = (targetTasks ?? []).reduce((max, t) => Math.max(max, t.sort_order), -1) + 1;

  const { data: sourceTasks, error: stErr } = await supabase
    .from("work_session_tasks")
    .select("id")
    .eq("work_session_id", sourceId)
    .order("sort_order", { ascending: true });
  if (stErr) throw stErr;

  for (const task of sourceTasks ?? []) {
    const { error } = await supabase
      .from("work_session_tasks")
      .update({ work_session_id: targetId, sort_order: nextTaskSort })
      .eq("id", task.id);
    if (error) throw error;
    nextTaskSort += 1;
  }

  // task_ingredients/task_predecessors는 work_session_id가 중복 저장돼 있을 뿐이라 함께 갈아준다.
  {
    const { error } = await supabase
      .from("work_session_task_ingredients")
      .update({ work_session_id: targetId })
      .eq("work_session_id", sourceId);
    if (error) throw error;
  }
  {
    const { error } = await supabase
      .from("work_session_task_predecessors")
      .update({ work_session_id: targetId })
      .eq("work_session_id", sourceId);
    if (error) throw error;
  }

  // NOTES/주문 연결 — source 정보를 잃지 않고 옮긴다.
  const { data: sourceSession, error: ssErr } = await supabase
    .from("work_sessions")
    .select("name, notes, order_id, orders(order_number)")
    .eq("id", sourceId)
    .single();
  if (ssErr) throw ssErr;
  const { data: targetSession, error: tsErr } = await supabase
    .from("work_sessions")
    .select("notes, order_id")
    .eq("id", targetId)
    .single();
  if (tsErr) throw tsErr;

  const orderLabel = sourceSession.orders?.order_number
    ? `ORDER ${sourceSession.orders.order_number}`
    : null;
  const mergeLine = `[MERGED FROM "${sourceSession.name}"${orderLabel ? ` · ${orderLabel}` : ""} — ${new Date().toISOString().slice(0, 10)}]`;
  const combinedNotes = [targetSession.notes?.trim(), mergeLine, sourceSession.notes?.trim()]
    .filter((v): v is string => Boolean(v && v.length > 0))
    .join("\n");

  const patch: TablesUpdate<"work_sessions"> = { notes: combinedNotes };
  if (!targetSession.order_id && sourceSession.order_id) {
    patch.order_id = sourceSession.order_id;
  }
  {
    const { error } = await supabase.from("work_sessions").update(patch).eq("id", targetId);
    if (error) throw error;
  }

  // #114: source가 팝업 품목에 연결돼 있었으면 그 연결을 target으로 옮긴다(target이 오더·다른 품목에
  // 묶여 있지 않을 때만). 못 옮기면 아래 삭제 때 DB 트리거가 품목 연결만 해제한다.
  {
    const { error } = await supabase.rpc("move_popup_item_session", {
      p_from: sourceId,
      p_to: targetId,
    });
    if (error) throw error;
  }

  // 소스 세션 삭제 — 남은 참조는 FK(ON DELETE CASCADE/SET NULL)로 정리된다.
  {
    const { error } = await supabase.from("work_sessions").delete().eq("id", sourceId);
    if (error) throw error;
  }
}

/**
 * 2026-10-21: WORK SESSION의 CORE ELEMENT(SHEET/CREAM/FILLING)를 ORDER의 WANN 프로젝트 하위 TASK로
 * 동기화하는 Edge Function(sync-work-session-to-planner)을 호출한다. 이전에는 "일정(날짜/시간) 저장"과
 * "CORE 삭제" 때만 호출돼서, 오더에서 세션을 만들 때나 CORE를 새로 추가할 때는 TASK가 안 생겼다.
 * Planner 동기화는 best-effort — 실패해도 호출한 쪽(저장/생성 흐름)을 막지 않는다.
 *
 * 2026-10-22: 실패 사유를 문자열로 돌려준다(성공이면 null) — 호출한 쪽이 무시해도 되고, 대시보드처럼
 * 사용자에게 경고로 보여줄 수도 있다. deletePlannerTaskIds는 CORE 행 삭제처럼 KORA 행이 사라지기
 * 전에 알던 플래너 TASK id를 함께 정리하기 위한 것(함수는 PRODUCTION 서브태그 TASK만 지운다).
 */
export async function syncWorkSessionToPlanner(
  sessionId: string,
  options?: { deletePlannerTaskIds?: string[]; removeBlockId?: string },
): Promise<string | null> {
  try {
    const { data, error } = await supabase.functions.invoke("sync-work-session-to-planner", {
      body: {
        work_session_id: sessionId,
        ...(options?.removeBlockId ? { remove_block_id: options.removeBlockId } : {}),
        ...(options?.deletePlannerTaskIds?.length
          ? { delete_planner_task_ids: options.deletePlannerTaskIds }
          : {}),
      },
    });
    if (error) return error.message;
    if (data && typeof data === "object" && "error" in data && data.error) {
      return String((data as { error: unknown }).error);
    }
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/**
 * #114: 세션 삭제 전에 그 세션의 플래너 TASK id(컴포넌트 행 + 시간 블록)를 모은다. 삭제 후
 * deletePlannerTasks로 정리한다 — 세션이 사라지면 Edge Function이 더 이상 찾을 수 없기 때문.
 */
export async function plannerTaskIdsForSession(sessionId: string): Promise<string[]> {
  const { data: rows, error } = await supabase
    .from("work_session_formula_versions")
    .select("id, planner_task_id")
    .eq("work_session_id", sessionId);
  if (error) throw error;
  const ids = new Set<string>();
  for (const row of rows ?? []) if (row.planner_task_id) ids.add(row.planner_task_id);
  const selectionIds = (rows ?? []).map((row) => row.id);
  if (selectionIds.length > 0) {
    const { data: blocks, error: blockError } = await supabase
      .from("work_blocks")
      .select("planner_task_id")
      .in("work_session_formula_version_id", selectionIds);
    if (blockError) throw blockError;
    for (const block of blocks ?? []) if (block.planner_task_id) ids.add(block.planner_task_id);
  }
  return [...ids];
}

/** 이미 삭제된 세션의 플래너 TASK를 지운다(PRODUCTION 서브태그 TASK만). 실패 사유 또는 null. */
export async function deletePlannerTasks(ids: string[]): Promise<string | null> {
  if (ids.length === 0) return null;
  try {
    const { data, error } = await supabase.functions.invoke("sync-work-session-to-planner", {
      body: { delete_planner_task_ids: ids },
    });
    if (error) return error.message;
    if (data && typeof data === "object" && "error" in data && data.error) {
      return String((data as { error: unknown }).error);
    }
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/**
 * 2026-10-22 DAILY TASK — daily_tasks 한 줄을 그 날짜의 Daily Project 하위 플래너 TASK로 동기화(생성/수정/날짜 이동).
 * 실패 사유 문자열 또는 null.
 */
export async function syncDailyTaskToPlanner(dailyTaskId: string): Promise<string | null> {
  try {
    const { data, error } = await supabase.functions.invoke("sync-work-session-to-planner", {
      body: { daily_task_id: dailyTaskId },
    });
    if (error) return error.message;
    if (data && typeof data === "object" && "error" in data && data.error) {
      return String((data as { error: unknown }).error);
    }
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/** daily_tasks 행과 그 플래너 TASK를 함께 지운다(대기공간으로 되돌리기/삭제). */
export async function removeDailyTask(dailyTaskId: string): Promise<string | null> {
  try {
    const { data, error } = await supabase.functions.invoke("sync-work-session-to-planner", {
      body: { remove_daily_task_id: dailyTaskId },
    });
    if (error) return error.message;
    if (data && typeof data === "object" && "error" in data && data.error) {
      return String((data as { error: unknown }).error);
    }
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/**
 * 2026-10-22: 모든 오더는 WORK SESSION을 기본으로 하나 가진다(오더 페이지의 "세션 만들기"는 없어짐).
 * 오더에 세션이 없으면 만들고 id를 돌려준다(있으면 그대로 그 id). 이름은 "제품명(또는 받는 사람/오더번호) — 날짜 (요일)".
 * 컴포넌트(CORE) 행은 만들지 않는다 — PRODUCTION > ORDERS 탭이나 대시보드에서 지정한다.
 */
export async function ensureWorkSessionForOrder(orderId: string): Promise<string> {
  const { data: existing, error: existingError } = await supabase
    .from("work_sessions")
    .select("id")
    .eq("order_id", orderId)
    .order("created_at", { ascending: true })
    .limit(1);
  if (existingError) throw existingError;
  if (existing && existing[0]) return existing[0].id;

  const { data: order, error: orderError } = await supabase
    .from("orders")
    .select(
      "id, user_id, order_number, recipient, pickup_at, event_date, order_kind, product_id, product_size_id, cake_size_id, quantity, products(name)",
    )
    .eq("id", orderId)
    .single();
  if (orderError) throw orderError;
  if (order.order_kind === "POPUP") throw new Error("팝업은 품목별로 생산 세션을 생성하세요");
  if (order.product_size_id) {
    const { data: size, error: sizeError } = await supabase
      .from("product_sizes")
      .select("*")
      .eq("id", order.product_size_id)
      .eq("user_id", order.user_id)
      .single();
    if (sizeError) throw sizeError;
    let standard = undefined;
    if (order.cake_size_id) {
      const result = await supabase
        .from("cake_sizes")
        .select("*")
        .eq("id", order.cake_size_id)
        .eq("user_id", order.user_id)
        .single();
      if (result.error) throw result.error;
      standard = result.data;
    }
    if (size.product_id !== order.product_id) throw new Error("제품 가격·구성 연결이 다릅니다");
    if (order.cake_size_id && size.cake_size_id !== order.cake_size_id)
      throw new Error("공용 규격 연결을 다시 확인하세요");
    void standard;
  }
  const delivery = order.pickup_at ? order.pickup_at.slice(0, 10) : order.event_date;
  const baseName =
    (order.products as { name: string } | null)?.name || order.recipient || order.order_number;
  const { data: created, error } = await supabase
    .from("work_sessions")
    .insert({
      user_id: order.user_id,
      order_id: order.id,
      name: generateTitle(baseName, delivery),
      status: "PLANNED",
      product_id: order.product_id,
      product_size_id: order.product_size_id,
      cake_size_id: order.cake_size_id,
      target_unit_count: order.quantity != null && order.quantity > 0 ? order.quantity : null,
    })
    .select("id")
    .single();
  if (error) throw error;
  return created.id;
}
