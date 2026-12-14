import { useQuery } from "@tanstack/react-query";
import { countLockedProductionUses } from "@/lib/follow-latest-versions";

/**
 * 2026-12-14 — 계량·작업이 시작된 진행 중 생산은 이 버전에 잠겨 새 버전으로 옮겨 가지 않는다.
 * 하지만 이 버전 자체를 고치면 그 생산의 숫자도 같이 바뀌므로, 그런 생산이 있으면 알려 준다.
 */
export function VersionInProductionNotice({ versionId }: { versionId: string }) {
  const uses = useQuery({
    queryKey: ["version_production_lock", versionId],
    queryFn: () => countLockedProductionUses(versionId),
    staleTime: 30_000,
  });
  const n = uses.data ?? 0;
  if (n === 0) return null;
  return (
    <div className="border border-amber-600 bg-amber-50 px-3 py-2 text-xs">
      <span className="label-caps mr-2 text-amber-800">생산 중 · 버전 잠금</span>
      진행 중인 생산 {n}건이 이 버전으로 계량·작업을 시작해 이 버전에 고정돼 있습니다. 여기서 재료를
      고치면 그 생산 숫자도 같이 바뀝니다. 진행 중 생산은 그대로 두고 레시피를 바꾸려면 + NEW
      VERSION으로 새 버전을 만들어 고치세요.
    </div>
  );
}
