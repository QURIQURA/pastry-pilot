import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/**
 * pastry-pilot#112 (2026-12-15) — R&D 실험 버전은 결정 전에는 "적용 버전"이 아니다.
 * 실험을 시작하면 기준 버전을 복사한 새 버전이 가장 높은 번호로 생기는데, 적용 버전 규칙(번호가 가장 높은 것)
 * 그대로면 진행 중 주문·제품이 결정 전 실험 배합을 따라간다. 그래서 적용 버전을 고를 때
 * 아직 적용(PROMOTED)되지 않은 실험(OPEN / KEPT / DISCARDED)의 버전은 뺀다.
 * 적용(PROMOTED)되면 다른 버전과 똑같이 취급한다. DB pilot_sync_order_slot도 같은 규칙.
 */
export const EXPERIMENT_ONLY_VERSIONS_KEY = ["formula_experiments", "experiment-only-version-ids"];

/** 적용 버전 후보에서 뺄 버전 id(아직 PROMOTED가 아닌 실험의 버전). 실패하면 빈 집합(기존 규칙). */
export async function fetchExperimentOnlyVersionIds(): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("formula_experiments")
    .select("version_id")
    .neq("status", "PROMOTED")
    .not("version_id", "is", null);
  if (error) throw error;
  return new Set((data ?? []).map((r) => r.version_id).filter((id): id is string => Boolean(id)));
}

/**
 * 실험 버전 집합(실험 시작·결정 후 ["formula_experiments"] 무효화로 함께 새로고침된다).
 * 아직 불러오는 중이면 undefined — 버전을 자동으로 저장하는 곳은 이때 저장하지 않아야 한다.
 */
export function useExperimentOnlyVersionIds(): Set<string> | undefined {
  const q = useQuery({
    queryKey: EXPERIMENT_ONLY_VERSIONS_KEY,
    queryFn: fetchExperimentOnlyVersionIds,
    staleTime: 30_000,
  });
  return q.data;
}
