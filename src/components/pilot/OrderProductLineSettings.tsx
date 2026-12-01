import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { categoriesQuery, currentUserId, pilotSettingsQuery, resolvedOrderProductLines, type OrderProductLine } from "@/lib/queries";
import { flattenCategories } from "@/lib/pilot";
import { inputClass, buttonClass, primaryButtonClass, selectClass } from "./ui";

export function OrderProductLineSettings() {
  const settings = useQuery(pilotSettingsQuery());
  const queryClient = useQueryClient();
  const lines = resolvedOrderProductLines(settings.data?.product_lines);
  const [newName, setNewName] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const save = useMutation({
    mutationFn: async (next: OrderProductLine[]) => {
      const user_id = await currentUserId();
      const { error } = await supabase.from("pilot_settings").upsert({
        user_id,
        product_lines: next,
      }, { onConflict: "user_id" });
      if (error) throw error;
      const { data: synced, error: syncError } = await supabase.functions.invoke("sync-product-lines-to-planner");
      if (syncError) throw new Error("PILOT saved, but Planner sync failed: " + syncError.message);
      if (!synced?.ok) throw new Error("PILOT saved, but Planner sync failed: " + (synced?.error ?? "Unknown error"));
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["pilot_settings"] });
    },
  });
  const add = () => {
    const label = newName.trim();
    if (!label || lines.some((p) => p.label.toLowerCase() === label.toLowerCase())) return;
    const key = "line_" + crypto.randomUUID().replace(/-/g, "").slice(0, 16);
    save.mutate([...lines, { key, label, active: true }], { onSuccess: () => setNewName("") });
  };
  const rename = (key: string) => {
    const label = draft.trim();
    if (!label || lines.some((p) => p.key !== key && p.label.toLowerCase() === label.toLowerCase())) return;
    save.mutate(lines.map((p) => p.key === key ? { ...p, label } : p), { onSuccess: () => setEditing(null) });
  };
  const toggle = (key: string) => {
    save.mutate(lines.map((p) => p.key === key ? { ...p, active: !p.active } : p));
  };
  // PRODUCTS 카테고리 ↔ PRODUCT LINE 연결(pastry-pilot#100): categories.product_line_key = line key.
  const categories = useQuery(categoriesQuery());
  const categoryRows = flattenCategories(categories.data ?? []);
  const knownKeys = new Set(lines.map((l) => l.key));
  const linkCategory = useMutation({
    mutationFn: async ({ id, key }: { id: string; key: string | null }) => {
      const { error } = await supabase.from("categories").update({ product_line_key: key }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["categories"] });
    },
  });
  return <div className="space-y-3">
    <p className="text-xs text-muted-foreground">
      ORDERS → PRODUCTION DETAIL의 PRODUCT LINE 선택지를 관리합니다. 이름 변경 시 기존 주문의 연결은 유지됩니다.
      사용하지 않는 라인은 비활성화해 새 주문 선택지에서 숨길 수 있습니다.
    </p>
    <ul className="divide-y divide-border border border-border bg-card">
      {lines.map((p) => <li key={p.key} className="flex flex-wrap items-center gap-2 px-3 py-2">
        {editing === p.key ? <>
          <input className={inputClass + " min-w-0 flex-1"} value={draft} maxLength={100}
            onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") rename(p.key); }} />
          <button className={primaryButtonClass} type="button" disabled={save.isPending || !draft.trim()} onClick={() => rename(p.key)}>SAVE</button>
          <button className={buttonClass} type="button" onClick={() => setEditing(null)}>CANCEL</button>
        </> : <>
          <span className={`min-w-0 flex-1 text-sm ${p.active ? "" : "text-muted-foreground"}`}>{p.label}</span>
          <span className="font-mono text-[10px] text-muted-foreground">{p.active ? "ACTIVE" : "INACTIVE"}</span>
          <button className={buttonClass} type="button" disabled={save.isPending} onClick={() => { setEditing(p.key); setDraft(p.label); }}>RENAME</button>
          <button className={buttonClass} type="button" disabled={save.isPending} onClick={() => toggle(p.key)}>{p.active ? "DISABLE" : "ENABLE"}</button>
        </>}
      </li>)}
    </ul>
    <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); add(); }}>
      <input className={inputClass + " min-w-44 flex-1"} placeholder="NEW PRODUCT LINE NAME" maxLength={100} value={newName} onChange={(e) => setNewName(e.target.value)}/>
      <button className={primaryButtonClass} type="submit" disabled={save.isPending || !newName.trim()}>+ ADD LINE</button>
    </form>
    {save.isError && <p role="alert" className="text-xs text-destructive">{(save.error as Error).message}</p>}
    <div className="space-y-1 pt-2">
      <p className="label-caps text-xs text-muted-foreground">PRODUCT CATEGORIES → LINE</p>
      <p className="text-xs text-muted-foreground">
        PRODUCTS의 카테고리가 어느 PRODUCT LINE에 속하는지 연결합니다. 카테고리 드롭다운이 라인별로 묶여 표시되고,
        하위 카테고리는 따로 정하지 않으면 상위 카테고리의 라인을 따릅니다. 제품의 카테고리 지정은 바뀌지 않습니다.
      </p>
      {categoryRows.length === 0 ? <p className="font-mono text-[10px] text-muted-foreground">NO PRODUCT CATEGORIES YET</p> :
        <ul className="divide-y divide-border border border-border bg-card">
          {categoryRows.map(({ category, depth }) => {
            const key = category.product_line_key;
            return <li key={category.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <span className="min-w-0 flex-1 text-sm">{"— ".repeat(depth)}{category.name}</span>
              <select className={selectClass + " w-auto min-w-44"} aria-label={`${category.name} product line`}
                value={key ?? ""} disabled={linkCategory.isPending}
                onChange={(e) => linkCategory.mutate({ id: category.id, key: e.target.value || null })}>
                <option value="">{category.parent_id ? "SAME AS PARENT" : "NO PRODUCT LINE"}</option>
                {lines.filter((l) => l.active || l.key === key).map((l) =>
                  <option key={l.key} value={l.key}>{l.label}{l.active ? "" : " (INACTIVE)"}</option>)}
                {key && !knownKeys.has(key) && <option value={key}>UNKNOWN LINE ({key})</option>}
              </select>
            </li>;
          })}
        </ul>}
      {linkCategory.isError && <p role="alert" className="text-xs text-destructive">{(linkCategory.error as Error).message}</p>}
    </div>
    <p className="font-mono text-[10px] text-muted-foreground">PRODUCT LINE은 제품(Product)과 별개인 사업 라인입니다. WANN Planner의 라인 카드 목록은 별도 설정이므로 신규 라인의 카드 표시 여부는 WANN에서도 확인해야 합니다.</p>
  </div>;
}
