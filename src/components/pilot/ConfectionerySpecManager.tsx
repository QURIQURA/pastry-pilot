import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { cakeSizesQuery, currentUserId, type CakeSize } from "@/lib/queries";
import { SectionCard, buttonClass, inputClass } from "./ui";

/**
 * 2026-12-08 (Issue #102): SETTINGS > 공용 완성 규격 하위 CONFECTIONERY.
 * 정과 같은 바이트 사이즈 제품은 케익 사이즈(Ø6″-H10 등)가 필요 없다. cake_sizes(kind=CONFECTIONERY)
 * 한 행 = 이름 + 개당 중량(weight_g) + 개수(servings 칸 재사용)로 정의한다.
 * 카테고리가 Confectionery 라인에 연결된 제품은 이 규격만, 그 외 제품은 이 규격을 보지 않는다.
 */
export function ConfectionerySpecManager() {
  const queryClient = useQueryClient();
  const sizes = useQuery(cakeSizesQuery());
  const rows = (sizes.data ?? []).filter((s) => s.kind === "CONFECTIONERY");

  const invalidate = async () => {
    await Promise.all(
      [
        "cake_sizes",
        "cake_size_usage",
        "product_sizes",
        "cost_dashboard",
        "stock_items",
        "stock_candidates",
      ].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
    );
  };

  const create = useMutation({
    mutationFn: async () => {
      const user_id = await currentUserId();
      const { error } = await supabase.from("cake_sizes").insert({
        kind: "CONFECTIONERY",
        name: "New confectionery",
        shape: null,
        size_inch: null,
        user_id,
        sort_order: (sizes.data?.length ?? 0) + 1,
      });
      if (error) throw error;
    },
    onSuccess: invalidate,
  });

  const update = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Partial<CakeSize> }) => {
      if (patch.name !== undefined && !patch.name.trim()) throw new Error("이름을 입력하세요.");
      if (patch.weight_g != null && (!Number.isFinite(patch.weight_g) || patch.weight_g <= 0))
        throw new Error("개당 중량은 0보다 큰 g 값으로 입력하세요.");
      if (patch.servings != null && (!Number.isInteger(patch.servings) || patch.servings <= 0))
        throw new Error("개수는 1 이상의 정수로 입력하세요.");
      const { error } = await supabase
        .from("cake_sizes")
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: invalidate,
  });

  const move = useMutation({
    mutationFn: async ({ index, dir }: { index: number; dir: -1 | 1 }) => {
      const a = rows[index];
      const b = rows[index + dir];
      if (!a || !b) return;
      const results = await Promise.all([
        supabase.from("cake_sizes").update({ sort_order: b.sort_order }).eq("id", a.id),
        supabase.from("cake_sizes").update({ sort_order: a.sort_order }).eq("id", b.id),
      ]);
      const failed = results.find((r) => r.error);
      if (failed?.error) throw failed.error;
    },
    onSuccess: invalidate,
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const results = await Promise.all(
        (["orders", "work_sessions", "product_sizes"] as const).map((table) =>
          supabase.from(table).select("id", { count: "exact", head: true }).eq("cake_size_id", id),
        ),
      );
      for (const result of results) if (result.error) throw result.error;
      if (results.some((result) => (result.count ?? 0) > 0))
        throw new Error("오더·세션·제품 가격·구성에서 사용 중인 규격은 삭제할 수 없습니다.");
      const { error } = await supabase.from("cake_sizes").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: invalidate,
  });

  const error = create.error ?? update.error ?? move.error ?? remove.error;

  return (
    <SectionCard title="공용 완성 규격 · CONFECTIONERY">
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {(error as Error).message}
        </p>
      )}
      <p className="mb-3 font-mono text-[11px] text-muted-foreground">
        정과 같은 바이트 사이즈 제품용 규격입니다. 케익 사이즈 대신 이름 · 개당 중량(g) · 개수로
        정의합니다. 카테고리가 Confectionery 라인에 연결된 제품은 이 규격만 고르고, 케익 제품에는
        나타나지 않습니다.
      </p>
      <div className="mb-3">
        <button
          type="button"
          className={buttonClass}
          disabled={create.isPending}
          onClick={() => create.mutate()}
        >
          + ADD CONFECTIONERY
        </button>
      </div>
      {rows.length === 0 ? (
        <p className="font-mono text-xs uppercase text-muted-foreground">
          NO CONFECTIONERY SPECS YET
        </p>
      ) : (
        <ul className="divide-y divide-border border border-border">
          {rows.map((row, index) => (
            <li key={row.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <div className="flex flex-col">
                <button
                  type="button"
                  className="label-caps px-1 text-[10px] leading-none hover:bg-secondary disabled:opacity-30"
                  disabled={index === 0 || move.isPending}
                  onClick={() => move.mutate({ index, dir: -1 })}
                  aria-label="Move up"
                >
                  ▲
                </button>
                <button
                  type="button"
                  className="label-caps px-1 text-[10px] leading-none hover:bg-secondary disabled:opacity-30"
                  disabled={index === rows.length - 1 || move.isPending}
                  onClick={() => move.mutate({ index, dir: 1 })}
                  aria-label="Move down"
                >
                  ▼
                </button>
              </div>
              <input
                aria-label="Confectionery 규격 이름"
                className={`${inputClass} min-w-[10rem] flex-1`}
                defaultValue={row.name}
                placeholder="예: 정과 1개 / 정과 6구 박스"
                onBlur={(e) => {
                  const next = e.target.value.trim();
                  if (next && next !== row.name)
                    update.mutate({ id: row.id, patch: { name: next } });
                }}
              />
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  className={`${inputClass} !w-24 text-right`}
                  placeholder="g"
                  defaultValue={row.weight_g ?? ""}
                  onBlur={(e) => {
                    const next = e.target.value.trim() ? Number(e.target.value) : null;
                    if (next !== (row.weight_g != null ? Number(row.weight_g) : null))
                      update.mutate({ id: row.id, patch: { weight_g: next } });
                  }}
                />
                <span className="label-caps text-[10px] text-muted-foreground">g / PIECE</span>
              </div>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  inputMode="numeric"
                  min="1"
                  step="1"
                  className={`${inputClass} !w-20 text-right`}
                  placeholder="pcs"
                  defaultValue={row.servings ?? ""}
                  onBlur={(e) => {
                    const next = e.target.value.trim() ? Number(e.target.value) : null;
                    if (next !== (row.servings ?? null))
                      update.mutate({ id: row.id, patch: { servings: next } });
                  }}
                />
                <span className="label-caps text-[10px] text-muted-foreground">PCS</span>
              </div>
              <button
                type="button"
                className={buttonClass}
                disabled={remove.isPending}
                onClick={() => {
                  if (confirm("Delete this unused confectionery spec?")) remove.mutate(row.id);
                }}
              >
                DELETE
              </button>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
