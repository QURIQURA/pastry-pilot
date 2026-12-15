import { keepProductionBatchesTogether } from "@/lib/production-merge-state";
import {
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  DayWorkView,
  WorkSessionWorkspace,
  useProductionMerge,
} from "@/components/pilot/WorkSessionWorkspace";
import { BlockTaskDetails, BlockTimerChip } from "@/components/pilot/BlockTaskDetails";
import {
  segmentsForDate,
  usePlannerAvailability,
  usePlannerContextToggle,
} from "@/components/pilot/PlannerAvailability";
import { TimelineSettingsPanel, timelineSegments, useTimelineRange } from "./TimelineSettings";
import { PlannerShoppingPanel } from "./PlannerShoppingPanel";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  currentUserId,
  dailyTasksQuery,
  dailyTaskTemplatesQuery,
  dashboardComponentsQuery,
  baseWeightsQuery,
  mouldsQuery,
  workBlocksQuery,
  workSessionTasksQuery,
  type DailyTask,
  type DailyTaskTemplate,
  type DashboardComponentRow,
  type WorkBlock,
} from "@/lib/queries";
import {
  addDays,
  formatTime,
  toLocalDateString,
} from "@/lib/datetime";
import {
  removeDailyTask,
  syncDailyTaskToPlanner,
} from "@/lib/work-session";
import { mouldAbbr } from "@/lib/component-size";
import { readTimers } from "@/lib/task-timers";
import { cn } from "@/lib/utils";
import { buttonClass, inputClass } from "./ui";

/**
 * PRODUCTION 메인보드 DASHBOARD (2026-10-22 사용자 요청) —
 * 왼쪽 "작업 대기공간": 진행 중인 오더들의 CORE 컴포넌트(Sheet/Cream/Filling) 중 아직 날짜/시간에
 * 배정 안 된 것. 오른쪽 "데일리 타임라인": 날짜를 골라 컴포넌트를 끌어다 시간에 배정한다.
 * 배정한 조각이 "작업 블록"(work_blocks)이고, 블록 1개 = WANN 플래너 TASK 1개.
 * 같은 컴포넌트를 "분할"하면 1차/2차 … 블록이 따로 생긴다(계량은 총량 하나 유지 — 기존 세션 화면 그대로).
 * 기존 WORK SESSION 기록/화면은 건드리지 않고, 블록은 컴포넌트 행을 참조만 한다.
 */

const DAY_START_MIN = 0;
const DAY_END_MIN = 24 * 60;
const SNAP_MIN = 15;
const DEFAULT_DURATION_MIN = 60;

