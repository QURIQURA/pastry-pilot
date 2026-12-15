import { supabase } from "@/integrations/supabase/client";
import { lockedSelectionIds, type LockSelection } from "@/lib/version-lock";

/**
 * 2026-11-13 사용자 확정 — 레시피는 상태와 무관하게 "버전 번호가 가장 높은 것"이 항상 우선.
 * 진행 중인(완료·취소 아닌) 오더/세션의 컴포넌트 행과 제품의 하위 컴포넌트가 낡은 버전에 머물러 있으면
 * 최신 버전으로 옮긴다. 계량 진행 상태/작업 재료 연결은 같은 재료(ingredient_id)끼리 새 버전 줄로 옮겨 준다.
 * 새 버전이 없으면 아무 일도 하지 않는다. 바뀐 행 수를 돌려준다.
 * 2026-12-14 — 계량·작업이 이미 시작된 행은 그 버전에 잠근다(version-lock.ts). 진행 중 생산의 숫자가 바뀌지 않게.
 * 2026-12-15 (#112) — 아직 적용(PROMOTED)되지 않은 R&D 실험 버전은 "최신"으로 치지 않는다(실험을 시작해도
 * 진행 중 주문·제품이 따라가지 않음). 이미 실험 버전을 따라간 행은 적용 버전으로 되돌린다. 단, 생산 세션에서
 * "R&D 실험으로 전환"한 행(진행 중 실험 버전 + version_pinned)은 일부러 실험 중인 것이므로 그대로 둔다.
 */
export async function followLatestVersions(): Promise<number> {
  const [vers, exps] = await Promise.all([
    supabase.from("formula_versions").select("id, formula_id, version_number"),
    supabase.from("formula_experiments").select("version_id, status").not("version_id", "is", null),
  ]);
  if (vers.error) throw vers.error;
  if (exps.error) throw exps.error;
  const experimentOnly = new Set<string>(); // 아직 적용 안 된 실험 버전 — 최신 후보에서 뺀다
  const openTrial = new Set<string>(); // 진행 중(OPEN) 실험 버전
  for (const e of exps.data ?? []) {
    if (!e.version_id || e.status === "PROMOTED") continue;
    experimentOnly.add(e.version_id);
    if (e.status === "OPEN") openTrial.add(e.version_id);
  }
  const latest = new Map<string, { id: string; n: number }>();
  const formulaOf = new Map<string, string>();
  for (const v of vers.data ?? []) {
    formulaOf.set(v.id, v.formula_id);
    if (experimentOnly.has(v.id)) continue;
    const cur = latest.get(v.formula_id);
    if (!cur || v.version_number > cur.n)
      latest.set(v.formula_id, { id: v.id, n: v.version_number });
  }
  const target = (versionId: string | null) => {
    if (!versionId) return null;
    const f = formulaOf.get(versionId);
    const l = f ? latest.get(f) : undefined;
    return l && l.id !== versionId ? l.id : null;
  };

  let changed = 0;

  // 1) 진행 중 세션의 컴포넌트 행
  const sel = await supabase
    .from("work_session_formula_versions")
    .select(
      "id, work_session_id, formula_version_id, version_pinned, work_sessions!inner(status, orders(status, dietary_build_id))",
    )
    .is("parent_selection_id", null);
  if (sel.error) throw sel.error;
  type Sel = {
    id: string;
    work_session_id: string;
    formula_version_id: string;
    version_pinned: boolean | null;
    work_sessions: {
      status: string;
      orders: { status: string; dietary_build_id: string | null } | null;
    } | null;
  };
  const candidates = ((sel.data ?? []) as unknown as Sel[]).filter((r) => {
    const ws = r.work_sessions;
    if (!ws) return false;
    if (ws.orders && ["COMPLETED", "CANCELLED"].includes(ws.orders.status)) return false;
    if (ws.orders?.dietary_build_id) return false; // 식이 Build가 버전을 지정하므로 건드리지 않는다
    if (r.version_pinned && openTrial.has(r.formula_version_id)) return false; // 세션에서 실험으로 전환한 행
    return target(r.formula_version_id) !== null;
  });
  const locked = candidates.length ? await findLockedSelections(candidates) : new Set<string>();
  for (const r of candidates) {
    if (locked.has(r.id)) continue; // 생산 시작됨 → 버전 잠금
    const next = target(r.formula_version_id);
    if (!next) continue;
    const { error } = await supabase
      .from("work_session_formula_versions")
      .update({ formula_version_id: next, version_pinned: false })
      .eq("id", r.id);
    if (error) continue;
    changed += 1;
    await remapLines(r.id, r.formula_version_id, next);
  }

  // 2) 제품의 하위 컴포넌트(고정된 버전)
  const pcs = await supabase
    .from("product_components")
    .select("id, formula_version_id")
    .not("formula_version_id", "is", null);
  if (pcs.error) throw pcs.error;
  for (const pc of pcs.data ?? []) {
    const next = target(pc.formula_version_id);
    if (!next) continue;
    const { error } = await supabase
      .from("product_components")
      .update({ formula_version_id: next })
      .eq("id", pc.id);
    if (!error) changed += 1;
  }
  return changed;
}