function toMin(t: string): number {
  const [h, m] = t.split(":");
  return Number(h) * 60 + Number(m);
}
function toTime(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}:00`;
}
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

// 데일리 태스크(제품과 무관한 작업) 표시색 — 오더 색과 구분되는 무채색 톤.
const DAILY_COLOR = { bg: "#ECECEC", accent: "#707070", text: "#2E2E2E" };

export function ProductionDashboard() {
  const queryClient = useQueryClient();
  const components = useQuery(dashboardComponentsQuery());
  const blocksQuery = useQuery(workBlocksQuery());
  const todayStr = toLocalDateString();
  const [date, setDate] = useState(() => toLocalDateString());
  const [showSessionNotes, setShowSessionNotes] = useState(false);
  const [workTabs, setWorkTabs] = useState<Record<string, string[][]>>(() => {
    try {
      const current = JSON.parse(localStorage.getItem("pilot.production.workTabs.v1") ?? "null");
      if (current) return current;
      const previous = JSON.parse(
        localStorage.getItem("pilot.production.secondMatrixRows.v1") ?? "{}",
      );
      return Object.fromEntries(Object.entries(previous).map(([day, ids]) => [day, [[], ids]]));
    } catch {
      return {};
    }
  });
  const [workTab, setWorkTab] = useState(0);
  const [workMenuId, setWorkMenuId] = useState<string | null>(null);
  const [recordRowId, setRecordRowId] = useState<string | null>(null);
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    try {
      localStorage.setItem("pilot.production.workTabs.v1", JSON.stringify(workTabs));
    } catch {
      // Storage can be unavailable in private sessions.
    }
  }, [workTabs]);
  const [warning, setWarning] = useState<string | null>(null);
  const dailyQuery = useQuery(dailyTasksQuery());
  const dailyTemplatesQuery = useQuery(dailyTaskTemplatesQuery());
  const mouldsData = useQuery(mouldsQuery());
  const [dailyName, setDailyName] = useState("");
  const [dailySave, setDailySave] = useState(false);
  // 2026-11-28 (#98) Quick Add 단계 — 비우면 지금 보고 있는 작업 탭(1차/2차…)을 따른다.
  const [dailyStage, setDailyStage] = useState("");

  const rows = useMemo(() => components.data ?? [], [components.data]);
  const blocks = useMemo(() => blocksQuery.data ?? [], [blocksQuery.data]);

  const rowById = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const blocksByRow = useMemo(() => {
    const map = new Map<string, WorkBlock[]>();
    for (const b of blocks) {
      const list = map.get(b.work_session_formula_version_id) ?? [];
      list.push(b);
      map.set(b.work_session_formula_version_id, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.part_no - b.part_no);
    return map;
  }, [blocks]);


  const isActive = (r: DashboardComponentRow) =>
    !["COMPLETED", "CANCELLED", "REJECTED"].includes(r.order.status);

  const mouldById = useMemo(
    () => new Map((mouldsData.data ?? []).map((m) => [m.id, m])),
    [mouldsData.data],
  );
  const baseWeightsData = useQuery(baseWeightsQuery());
  const baseWeightById = useMemo(
    () => new Map((baseWeightsData.data ?? []).map((b) => [b.id, b])),
    [baseWeightsData.data],
  );
  const sizeText = (r: DashboardComponentRow) => {
    const parts: string[] = [];
    const m = r.mouldId ? mouldById.get(r.mouldId) : null;
    if (m) parts.push(`${mouldAbbr(m)}${r.mouldQty ? ` ×${r.mouldQty}` : ""}`);
    const bw = r.baseWeightId ? baseWeightById.get(r.baseWeightId) : null;
    if (bw) parts.push(`${bw.name}${r.baseWeightQty ? ` ×${r.baseWeightQty}` : ""}`);
    // Never present nominal mould capacity as actual recipe production weight.
    // The saved target is authoritative; otherwise show the multiplier without
    // guessing grams from a reference mould's nominal fill weight.
    if (r.targetQuantityG != null && r.targetQuantityG > 0)
      parts.push(`${Math.round(r.targetQuantityG)}g`);
    if (r.multiplier && r.multiplier !== 1)
      parts.push(`배수 ×${Math.round(r.multiplier * 100) / 100}`);
    if (r.plannedDate) parts.push(`날짜 계획 ${r.plannedDate} · 시간 미정`);
    return parts.join(" · ");
  };

  const dayBlocks = useMemo(
    () =>
      blocks.filter((b) => b.block_date === date && rowById.has(b.work_session_formula_version_id)),
    [blocks, date, rowById],
  );
  const dateOnlyRows = useMemo(
    () => rows.filter((r) => isActive(r) && r.plannedDate === date && !blocksByRow.has(r.id)),
    [rows, date, blocksByRow],
  );
  const effectiveEnd = (b: WorkBlock) => toMin(b.end_time);
  const dailyTemplates = useMemo(() => dailyTemplatesQuery.data ?? [], [dailyTemplatesQuery.data]);
  const dayDailies = useMemo(
    () => (dailyQuery.data ?? []).filter((t) => t.task_date === date),
    [dailyQuery.data, date],
  );
  const dailyEnd = (t: DailyTask) => toMin(t.end_time);
  // YEON OS #4: Planner availability — read-only background context; never blocks scheduling.
  const [showPlanner, setShowPlanner] = usePlannerContextToggle();
  const plannerAvailability = usePlannerAvailability(date, true);
  const [timelineRange, setTimelineRange] = useTimelineRange();
  const [timelineSettingsOpen, setTimelineSettingsOpen] = useState(false);
  const [dailyStart, setDailyStart] = useState("");
  const [dailyMinutes, setDailyMinutes] = useState("30");
  // Where a daily task sits among production records: "time" (by start time) or before a work item.
  const [dailyPlacement, setDailyPlacement] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(localStorage.getItem("pilot.production.dailyPlacement.v1") ?? "{}");
    } catch {
      return {};
    }
  });
  const placeDaily = (id: string, value: string) =>
    setDailyPlacement((prev) => {
      const next = { ...prev, [id]: value };
      try {
        localStorage.setItem("pilot.production.dailyPlacement.v1", JSON.stringify(next));
      } catch {
        // Per-device convenience only.
      }
      return next;
    });
  const plannerSegments = showPlanner ? segmentsForDate(plannerAvailability.data, date) : null;

  // 타임라인 아래 WORK VIEW 등은 "그날 블록이 속한 세션들"을 기본으로 보여준다(날짜 기준 작업공간).
  const { batchBySelection, setBatch } = useProductionMerge(date);
  const workspaceSessions = useMemo(() => {
    // WORK VIEW / ADJUST QUANTITY는 선택한 날짜에 블록이 있는 컴포넌트만(세션별로 묶어서) 보여준다.
    const bySession = new Map<string, string[]>();
    const sorted = [...dayBlocks].sort((a, b) => a.start_time.localeCompare(b.start_time));
    const add = (rowId: string) => {
      const r = rowById.get(rowId);
      if (!r) return;
      const list = bySession.get(r.work_session_id) ?? [];
      if (!list.includes(rowId)) list.push(rowId);
      bySession.set(r.work_session_id, list);
    };
    for (const b of sorted) add(b.work_session_formula_version_id);
    for (const row of dateOnlyRows) add(row.id);
    // A shared weighing batch may include an order whose historical work block
    // was planned on another date. Show that source in this day's weighing sheet
    // without moving or changing any original timed production record.
    const activeIds = new Set([...bySession.values()].flat());
    const activeBatches = new Set(
      [...activeIds].map((id) => batchBySelection.get(id)).filter(Boolean),
    );
    for (const [selectionId, batchId] of batchBySelection) {
      if (activeBatches.has(batchId)) add(selectionId);
    }
    return [...bySession.entries()].map(([sid, rowIds]) => ({ sid, rowIds }));
  }, [dayBlocks, dateOnlyRows, rowById, batchBySelection]);
  // 합쳐진 WORK VIEW용: 타임라인 시간순으로 (세션 상관없이) 컴포넌트 열을 나열
  const dayWorkItems = useMemo(
    () =>
      workspaceSessions
        .flatMap(({ sid, rowIds }) => rowIds.map((rowId) => ({ sessionId: sid, rowId })))
        .sort((a, b) => {
          const first = (id: string) =>
            [...dayBlocks]
              .filter((x) => x.work_session_formula_version_id === id)
              .map((x) => x.start_time)
              .sort()[0] ?? "99:99";
          return first(a.rowId).localeCompare(first(b.rowId));
        }),
    [workspaceSessions, dayBlocks],
  );
  const storedTabs = workTabs[date] ?? [[], []];
  const activeTab = Math.min(workTab, storedTabs.length - 1);
  const itemsById = new Map(dayWorkItems.map((item) => [item.rowId, item]));
  const assigned = new Set(storedTabs.flat());
  const tabItems = keepProductionBatchesTogether(
    storedTabs.map((ids, index) => [
      ...ids.filter((id) => itemsById.has(id)),
      ...(index === 0
        ? dayWorkItems.filter((item) => !assigned.has(item.rowId)).map((item) => item.rowId)
        : []),
    ]),
    batchBySelection,
  ).map((ids) => ids.map((id) => itemsById.get(id)!));
  const activeItems = tabItems[activeTab] ?? [];
  const updateTabs = (next: string[][]) => setWorkTabs((prev) => ({ ...prev, [date]: next }));
  const taskQueries = useQueries({
    queries: workspaceSessions.map(({ sid }) => workSessionTasksQuery(sid)),
  });
  const tasksById = new Map(
    taskQueries.flatMap((query) => (query.data ?? []).map((task) => [task.id, task] as const)),
  );
  const tabByRow = new Map(
    tabItems.flatMap((items, index) => items.map((item) => [item.rowId, index] as const)),
  );
  const groupKeyForRow = (row: DashboardComponentRow) =>
    batchBySelection.has(row.id)
      ? `${tabByRow.get(row.id)}:${row.formulaVersionId}:${batchBySelection.get(row.id)}`
      : row.id;
  const stepKey = (block: WorkBlock) => block.step_name ?? `part-${block.part_no}`;
  const individualRecords = dayBlocks
    .flatMap((block) => {
      const row = rowById.get(block.work_session_formula_version_id);
      if (!row) return [];
      const task = block.work_session_task_id
        ? tasksById.get(block.work_session_task_id)
        : undefined;
      return [
        {
          block,
          row,
          start: task?.actual_started_at,
          end: task?.completed_at,
          done: task?.status === "DONE",
        },
      ];
    })
    .sort((a, b) => (a.start ?? "z").localeCompare(b.start ?? "z"));
  const groupedRecords = new Map<string, typeof individualRecords>();
  for (const record of individualRecords) {
    const key = `${groupKeyForRow(record.row)}:${stepKey(record.block)}`;
    const group = groupedRecords.get(key) ?? [];
    group.push(record);
    groupedRecords.set(key, group);
  }
  const productionRecords = [...groupedRecords.values()].flatMap((group) => {
    const recorded = group.filter((record) => record.start || record.end || record.done);
    // Keep independently recorded work visible when merging after work already took place.
    if (recorded.length > 1)
      return group.map((record) => ({
        ...record,
        rows: [record.row.id],
        mergedLabel: undefined,
      }));
    const primary = recorded[0] ?? group[0]!;
    return [
      {
        ...primary,
        rows: group.map((record) => record.row.id),
        mergedLabel:
          group.length > 1
            ? [...new Set(group.map((record) => record.row.order.order_number))].join(" + ")
            : undefined,
      },
    ];
  });
  const workGroups = tabItems.map((items) => {
    const groups = new Map<string, string[]>();
    for (const { rowId } of items) {
      const row = rowById.get(rowId);
      const key = row ? groupKeyForRow(row) : rowId;
      const members = groups.get(key) ?? [];
      members.push(rowId);
      groups.set(key, members);
    }
    return [...groups.values()];
  });
  // One order everywhere: the work tabs (1차, 2차 …) and their order drive the timeline chips,
  // the WORK VIEW columns and the production record list.
  const workPosition = new Map<string, number>();
  workGroups.flat().forEach((members, index) => {
    for (const id of members) workPosition.set(id, index);
  });
  const recordPosition = (record: { rows: string[] }) =>
    Math.min(...record.rows.map((id) => workPosition.get(id) ?? Number.MAX_SAFE_INTEGER));
  productionRecords.sort(
    (a, b) =>
      recordPosition(a) - recordPosition(b) ||
      a.block.block_date.localeCompare(b.block.block_date) ||
      a.block.start_time.localeCompare(b.block.start_time) ||
      (a.block.part_no ?? 0) - (b.block.part_no ?? 0),
  );
  const recordLane = (record: { rows: string[] }) => {
    const tabs = record.rows.flatMap((id) => tabByRow.get(id) ?? []);
    return tabs.length ? Math.min(...tabs) : 0;
  };
  // 2026-11-28 (#98) 데일리 작업의 작업 단계(0 = 1차). 탭 수보다 크면 마지막 탭에 둔다.
  const dailyLane = (task: DailyTask) =>
    Math.min(Math.max(0, (task.work_stage ?? 1) - 1), Math.max(0, workGroups.length - 1));
  const dailyById = new Map(dayDailies.map((task) => [task.id, task] as const));
  // Daily tasks sit right before the earliest work they are a prerequisite (선행) for; otherwise
  // before a chosen work item, or before the first open record of their stage (or later) planned
  // after them.
  const dailyPosition = (task: DailyTask, seen: Set<string> = new Set()): number => {
    const start = toMin(task.start_time);
    const tie = start / 10_000;
    seen.add(task.id);
    const targets = (task.prerequisite_for ?? []).flatMap((id) => {
      const position = workPosition.get(id);
      if (position != null) return [position - 0.5];
      const other = dailyById.get(id);
      return other && !seen.has(id) ? [dailyPosition(other, seen) - 0.05] : [];
    });
    if (targets.length) return Math.min(...targets) - 0.02 + tie / 100;
    const placed = dailyPlacement[task.id];
    if (placed && placed !== "time") {
      if (placed === "end") return 1e9 + 1;
      const position = workPosition.get(placed);
      if (position != null) return position - 0.5 + tie / 10;
    }
    const lane = dailyLane(task);
    const next = productionRecords.find(
      (record) =>
        !record.done &&
        recordLane(record) >= lane &&
        record.block.block_date === task.task_date &&
        toMin(record.block.start_time) > start,
    );
    return next ? recordPosition(next) - 0.5 + tie / 10 : 1e9 + tie;
  };
  // 선행 대상(컴포넌트 행 id) → 그 앞에 꼭 끝내야 하는 데일리 작업들.
  const prerequisitesByRow = new Map<string, DailyTask[]>();
  for (const task of dayDailies)
    for (const id of task.prerequisite_for ?? []) {
      const group = workGroups.flat().find((members) => members.includes(id)) ?? [id];
      for (const member of group)
        prerequisitesByRow.set(member, [...(prerequisitesByRow.get(member) ?? []), task]);
    }
  const prerequisitesFor = (rows: string[], block?: WorkBlock) =>
    [...new Set(rows.flatMap((id) => prerequisitesByRow.get(id) ?? []))].map((task) => ({
      name: task.name,
      // 선행 작업이 이 작업 시작 시각보다 늦게 끝나도록 잡혀 있으면 경고.
      late:
        !!block &&
        block.block_date === task.task_date &&
        toMin(task.end_time) > toMin(block.start_time),
    }));
  const timelineLanes = workGroups.flatMap((groups, tab) =>
    groups.length > 0 || productionRecords.some((record) => recordLane(record) === tab)
      ? [tab]
      : [],
  );
  if (!timelineLanes.length) timelineLanes.push(0);
  const moveWork = (rowId: string, target: number, position?: number) => {
    const source = tabByRow.get(rowId);
    const group =
      source == null ? undefined : workGroups[source]?.find((items) => items.includes(rowId));
    if (!group || !workGroups[target]) return;
    const reordered = workGroups.map((groups) => groups.filter((items) => items !== group));
    const destination = reordered[target]!;
    destination.splice(position ?? destination.length, 0, group);
    updateTabs(reordered.map((groups) => groups.flat()));
    setWorkTab(target);
  };
  // 2026-11-27 (#92) 두 단계 작업: 한 컴포넌트를 1차/2차 블록으로 나눴으면 기록에 단계를 붙이고,
  // 2차 기록에는 1차가 끝난 뒤 기다린 시간(예: 가나슈 숙성)을 보여준다.
  const stageInfo = (block: WorkBlock) => {
    const siblings = blocksByRow.get(block.work_session_formula_version_id) ?? [];
    if (siblings.length <= 1) return { label: undefined, waitFrom: undefined };
    const index = siblings.findIndex((b) => b.id === block.id);
    const previous = index > 0 ? siblings[index - 1] : undefined;
    const previousTask = previous?.work_session_task_id
      ? tasksById.get(previous.work_session_task_id)
      : undefined;
    return {
      label: block.step_name ?? `${block.part_no}차`,
      waitFrom: previousTask?.completed_at ?? undefined,
    };
  };
  const hasRunningRecord = productionRecords.some(
    (record) =>
      (record.start && !record.end && !record.done) ||
      (!record.start && !record.done && stageInfo(record.block).waitFrom),
  );
  useEffect(() => {
    if (!hasRunningRecord) return;
    const tick = () => setClock(new Date());
    tick();
    const timer = window.setInterval(tick, 15_000);
    return () => window.clearInterval(timer);
  }, [hasRunningRecord]);
  const { segments: availableSegments, fallback: rangeFallback } = timelineSegments(
    timelineRange,
    showPlanner,
    segmentsForDate(plannerAvailability.data, date),
  );
  const recordMinute = (stamp: string | Date) => {
    const instant = new Date(stamp);
    const actualDay = toLocalDateString(instant);
    if (actualDay < date) return 0;
    if (actualDay > date) return 1440;
    return toMin(formatTime(instant)) + instant.getSeconds() / 60;
  };
  const completeRecords = productionRecords.filter((record) => record.done);
  // 2026-11-27: 생산 기록에서 타이머(BAKE 등)가 시작됐거나 끝난 작업은 계량이 끝난 것으로 보고
  // WORK VIEW 계량 표에서 흐리게, 맨 뒤로 보낸다. 타이머는 생산 기록에서 그대로 돈다.
  const weighedRowIds = new Set(
    productionRecords.flatMap((record) => {
      const task = record.block.work_session_task_id
        ? tasksById.get(record.block.work_session_task_id)
        : undefined;
      const pastWeighing =
        record.done || (task ? readTimers(task).some((timer) => timer.started_at) : false);
      return pastWeighing ? record.rows : [];
    }),
  );
  // 2026-11-27 (#92, #94) 여러 단계 포뮬라: 행마다 타이머가 시작됐거나 끝난 가장 뒤 블록 번호.
  // 계량 표는 마지막 단계 블록까지 왔을 때만 타이머 기준 계량 완료로 본다.
  const recordPastWeighing = (record: (typeof productionRecords)[number]) => {
    const task = record.block.work_session_task_id
      ? tasksById.get(record.block.work_session_task_id)
      : undefined;
    return record.done || (task ? readTimers(task).some((timer) => timer.started_at) : false);
  };
  const weighedPartByRow = new Map<string, number>();
  for (const record of productionRecords) {
    if (!recordPastWeighing(record)) continue;
    const part = record.block.part_no ?? 1;
    for (const id of record.rows)
      weighedPartByRow.set(id, Math.max(weighedPartByRow.get(id) ?? 0, part));
  }
  // The right-hand production record list is a day-wide timeline, not a view of
  // the currently selected 1차/2차 work tab. Tabs only scope the editing workspace.
  const allDayItems = tabItems.flat();
  const openRecords = productionRecords.filter((record) => !record.done);
  const unrecordedDayItems = allDayItems.filter(
    (item) => !productionRecords.some((record) => record.rows.includes(item.rowId)),
  );
  const showQueue = date >= todayStr && (openRecords.length > 0 || unrecordedDayItems.length > 0);
  const focusRecord = (id: string) => {
    const index = tabItems.findIndex((items) => items.some((item) => item.rowId === id));
    if (index >= 0) setWorkTab(index);
    setRecordRowId(id);
  };
  const blockTitle = (b: WorkBlock, row: DashboardComponentRow) => {
    const siblings = blocksByRow.get(row.id) ?? [];
    // 같은 포뮬라를 두 번 만드는 경우를 구분하도록 몰드 · 수량 · 중량을 이름 옆에 붙인다.
    const size = sizeText(row);
    const name = size ? `${row.componentName} · ${size}` : row.componentName;
    if (siblings.length <= 1) return name;
    return b.step_name ? `${name} — ${b.step_name}` : `${name} (${b.part_no}차)`;
  };

  // TASK 시작시각이 처음 기록되면 세션 시작 시각만 남긴다(세션 상태 기능은 2026-11-13에 제거).
  const ensureSessionStarted = async (sessionId: string, iso: string) => {
    await supabase
      .from("work_sessions")
      .update({ started_at: iso })
      .eq("id", sessionId)
      .is("started_at", null);
    await queryClient.invalidateQueries({ queryKey: ["work_sessions"] });
    await queryClient.invalidateQueries({ queryKey: ["dashboard_components"] });
  };

  // ── DAILY TASKS(제품과 무관한 작업) ─────────────────────────────────────────
  const refreshDaily = async () => {
    await queryClient.invalidateQueries({ queryKey: ["daily_tasks"] });
    await queryClient.invalidateQueries({ queryKey: ["daily_task_templates"] });
  };
  const syncDaily = async (id: string) => {
    const err = await syncDailyTaskToPlanner(id);
    setWarning(err ? `플래너 동기화에 실패했어요: ${err}` : null);
  };

  const createDaily = useMutation({
    mutationFn: async (v: {
      name: string;
      startMin: number;
      endMin: number;
      day: string;
      template?: DailyTaskTemplate;
      saveToLibrary?: boolean;
      workStage?: number;
    }) => {
      const user_id = await currentUserId();
      let templateId = v.template?.id ?? null;
      if (!v.template && v.saveToLibrary) {
        const maxSort = dailyTemplates.reduce((m, t) => Math.max(m, t.sort_order), 0);
        const { data: tpl, error: tplErr } = await supabase
          .from("daily_task_templates")
          .insert({
            user_id,
            name: v.name,
            default_minutes: Math.max(SNAP_MIN, v.endMin - v.startMin),
            sort_order: maxSort + 1,
          })
          .select("id")
          .single();
        if (tplErr) throw tplErr;
        templateId = tpl.id;
      }
      const { data, error } = await supabase
        .from("daily_tasks")
        .insert({
          user_id,
          task_date: v.day,
          start_time: toTime(v.startMin),
          end_time: toTime(v.endMin),
          name: v.name,
          task_type: v.template?.task_type ?? null,
          note: v.template?.note ?? null,
          template_id: templateId,
          work_stage: v.workStage ?? 1,
        })
        .select("id")
        .single();
      if (error) throw error;
      await syncDaily(data.id);
      return data.id;
    },
    onSuccess: async () => {
      setDailyName("");
      setDailySave(false);
      await refreshDaily();
    },
  });

  const updateDaily = useMutation({
    mutationFn: async (v: {
      task: DailyTask;
      day?: string;
      startMin?: number;
      endMin?: number;
      name?: string;
      note?: string | null;
      orderId?: string | null;
      workStage?: number;
      prerequisiteFor?: string[];
    }) => {
      const { error } = await supabase
        .from("daily_tasks")
        .update({
          task_date: v.day ?? v.task.task_date,
          start_time: v.startMin !== undefined ? toTime(v.startMin) : v.task.start_time,
          end_time: v.endMin !== undefined ? toTime(v.endMin) : v.task.end_time,
          name: v.name ?? v.task.name,
          note: v.note !== undefined ? v.note : v.task.note,
          order_id: v.orderId !== undefined ? v.orderId : v.task.order_id,
          work_stage: v.workStage ?? v.task.work_stage,
          prerequisite_for: v.prerequisiteFor ?? v.task.prerequisite_for,
          updated_at: new Date().toISOString(),
        })
        .eq("id", v.task.id);
      if (error) throw error;
      await syncDaily(v.task.id);
    },
    onSuccess: refreshDaily,
  });

  const deleteDaily = useMutation({
    mutationFn: async (task: DailyTask) => {
      const err = await removeDailyTask(task.id);
      if (err) throw new Error(err);
    },
    onSuccess: async () => {
      setWarning(null);
      await refreshDaily();
    },
  });

  const firstError = [
    createDaily,
    updateDaily,
    deleteDaily,
  ].find((m) => m.isError)?.error;




  // 새 데일리 태스크 시작 시각 — 오늘 날짜를 보고 있으면 "생성하는 현재 시각"(2026-11-09 사용자
  // 요청), 다른 날짜면 그날 마지막 데일리 뒤(없으면 09:00)에 넣는다.
  const quickAddDaily = (
    name: string,
    minutes: number,
    template?: DailyTaskTemplate,
    explicitStart?: number,
  ) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const dur = Math.max(SNAP_MIN, Math.ceil(minutes / SNAP_MIN) * SNAP_MIN);
    const lastEnd = dayDailies.reduce((m, t) => Math.max(m, toMin(t.end_time)), 0);
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const baseMin = date === todayStr ? nowMin : lastEnd > 0 ? lastEnd : 9 * 60;
    const startMin = clamp(explicitStart ?? baseMin, DAY_START_MIN, DAY_END_MIN - dur);
    createDaily.mutate({
      name: trimmed,
      startMin,
      endMin: startMin + dur,
      day: date,
      ...(template ? { template } : {}),
      saveToLibrary: dailySave,
      workStage: dailyStage ? Number(dailyStage) : activeTab + 1,
    });
  };





  return (
    <div className="space-y-3">
      {(warning || firstError) && (
        <p className="border border-destructive px-3 py-2 font-mono text-xs text-destructive">
          {warning ?? (firstError as Error).message}
        </p>
      )}

      <section className="space-y-3" aria-label="생산 작업 공간">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Work View</h2>
          <div className="flex items-center gap-1">
            <button
              type="button"
              className={buttonClass}
              onClick={() => setDate(addDays(date, -1))}
            >
              ‹
            </button>
            <input
              aria-label="생산 날짜"
              className={inputClass}
              type="date"
              value={date}
              onChange={(event) => event.target.value && setDate(event.target.value)}
            />
            <button type="button" className={buttonClass} onClick={() => setDate(addDays(date, 1))}>
              ›
            </button>
          </div>
        </div>
        {date >= todayStr && (
          <div className="border border-border bg-card p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="label-caps text-xs">실제 작업 타임라인</h3>
              <button
                type="button"
                className={cn(buttonClass, timelineSettingsOpen && "bg-secondary")}
                aria-expanded={timelineSettingsOpen}
                onClick={() => setTimelineSettingsOpen((open) => !open)}
              >
                ⚙ 타임라인 설정
              </button>
            </div>
            {timelineSettingsOpen && (
              <TimelineSettingsPanel
                range={timelineRange}
                onRange={setTimelineRange}
                showPlanner={showPlanner}
                onShowPlanner={setShowPlanner}
                query={plannerAvailability}
                segments={plannerSegments}
                work={[
                  ...dayBlocks.map((b) => ({ start: toMin(b.start_time), end: effectiveEnd(b) })),
                  ...dayDailies.map((t) => ({ start: toMin(t.start_time), end: dailyEnd(t) })),
                ]}
                onClose={() => setTimelineSettingsOpen(false)}
              />
            )}
            <div className="mt-2 flex gap-2">
              {availableSegments.length > 0 && (
                <div className="w-12 shrink-0 space-y-1" aria-hidden>
                  <div className="font-mono text-[11px]">&nbsp;</div>
                  {timelineLanes.map((tab) => (
                    <div
                      key={tab}
                      className="label-caps h-7 text-[11px] leading-7 text-muted-foreground"
                    >
                      {tab + 1}차
                    </div>
                  ))}
                </div>
              )}
              <div className="flex min-w-0 flex-1 items-start gap-0 overflow-x-auto">
                {availableSegments.map((segment) => {
                  const start = toMin(segment.start);
                  const duration = toMin(segment.end) - start;
                  if (duration <= 0) return null;
                  return (
                    <div
                      key={segment.start}
                      className="min-w-0 shrink-0 space-y-1"
                      style={{
                        flexBasis: `${(duration / availableSegments.reduce((total, item) => total + Math.max(0, toMin(item.end) - toMin(item.start)), 0)) * 100}%`,
                      }}
                    >
                      <div className="flex justify-between font-mono text-[11px]">
                        <span>{segment.start}</span>
                        <span>{segment.end}</span>
                      </div>
                      {timelineLanes.map((tab) => (
                        <div
                          key={tab}
                          className={cn(
                            "relative h-7 border-r border-background",
                            "state" in segment && segment.state === "available"
                              ? "bg-[#A9B79B]/30"
                              : "state" in segment && segment.state === "busy"
                                ? "bg-[#BDBDB8]/60"
                                : "state" in segment && segment.state === "check"
                                  ? "bg-[#E8DFA8]/50"
                                  : "state" in segment && segment.state === "unknown"
                                    ? "bg-muted"
                                    : "bg-muted",
                          )}
                          title={
                            "state" in segment
                              ? `${segment.start}–${segment.end} · ${segment.state}`
                              : undefined
                          }
                        >
                          {productionRecords.flatMap((record) => {
                            if (!record.start || recordLane(record) !== tab) return [];
                            const from = Math.max(start, recordMinute(record.start));
                            const until = Math.min(
                              start + duration,
                              recordMinute(record.end ?? clock),
                            );
                            if (until <= from) return [];
                            return (
                              <button
                                key={record.block.id}
                                type="button"
                                title={record.row.componentName}
                                className={cn(
                                  "absolute inset-y-0 truncate border border-border px-1 text-xs",
                                  record.done
                                    ? "bg-secondary"
                                    : "bg-primary text-primary-foreground",
                                )}
                                style={{
                                  left: `${((from - start) * 100) / duration}%`,
                                  width: `${((until - from) * 100) / duration}%`,
                                }}
                                onClick={() => focusRecord(record.row.id)}
                              >
                                {record.row.componentName}
                              </button>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>
            {rangeFallback && availableSegments.length > 0 && (
              <p className="mt-1 text-[11px] text-muted-foreground">
                Planner 가용시간이 없어 기본 시간({timelineRange.start}–{timelineRange.end})으로
                보여요
              </p>
            )}
            {!availableSegments.length && (
              <p className="mt-1 text-xs text-muted-foreground">
                표시할 시간이 없어요 · 타임라인 설정에서 범위를 지정하세요
              </p>
            )}
            {productionRecords
              .filter(
                (record) =>
                  record.start &&
                  !availableSegments.some(
                    ({ start, end }) =>
                      toMin(start) <= recordMinute(record.start!) &&
                      toMin(end) >= recordMinute(record.end ?? clock),
                  ),
              )
              .map((record) => (
                <button
                  type="button"
                  key={record.block.id}
                  className="mr-2 text-xs underline"
                  onClick={() => focusRecord(record.row.id)}
                >
                  가용시간 외 · {record.row.componentName} · {formatTime(record.start!)}
                  {record.end ? `–${formatTime(record.end)}` : ""}
                </button>
              ))}
            <div className="mt-2 space-y-1">
              {workGroups.map((groups, tab) => {
                const laneDailies = dayDailies.filter((task) => dailyLane(task) === tab);
                return groups.length === 0 && laneDailies.length === 0 ? null : (
                  <div key={tab} className="flex flex-wrap items-center gap-1">
                    <span className="label-caps w-12 shrink-0 text-[11px] text-muted-foreground">
                      {tab + 1}차
                    </span>
                    {[
                      ...laneDailies.map((task) => ({
                        position: dailyPosition(task),
                        node: (
                          <span
                            key={task.id}
                            className="border border-border bg-background px-2 py-1 text-xs"
                            style={{ borderLeft: `3px solid ${DAILY_COLOR.accent}` }}
                            title={`${task.start_time.slice(0, 5)}–${task.end_time.slice(0, 5)}`}
                          >
                            <span className="label-caps mr-1 text-[9px] text-muted-foreground">
                              {(task.prerequisite_for ?? []).length ? "선행" : "DAILY"}
                            </span>
                            {task.name}
                          </span>
                        ),
                      })),
                      ...groups.map((members, index) => {
                        const rowId = members[0]!;
                        const row = rowById.get(rowId);
                        const codes = [
                          ...new Set(
                            members
                              .map((id) => rowById.get(id)?.order.order_number)
                              .filter(Boolean),
                          ),
                        ].join(" + ");
                        const open = workMenuId === rowId;
                        return {
                          position: workPosition.get(rowId) ?? index,
                          node: (
                            <div key={rowId} className="relative">
                              <button
                                type="button"
                                className={cn(buttonClass, open && "bg-secondary")}
                                aria-expanded={open}
                                onClick={() => {
                                  setWorkMenuId(open ? null : rowId);
                                  focusRecord(rowId);
                                }}
                              >
                                {index + 1} · {row?.componentName}{" "}
                                <span className="text-muted-foreground">{codes}</span>
                                {prerequisitesFor(members).length > 0 && (
                                  <span className="ml-1 text-[10px] text-muted-foreground">
                                    ← 선행{" "}
                                    {prerequisitesFor(members)
                                      .map((p) => p.name)
                                      .join(", ")}
                                  </span>
                                )}{" "}
                                ▾
                              </button>
                              {open && (
                                <div
                                  className="absolute left-0 z-30 mt-1 w-44 space-y-2 border border-border bg-card p-2 shadow-md"
                                  onKeyDown={(event) => {
                                    if (event.key === "Escape") setWorkMenuId(null);
                                  }}
                                >
                                  <label className="block space-y-1 text-xs">
                                    작업 탭
                                    <select
                                      className="block w-full border border-border bg-background p-1"
                                      value={tab}
                                      onChange={(event) =>
                                        moveWork(rowId, Number(event.target.value))
                                      }
                                    >
                                      {workGroups.map((_, target) => (
                                        <option key={target} value={target}>
                                          {target + 1}차 작업
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                  <label className="block space-y-1 text-xs">
                                    탭 안 작업 순서
                                    <select
                                      className="block w-full border border-border bg-background p-1"
                                      value={groups.indexOf(members)}
                                      onChange={(event) => {
                                        moveWork(rowId, tab, Number(event.target.value));
                                        setWorkMenuId(null);
                                      }}
                                    >
                                      {groups.map((_, position) => (
                                        <option key={position} value={position}>
                                          {position + 1}번째
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                </div>
                              )}
                            </div>
                          ),
                        };
                      }),
                    ]
                      .sort((a, b) => a.position - b.position)
                      .map((entry) => entry.node)}
                  </div>
                );
              })}
            </div>
          </div>
        )}
        <div className={cn("grid gap-3", date >= todayStr && "xl:grid-cols-[minmax(0,1fr)_20rem]")}>
          {date >= todayStr && (
            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap gap-1" aria-label="계량 작업">
                {tabItems.map((items, index) => (
                  <button
                    type="button"
                    key={index}
                    aria-pressed={activeTab === index}
                    className={cn(buttonClass, activeTab === index && "bg-secondary font-semibold")}
                    onClick={() => setWorkTab(index)}
                  >
                    {index + 1}차 작업 · {items.length}
                  </button>
                ))}
                <button
                  type="button"
                  aria-label="작업 탭 추가"
                  className={buttonClass}
                  onClick={() => {
                    updateTabs([...storedTabs, []]);
                    setWorkTab(storedTabs.length);
                  }}
                >
                  ＋
                </button>
              </div>
              {activeItems.length ? (
                <DayWorkView
                  part="WORK_VIEW"
                  weighedIds={weighedRowIds}
                  weighedPartByRow={weighedPartByRow}
                  key={`${date}-${activeTab}`}
                  items={activeItems}
                  batchBySelection={batchBySelection}
                  onSetBatch={setBatch}
                  labels={Object.fromEntries(rows.map((row) => [row.id, row.order.order_number]))}
                  onSelectColumn={focusRecord}
                  onColumnOrder={(ids) => {
                    const current = activeItems.map((item) => item.rowId);
                    const ordered = [...new Set(ids)].filter((id) => current.includes(id));
                    updateTabs(
                      tabItems.map((items, index) =>
                        index === activeTab
                          ? [...ordered, ...current.filter((id) => !ordered.includes(id))]
                          : items.map((item) => item.rowId),
                      ),
                    );
                  }}
                />
              ) : (
                <p className="text-xs text-muted-foreground">컴포넌트를 이 작업 탭에 배정하세요.</p>
              )}
            </div>
          )}
          <aside className="space-y-2 min-w-0">
            {date >= todayStr && (
              <section className="space-y-2 border border-border bg-card p-3">
                <h3 className="label-caps text-xs">DAILY TASK · QUICK ADD</h3>
                <form
                  className="flex flex-wrap items-end gap-1.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    quickAddDaily(
                      dailyName,
                      Number(dailyMinutes) || DEFAULT_DURATION_MIN,
                      undefined,
                      dailyStart ? toMin(dailyStart) : undefined,
                    );
                    setDailyStart("");
                  }}
                >
                  <input
                    aria-label="데일리 작업 이름"
                    className={cn(inputClass, "min-w-0 flex-1")}
                    placeholder="작업 이름 (예: 오븐 청소)"
                    value={dailyName}
                    onChange={(e) => setDailyName(e.target.value)}
                  />
                  <input
                    type="time"
                    aria-label="데일리 작업 시작"
                    title="비우면 지금(오늘) 또는 마지막 데일리 뒤"
                    className={inputClass}
                    value={dailyStart}
                    onChange={(e) => setDailyStart(e.target.value)}
                  />
                  <input
                    type="number"
                    min={SNAP_MIN}
                    step={SNAP_MIN}
                    aria-label="데일리 작업 시간(분)"
                    className={cn(inputClass, "!w-16")}
                    value={dailyMinutes}
                    onChange={(e) => setDailyMinutes(e.target.value)}
                  />
                  <select
                    aria-label="데일리 작업 단계"
                    title="몇 차 작업에 넣을지 · 기본은 지금 보고 있는 작업 탭"
                    className={cn(inputClass, "!w-20")}
                    value={dailyStage || String(activeTab + 1)}
                    onChange={(e) => setDailyStage(e.target.value)}
                  >
                    {storedTabs.map((_, index) => (
                      <option key={index} value={index + 1}>
                        {index + 1}차
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className={buttonClass}
                    disabled={createDaily.isPending || !dailyName.trim()}
                  >
                    + ADD
                  </button>
                  <label className="flex w-full items-center gap-1.5 text-[11px] text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={dailySave}
                      onChange={(e) => setDailySave(e.target.checked)}
                    />
                    라이브러리에도 저장
                  </label>
                </form>
                {dailyTemplates.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {dailyTemplates.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        className={cn(buttonClass, "text-[11px]")}
                        style={{ borderLeft: `3px solid ${DAILY_COLOR.accent}` }}
                        disabled={createDaily.isPending}
                        onClick={() =>
                          quickAddDaily(
                            t.name,
                            t.default_minutes,
                            t,
                            dailyStart ? toMin(dailyStart) : undefined,
                          )
                        }
                      >
                        + {t.name} · {t.default_minutes}분
                      </button>
                    ))}
                  </div>
                )}
                {(createDaily.error || updateDaily.error || deleteDaily.error) && (
                  <p role="alert" className="text-xs text-destructive">
                    {(createDaily.error ?? updateDaily.error ?? deleteDaily.error)?.message}
                  </p>
                )}
              </section>
            )}
            {(showQueue || (date >= todayStr && dayDailies.length > 0)) && (
              <section className="border border-border bg-card p-3">
                <h3 className="font-semibold">생산 기록</h3>
                {[
                  ...openRecords.map((record) => ({
                    position: recordPosition(record),
                    node: (
                      <ProductionBlockRecord
                        key={record.block.id}
                        block={record.block}
                        row={record.row}
                        title={blockTitle(record.block, record.row)}
                        active={recordRowId != null && record.rows.includes(recordRowId)}
                        mergedLabel={record.mergedLabel}
                        stage={stageInfo(record.block)}
                        now={clock}
                        prerequisites={prerequisitesFor(record.rows, record.block)}
                        onStarted={ensureSessionStarted}
                      />
                    ),
                  })),
                  ...unrecordedDayItems.map((item) => ({
                    position: recordPosition({ rows: [item.rowId] }),
                    node: (
                      <p key={item.rowId} className="py-1 text-xs">
                        {rowById.get(item.rowId)?.componentName} · 시간 미정
                        {prerequisitesFor([item.rowId]).map((p) => (
                          <span key={p.name} className="ml-1 text-[10px] text-muted-foreground">
                            ← 선행 · {p.name}
                          </span>
                        ))}
                      </p>
                    ),
                  })),
                  ...dayDailies.map((task) => ({
                    position: dailyPosition(task),
                    node: (
                      <DailyRecordRow
                        key={task.id}
                        task={task}
                        placement={dailyPlacement[task.id] ?? "time"}
                        workItems={workGroups.flat().map((members, index) => {
                          const row = rowById.get(members[0]!);
                          return {
                            id: members[0]!,
                            label: `${index + 1}. ${row?.componentName ?? ""} ${row?.order.order_number ?? ""}`,
                          };
                        })}
                        stage={task.work_stage ?? 1}
                        stageCount={Math.max(storedTabs.length, task.work_stage ?? 1)}
                        targets={[
                          ...workGroups.flatMap((groups, tab) =>
                            groups.map((members) => {
                              const row = rowById.get(members[0]!);
                              return {
                                id: members[0]!,
                                group: `${tab + 1}차`,
                                label: `${row?.componentName ?? ""} ${row?.order.order_number ?? ""}`,
                              };
                            }),
                          ),
                          ...dayDailies
                            .filter((other) => other.id !== task.id)
                            .map((other) => ({
                              id: other.id,
                              group: "DAILY",
                              label: other.name,
                            })),
                        ]}
                        onStage={(workStage) => updateDaily.mutate({ task, workStage })}
                        onPrerequisites={(prerequisiteFor) =>
                          updateDaily.mutate({ task, prerequisiteFor })
                        }
                        busy={updateDaily.isPending || deleteDaily.isPending}
                        onPlace={(value) => placeDaily(task.id, value)}
                        onTime={(startMin, endMin) =>
                          updateDaily.mutate({ task, startMin, endMin })
                        }
                        onDelete={() => {
                          if (confirm(`${task.name} 데일리 작업을 삭제할까요?`))
                            deleteDaily.mutate(task);
                        }}
                      />
                    ),
                  })),
                ]
                  // Stable sort keeps a split component's parts in timeline order.
                  .sort((a, b) => a.position - b.position)
                  .map((entry) => entry.node)}
              </section>
            )}
            <section className="border border-border bg-card p-3">
              <h3 className="font-semibold">완료 목록 · {completeRecords.length}</h3>
              {completeRecords.map(({ block, row, rows, mergedLabel }) => (
                <ProductionBlockRecord
                  key={block.id}
                  block={block}
                  row={row}
                  title={blockTitle(block, row)}
                  active={recordRowId != null && rows.includes(recordRowId)}
                  mergedLabel={mergedLabel}
                  stage={stageInfo(block)}
                  now={clock}
                  onStarted={ensureSessionStarted}
                />
              ))}
            </section>
            {date < todayStr && productionRecords.some((record) => !record.done) && (
              <section className="border border-border bg-card p-3">
                <h3 className="font-semibold">생산 기록</h3>
                {productionRecords
                  .filter((record) => !record.done)
                  .map(({ block, row, rows, mergedLabel }) => (
                    <ProductionBlockRecord
                      key={block.id}
                      block={block}
                      row={row}
                      title={blockTitle(block, row)}
                      active={recordRowId != null && rows.includes(recordRowId)}
                      mergedLabel={mergedLabel}
                      stage={stageInfo(block)}
                      now={clock}
                      onStarted={ensureSessionStarted}
                    />
                  ))}
              </section>
            )}
          </aside>
        </div>
      </section>

      {/* ── 세션 메모 ── */}
      {workspaceSessions.length > 0 ? (
        <>
          <details
            className="border border-border bg-card"
            onToggle={(e) => setShowSessionNotes(e.currentTarget.open)}
          >
            <summary className="label-caps cursor-pointer px-3 py-2 text-xs">세션 메모</summary>
            <p className="px-3 pb-2 text-xs text-muted-foreground">
              세션 전체 메모입니다. 생산 수량과 기록은 위 컴포넌트 행에서 관리하세요.
            </p>
            {showSessionNotes &&
              workspaceSessions.map(({ sid, rowIds }) => (
                <div key={sid} className="border-t border-border p-3">
                  <p className="mb-2 font-mono text-xs">
                    {[
                      ...new Set(
                        rows
                          .filter((r) => r.work_session_id === sid)
                          .map((r) => r.order.order_number),
                      ),
                    ].join(" / ")}
                  </p>
                  <WorkSessionWorkspace sessionId={sid} rowIds={rowIds} embedded />
                </div>
              ))}
          </details>
        </>
      ) : null}
      {/* Planner owns shopping items; bottom of Work Session Dashboard. */}
      <PlannerShoppingPanel date={date} />
    </div>
  );
}

/** WANN project/task hierarchy: production records mount only when their row is open. */
function ProductionBlockRecord({
  block,
  row,
  title,
  active,
  onStarted,
  mergedLabel,
  stage,
  now,
  prerequisites,
}: {
  block: WorkBlock;
  row: DashboardComponentRow;
  title: string;
  active: boolean;
  onStarted: (sessionId: string, iso: string) => void | Promise<void>;
  /** 병합 컴포넌트의 한 벌 기록 — 이 기록이 함께 다루는 오더들 */
  mergedLabel?: string | undefined;
  /** 1차/2차로 나눈 작업의 단계 표시와, 앞 단계가 끝난 시각(2차 대기 시간 계산용, #92) */
  stage?: { label: string | undefined; waitFrom: string | undefined } | undefined;
  now?: Date | undefined;
  /** 이 작업 전에 꼭 끝내야 하는 데일리 작업(선행, #98) */
  prerequisites?: { name: string; late: boolean }[] | undefined;
}) {
  const tasks = useQuery(workSessionTasksQuery(row.work_session_id));
  const task = tasks.data?.find((item) => item.id === block.work_session_task_id);
  const [expanded, setExpanded] = useState(active || task?.status === "IN_PROGRESS");
  useEffect(() => {
    if (active) setExpanded(true);
  }, [active]);
  // 앞 단계가 끝난 뒤 이 단계를 시작하기까지 기다린 시간 — 시작 전이면 지금까지 기다린 시간.
  const waitText = (() => {
    if (!stage?.waitFrom) return null;
    const from = new Date(stage.waitFrom).getTime();
    const to = task?.actual_started_at
      ? new Date(task.actual_started_at).getTime()
      : (now ?? new Date()).getTime();
    const minutes = Math.max(0, Math.round((to - from) / 60_000));
    const span = `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
    return task?.actual_started_at
      ? `앞 단계 후 대기 ${span}`
      : `앞 단계 ${formatTime(stage.waitFrom)} 끝 · 대기 ${span}`;
  })();
  return (
    <div className="border-b border-border/50 last:border-0">
      <div className="flex items-center gap-2">
        {task && task.status !== "DONE" && (
          <div className="shrink-0">
            <BlockTimerChip block={block} row={row} onStarted={onStarted} part="timer" />
          </div>
        )}
        <button
          type="button"
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center gap-2 py-2 text-left text-xs"
          onClick={() => setExpanded((v) => !v)}
        >
          <span aria-hidden="true">{expanded ? "▾" : "▸"}</span>
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            {row.componentName} · {mergedLabel ?? row.order.order_number}
            {stage?.label && (
              <span className="label-caps ml-1 border border-border px-1 text-[10px]">
                {stage.label}
              </span>
            )}
            {waitText && (
              <span className="mt-0.5 block text-[10px] text-muted-foreground">{waitText}</span>
            )}
            {prerequisites?.map((prerequisite) => (
              <span
                key={prerequisite.name}
                className={cn(
                  "mt-0.5 block text-[10px]",
                  prerequisite.late ? "text-destructive" : "text-muted-foreground",
                )}
              >
                ← 선행 · {prerequisite.name}
                {prerequisite.late && " · ⚠ 이 작업 시작보다 늦게 끝나요"}
              </span>
            ))}
          </span>
          <span className="shrink-0 text-muted-foreground">
            {task?.actual_started_at
              ? `${formatTime(task.actual_started_at)}–${task.completed_at ? formatTime(task.completed_at) : "진행 중"}`
              : "시작 전"}
          </span>
        </button>
      </div>
      {expanded && (
        <BlockTaskDetails
          block={block}
          row={row}
          title={title}
          onStarted={onStarted}

          embedded
        />
      )}
    </div>
  );
}

/** A daily task (not tied to an order) shown between production records. */
function DailyRecordRow({
  task,
  placement,
  workItems,
  stage,
  stageCount,
  targets,
  onStage,
  onPrerequisites,
  busy,
  onPlace,
  onTime,
  onDelete,
}: {
  task: DailyTask;
  placement: string;
  workItems: { id: string; label: string }[];
  /** 작업 단계(1 = 1차), 고를 수 있는 단계 수 (#98) */
  stage: number;
  stageCount: number;
  /** 선행으로 지정할 수 있는 대상 — 그날 작업 탭의 컴포넌트와 다른 데일리 작업 */
  targets: { id: string; group: string; label: string }[];
  onStage: (stage: number) => void;
  onPrerequisites: (ids: string[]) => void;
  busy: boolean;
  onPlace: (value: string) => void;
  onTime: (startMin: number, endMin: number) => void;
  onDelete: () => void;
}) {
  const start = toMin(task.start_time);
  const duration = Math.max(SNAP_MIN, toMin(task.end_time) - start);
  const chosen = new Set(task.prerequisite_for ?? []);
  const chosenTargets = targets.filter((target) => chosen.has(target.id));
  const groups = [...new Set(targets.map((target) => target.group))];
  const toggle = (ids: string[], on: boolean) => {
    const next = new Set(chosen);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    onPrerequisites(targets.map((target) => target.id).filter((id) => next.has(id)));
  };
  return (
    <div
      className="my-1 space-y-1 border border-border bg-background p-1.5 text-xs"
      style={{ borderLeft: `3px solid ${DAILY_COLOR.accent}` }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 font-medium [overflow-wrap:anywhere]">
          <span className="label-caps mr-1 text-[9px] text-muted-foreground">DAILY</span>
          {task.name}
        </span>
        <button
          type="button"
          aria-label={`${task.name} 삭제`}
          className="px-1 text-muted-foreground hover:text-foreground"
          disabled={busy}
          onClick={onDelete}
        >
          ✕
        </button>
      </div>
      {/shop(ping)?|쇼핑|장보기/i.test(task.name) && (
        <details className="border border-border/70 bg-card">
          <summary className="cursor-pointer px-2 py-1.5 text-xs font-medium">
            ▾ Planner Shopping List · 목록 / 체크 / 빠른 추가
          </summary>
          <PlannerShoppingPanel date={task.task_date} compact />
        </details>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          type="time"
          aria-label={`${task.name} 시작`}
          className={cn(inputClass, "!w-24")}
          defaultValue={task.start_time.slice(0, 5)}
          key={task.start_time}
          disabled={busy}
          onBlur={(e) => {
            if (!e.target.value) return;
            const next = clamp(toMin(e.target.value), DAY_START_MIN, DAY_END_MIN - duration);
            if (next !== start) onTime(next, next + duration);
          }}
        />
        <span className="font-mono text-[11px] text-muted-foreground">
          –{toTime(start + duration).slice(0, 5)} · {duration}분
        </span>
        <select
          aria-label={`${task.name} 단계`}
          className="border border-border bg-background p-0.5 text-[11px]"
          value={stage}
          disabled={busy}
          onChange={(e) => onStage(Number(e.target.value))}
        >
          {Array.from({ length: stageCount }, (_, index) => (
            <option key={index} value={index + 1}>
              {index + 1}차
            </option>
          ))}
        </select>
        <select
          aria-label={`${task.name} 순서`}
          className="min-w-0 flex-1 border border-border bg-background p-0.5 text-[11px]"
          value={chosenTargets.length ? "time" : placement}
          disabled={chosenTargets.length > 0}
          title={chosenTargets.length ? "선행 대상 바로 앞에 놓여요" : undefined}
          onChange={(e) => onPlace(e.target.value)}
        >
          <option value="time">시간 순</option>
          {workItems.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label} 앞
            </option>
          ))}
          <option value="end">맨 끝</option>
        </select>
      </div>
      {chosenTargets.length > 0 && (
        <p className="text-[11px] text-muted-foreground">
          → 먼저 끝낼 것: {chosenTargets.map((target) => target.label.trim()).join(", ")}
        </p>
      )}
      {targets.length > 0 && (
        <details className="border border-border/70 bg-card">
          <summary className="cursor-pointer px-2 py-1 text-[11px]">
            선행 작업으로 지정 · {chosenTargets.length}개
          </summary>
          <div className="space-y-1.5 px-2 pb-2">
            <p className="text-[10px] text-muted-foreground">
              이 작업을 먼저 끝내야 하는 작업을 고르세요.
            </p>
            {groups.map((group) => {
              const ids = targets.filter((t) => t.group === group).map((t) => t.id);
              const all = ids.every((id) => chosen.has(id));
              return (
                <div key={group} className="space-y-0.5">
                  <div className="flex items-center justify-between">
                    <span className="label-caps text-[10px] text-muted-foreground">{group}</span>
                    {group !== "DAILY" && (
                      <button
                        type="button"
                        className="text-[10px] underline"
                        disabled={busy}
                        onClick={() => toggle(ids, !all)}
                      >
                        {all ? `${group} 전체 해제` : `${group} 전체`}
                      </button>
                    )}
                  </div>
                  {targets
                    .filter((target) => target.group === group)
                    .map((target) => (
                      <label key={target.id} className="flex items-center gap-1.5 text-[11px]">
                        <input
                          type="checkbox"
                          checked={chosen.has(target.id)}
                          disabled={busy}
                          onChange={(e) => toggle([target.id], e.target.checked)}
                        />
                        <span className="[overflow-wrap:anywhere]">{target.label}</span>
                      </label>
                    ))}
                </div>
              );
            })}
          </div>
        </details>
      )}
    </div>
  );
}