/**
 * 바꿀 후보 행 중 생산(계량·작업)이 시작된 행. 조회가 실패하면 안전하게 전부 잠근 것으로 본다
 * (잘못 옮기는 것보다 한 번 덜 옮기는 편이 낫다 — 다음 실행에서 다시 판단).
 */
export async function findLockedSelections(rows: LockSelection[]): Promise<Set<string>> {
  const ids = rows.map((r) => r.id);
  const sessionIds = [...new Set(rows.map((r) => r.work_session_id))];
  const [progress, blocks, tasks] = await Promise.all([
    supabase
      .from("work_session_progress")
      .select("work_session_formula_version_id, status")
      .in("work_session_formula_version_id", ids)
      .neq("status", "NOT_STARTED"),
    supabase
      .from("work_blocks")
      .select("work_session_formula_version_id, work_session_task_id")
      .in("work_session_formula_version_id", ids),
    supabase
      .from("work_session_tasks")
      .select("id, work_session_id, formula_version_id, status, actual_started_at, timers")
      .in("work_session_id", sessionIds),
  ]);
  if (progress.error || blocks.error || tasks.error) return new Set(ids);
  return lockedSelectionIds({
    selections: rows,
    progress: progress.data ?? [],
    blocks: blocks.data ?? [],
    tasks: tasks.data ?? [],
  });
}

/**
 * 이 배합 버전을 쓰는 진행 중(완료·취소 아닌) 생산 중에서 이미 계량·작업이 시작돼 잠긴 행 수.
 * 포뮬라 화면에서 "이 버전을 고치면 진행 중 생산 숫자도 바뀐다"는 안내에 쓴다.
 */
export async function countLockedProductionUses(versionId: string): Promise<number> {
  const sel = await supabase
    .from("work_session_formula_versions")
    .select("id, work_session_id, formula_version_id, work_sessions!inner(orders(status))")
    .eq("formula_version_id", versionId)
    .is("parent_selection_id", null);
  if (sel.error) throw sel.error;
  type Row = LockSelection & { work_sessions: { orders: { status: string } | null } | null };
  const rows = ((sel.data ?? []) as unknown as Row[]).filter(
    (r) =>
      !(
        r.work_sessions?.orders &&
        ["COMPLETED", "CANCELLED"].includes(r.work_sessions.orders.status)
      ),
  );
  if (!rows.length) return 0;
  return (await findLockedSelections(rows)).size;
}

/** 옛 버전 재료 줄에 걸려 있던 계량 진행/작업 재료 연결을 같은 재료의 새 버전 줄로 옮긴다(실패해도 무시). */
async function remapLines(selectionId: string, oldVersion: string, newVersion: string) {
  try {
    const [oldLines, newLines] = await Promise.all([
      supabase
        .from("formula_version_ingredients")
        .select("id, ingredient_id")
        .eq("formula_version_id", oldVersion),
      supabase
        .from("formula_version_ingredients")
        .select("id, ingredient_id")
        .eq("formula_version_id", newVersion),
    ]);
    const byIng = new Map<string, string>();
    for (const l of newLines.data ?? [])
      if (!byIng.has(l.ingredient_id)) byIng.set(l.ingredient_id, l.id);
    const map = new Map<string, string>();
    for (const l of oldLines.data ?? []) {
      const to = byIng.get(l.ingredient_id);
      if (to) map.set(l.id, to);
    }
    if (map.size === 0) return;
    const prog = await supabase
      .from("work_session_progress")
      .select("id, formula_version_ingredient_id")
      .eq("work_session_formula_version_id", selectionId);
    for (const p of prog.data ?? []) {
      const to = map.get(p.formula_version_ingredient_id);
      if (to)
        await supabase
          .from("work_session_progress")
          .update({ formula_version_ingredient_id: to })
          .eq("id", p.id);
    }
    const sess = await supabase
      .from("work_session_formula_versions")
      .select("work_session_id")
      .eq("id", selectionId)
      .single();
    if (!sess.data) return;
    const ti = await supabase
      .from("work_session_task_ingredients")
      .select("id, formula_version_ingredient_id")
      .eq("work_session_id", sess.data.work_session_id)
      .in("formula_version_ingredient_id", [...map.keys()]);
    for (const t of ti.data ?? []) {
      const to = map.get(t.formula_version_ingredient_id);
      if (to)
        await supabase
          .from("work_session_task_ingredients")
          .update({ formula_version_ingredient_id: to })
          .eq("id", t.id);
    }
  } catch {
    /* best-effort */
  }
}
