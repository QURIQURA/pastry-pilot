import { ensureStandardProfile } from "@/lib/standard-profile";
import { useEffect, useState, type ReactNode } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { CategorySelect } from "@/components/pilot/CategorySelect";
import { TechniqueSelect } from "@/components/pilot/TechniqueSelect";
import {
  categoriesQuery,
  versionCostsQuery,
  componentsQuery,
  currentUserId,
  formulasByComponentQuery,
  ingredientsQuery,
  orderDeliverDateKey,
  orderStatusColor,
  orderStatusLabel,
  ordersByProductQuery,
  ordersQuery,
  pilotSettingsQuery,
  productComponentsQuery,
  productCostItemsQuery,
  productQuery,
  productSizesQuery,
  cakeSizesQuery,
  versionIngredientsQuery,
  type OrderListRow,
  type ProductComponentRow,
} from "@/lib/queries";
import {
  productUsageCost,
  type VersionCostInfo,
  costPerGram,
  fmtCurrency,
  overheadPerUnit,
  sumCostItemAssignments,
} from "@/lib/cost";
import { ProductCostItemsSection } from "@/components/pilot/ProductCostItemsSection";
import { fmtNumber, pickEffectiveFormulaVersion, toGrams } from "@/lib/formula";
import { useExperimentOnlyVersionIds } from "@/lib/experiment-versions";
import { categoryPath } from "@/lib/pilot";
import { formatProductSizeLabel, type ProductSize } from "@/lib/product-size";
import type { TablesUpdate } from "@/integrations/supabase/types";
import { formatDateTime, koreanWeekdayShort, toLocalDateString } from "@/lib/datetime";
import { useSetBreadcrumb } from "@/components/layout/breadcrumb-context";
import { ProductFormulasSection } from "@/components/pilot/FormulaSummary";
import { summarizeUsage } from "@/lib/product-usage";
import { ProductSizesSection } from "@/components/pilot/ProductSizesSection";
import { ProductOrderSizesSection } from "@/components/pilot/ProductOrderSizesSection";
import { ProductDesignSection } from "@/components/pilot/ProductDesignSection";
import { ProductImagesSection } from "@/components/pilot/ProductImagesSection";
import { ProductEfficiencySection } from "@/components/pilot/ProductEfficiencySection";
import {
  Field,
  SectionCard,
  buttonClass,
  inputClass,
  primaryButtonClass,
  selectClass,
} from "@/components/pilot/ui";

export const Route = createFileRoute("/_authenticated/products/$productId")({
  head: () => ({
    meta: [
      { title: "PILOT — Product Detail" },
      { name: "description", content: "Product target, components and notes" },
      { property: "og:title", content: "PILOT — Product Detail" },
      {
        property: "og:description",
        content: "Product target, components and notes",
      },
    ],
  }),
  component: ProductDetailPage,
});

/** COMPONENTS 섹션에 묶여 표시되는 한 그룹 — COMPONENT 링크 또는 재료(원물) 직접 링크(2026-09-23). */
interface LinkGroup {
  key: string;
  kind: "component" | "ingredient";
  /** kind==="component"일 때만 값 있음 */
  componentId: string | null;
  /** kind==="ingredient"일 때만 값 있음 */
  ingredientId: string | null;
  name: string;
  rows: ProductComponentRow[];
}

/** COMPONENTS 목록을 컴포넌트(또는 재료 직접 링크)별로 묶는다 — 사이즈별 사용량 행이 여러 개여도 한 그룹으로 표시. */
function groupComponentLinks(rows: ProductComponentRow[]): LinkGroup[] {
  const byKey = new Map<string, LinkGroup>();
  for (const row of rows) {
    const isIngredient = row.component_id == null;
    const key = isIngredient ? `ingredient:${row.ingredient_id}` : `component:${row.component_id}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.rows.push(row);
    } else {
      byKey.set(key, {
        key,
        kind: isIngredient ? "ingredient" : "component",
        componentId: row.component_id,
        ingredientId: row.ingredient_id,
        name: isIngredient ? (row.ingredients?.name ?? "—") : (row.components?.name ?? "—"),
        rows: [row],
      });
    }
  }
  // 사이즈 미지정(null) 행을 먼저, 그다음 sort_order 순
  for (const group of byKey.values()) {
    group.rows.sort((a, b) => {
      if ((a.product_size_id == null) !== (b.product_size_id == null)) {
        return a.product_size_id == null ? -1 : 1;
      }
      return a.sort_order - b.sort_order;
    });
  }
  return [...byKey.values()];
}

/**
 * PRODUCT 상세 화면의 섹션 배치 순서 — 사용자가 직접 위/아래로 재배치할 수 있다(2026-09-24).
 * pilot_settings.product_page_section_order(전체 PRODUCT 공통, 유저당 1개)에 저장되고, 저장된
 * 값이 없거나 일부 키가 빠져있으면 이 기본 순서로 보정한다. SIZES를 COMPONENTS보다 앞에 둔 것은
 * "SIZES가 너무 아래에 있다"는 피드백을 반영한 기본값이다.
 * 2026-09-30: 제품 라인을 단순화하면서 TARGET(질감/당도 등)과 TAGS 섹션은 화면에서 제거했다 —
 * resolveSectionOrder()가 이전에 저장된 순서에 남아있던 두 키는 알아서 걸러낸다.
 */
const DEFAULT_SECTION_ORDER = [
  "IMAGES",
  "DESIGN",
  "SIZES",
  "COST_ADJUSTMENT",
  "EFFICIENCY",
  "ORDERS",
  "NOTES",
  "DEVELOPMENT",
] as const;
type ProductSectionKey = (typeof DEFAULT_SECTION_ORDER)[number];

const SECTION_LABELS: Record<ProductSectionKey, string> = {
  IMAGES: "IMAGES",
  DESIGN: "DESIGN",
  SIZES: "SIZES",
  // 2026-09-24: 기존에 따로 있던 COMPONENTS/PRODUCTION_COST 두 섹션을 그리드 한 섹션으로 합침
  // (총원가 계산식 | COMPONENTS & ADJUSTMENT | PRODUCTION COST).
  COST_ADJUSTMENT: "총원가 / COMPONENTS & PRODUCT-SPECIFIC ADJUSTMENT / PRODUCTION COST",
  // 2026-10-06: PRODUCTION EFFICIENCY — Minutes/Unit, Units/Hour 등 실측 생산 효율.
  EFFICIENCY: "EFFICIENCY",
  // 2026-10-12 사용자 요청: 이 Product로 들어온 주문 목록 — deliver date 최신순.
  ORDERS: "ORDERS",
  NOTES: "NOTES",
  DEVELOPMENT: "FORMULAS / DEVELOPMENT HISTORY / OBSERVATIONS",
};

/** 저장된 순서를 유효한 키만 남기고, 빠진 키는 기본 순서 자리에 채워 넣어 보정한다 */
function resolveSectionOrder(stored: string[] | null | undefined): ProductSectionKey[] {
  const valid = new Set<string>(DEFAULT_SECTION_ORDER);
  const fromStored = (stored ?? []).filter((k): k is ProductSectionKey => valid.has(k));
  const missing = DEFAULT_SECTION_ORDER.filter((k) => !fromStored.includes(k));
  return [...fromStored, ...missing];
}

/** ORDERS 섹션 한 행의 deliver date 표시 — pickup_at 있으면 날짜+시간, 없으면 event_date만, 둘 다 없으면 "—". */
function deliverDateLabel(o: OrderListRow): string {
  if (o.pickup_at) {
    const dateStr = toLocalDateString(new Date(o.pickup_at));
    const time = new Date(o.pickup_at).toLocaleString("en-AU", {
      timeZone: "Australia/Sydney",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    return `${dateStr} ${time} (${koreanWeekdayShort(dateStr)})`;
  }
  if (o.event_date) {
    return `${o.event_date} (${koreanWeekdayShort(o.event_date)})`;
  }
  return "—";
}

/**
 * ORDERS 섹션의 "+ LINK ORDER" 패널 — 기존 주문을 검색해서 이 PRODUCT에 연결한다
 * (2026-10-12 사용자 요청: Product 쪽에서도 주문을 연결할 수 있어야 함). 이미 다른
 * PRODUCT에 연결된 주문도 보여주되, 연결하면 그쪽 연결은 덮어써진다는 걸 표시해준다.
 */
function LinkOrderPanel({
  productId,
  linkedOrderIds,
  onLink,
}: {
  productId: string;
  linkedOrderIds: string[];
  onLink: (orderId: string) => void;
}) {
  const orders = useQuery(ordersQuery());
  const [search, setSearch] = useState("");

  const q = search.trim().toLowerCase();
  const results = (orders.data ?? [])
    .filter((o) => !linkedOrderIds.includes(o.id))
    .filter(
      (o) =>
        q === "" ||
        o.order_number.toLowerCase().includes(q) ||
        (o.customers?.name ?? "").toLowerCase().includes(q) ||
        (o.recipient ?? "").toLowerCase().includes(q),
    )
    .slice(0, 30);

  return (
    <div className="mb-3 border border-dashed border-border p-2">
      <input
        type="text"
        autoFocus
        className={inputClass}
        placeholder="주문번호 / 고객명 / 받는사람으로 검색…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {orders.isLoading ? (
        <p className="mt-2 font-mono text-xs text-muted-foreground">LOADING…</p>
      ) : results.length === 0 ? (
        <p className="mt-2 font-mono text-xs text-muted-foreground">
          연결할 수 있는 주문이 없습니다.
        </p>
      ) : (
        <ul className="mt-2 max-h-72 divide-y divide-border overflow-y-auto">
          {results.map((o) => (
            <li
              key={o.id}
              className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm"
            >
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs text-muted-foreground">{o.order_number}</span>
                <span>{o.customers?.name ?? "—"}</span>
                {o.recipient && <span className="text-muted-foreground">→ {o.recipient}</span>}
                {o.product_id && o.product_id !== productId && o.products && (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    (현재 연결: {o.products.name})
                  </span>
                )}
              </span>
              <button type="button" className={buttonClass} onClick={() => onLink(o.id)}>
                LINK
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function sizeLabelFor(sizes: ProductSize[], sizeId: string): string {
  const size = sizes.find((s) => s.id === sizeId);
  return size ? formatProductSizeLabel(size) : "삭제된 사이즈";
}

function rowCost(row: ProductComponentRow, costs: Record<string, VersionCostInfo>): number | null {
  return productUsageCost(row, costs);
}

function ProductDetailPage() {
  const { productId } = Route.useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const product = useQuery(productQuery(productId));
  const categories = useQuery(categoriesQuery());
  const links = useQuery(productComponentsQuery(productId));
  const sizes = useQuery(productSizesQuery(productId));
  const standards = useQuery(cakeSizesQuery());
  const standardList = standards.data ?? [];
  // 2026-10-12 사용자 요청: 이 Product에 연결된 주문 — deliver date(pickup_at, 없으면
  // event_date) 기준 최신순으로 정렬해서 ORDERS 섹션에 보여준다.
  const productOrders = useQuery(ordersByProductQuery(productId));
  const sortedProductOrders = [...(productOrders.data ?? [])].sort((a, b) => {
    const da = orderDeliverDateKey(a);
    const db = orderDeliverDateKey(b);
    if (da && db) return db.localeCompare(da);
    if (da !== db) return da ? -1 : 1;
    return b.created_at.localeCompare(a.created_at);
  });
  const versionIds = [
    ...new Set(
      (links.data ?? []).map((r) => r.formula_version_id).filter((id): id is string => id != null),
    ),
  ];
  const componentCosts = useQuery(versionCostsQuery(versionIds));
  const costsByComponent = componentCosts.data ?? {};
  const [costSizeId, setCostSizeId] = useState("");
  const summaries = Object.fromEntries(
    (sizes.data ?? []).map((size) => [
      size.id,
      summarizeUsage(links.data ?? [], size.id, (row) => rowCost(row, costsByComponent)),
    ]),
  );
  const selectedSummary = summaries[costSizeId];
  const usageTotals = Object.fromEntries(
    Object.entries(summaries)
      .filter(([, v]) => v.grams != null)
      .map(([id, v]) => [id, v.grams!]),
  );
  const costTotals = Object.fromEntries(
    Object.entries(summaries)
      .filter(([, v]) => v.cost != null)
      .map(([id, v]) => [id, v.cost!]),
  );

  // FULL PRODUCTION COST(2026-09-23) — UTILITY/CONSUMABLE/PACKAGING은 전부 케익(제품) 1개당
  // 고정 배정(Product 단위)이고, OVERHEAD도 월 고정비÷월 케익 개수로 케익 1개당 동일하게 더해진다.
  // "배치" 기준(Component별로 배수됨)은 폐기 — 사용자 판단(케익에 들어가는 Component 개수만큼
  // 배치 횟수가 무한히 늘어나 고정 기준으로 쓰기 애매함).
  const pilotSettings = useQuery(pilotSettingsQuery());
  const overheadPerCake =
    overheadPerUnit(
      pilotSettings.data
        ? {
            monthly_overhead: pilotSettings.data.monthly_overhead,
            monthly_unit_count: pilotSettings.data.monthly_unit_count,
          }
        : null,
    ) ?? 0;
  const productCostItems = useQuery(productCostItemsQuery(productId));
  const perCakeExtras = sumCostItemAssignments(productCostItems.data ?? []) + overheadPerCake;

  const totalComponentsCost = selectedSummary?.knownCost ?? 0;

  const categoryList = categories.data ?? [];
  const path = categoryPath(categoryList, product.data?.category_id ?? null);

  useSetBreadcrumb([
    { label: "PILOT", path: "/" },
    { label: "PRODUCTS", path: "/products" },
    ...path.map((c) => ({ label: c.name })),
    { label: (product.data?.name ?? "…").toUpperCase() },
  ]);

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ["products"] });
    await queryClient.invalidateQueries({ queryKey: ["products", productId] });
    // 카테고리가 바뀌면 Confectionery ↔ 케익 규격 목록이 달라진다(Issue #102).
    await queryClient.invalidateQueries({ queryKey: ["product_sizes", productId] });
  };

  const updateProduct = useMutation({
    mutationFn: async (patch: TablesUpdate<"products">) => {
      const { error } = await supabase.from("products").update(patch).eq("id", productId);
      if (error) throw error;
    },
    onSuccess: invalidate,
  });

  const invalidateLinks = async () => {
    await queryClient.invalidateQueries({ queryKey: ["product_sizes", productId] });
    await queryClient.invalidateQueries({ queryKey: ["product_components", productId] });
    await queryClient.invalidateQueries({ queryKey: ["products"] });
    await queryClient.invalidateQueries({ queryKey: ["cost_dashboard"] });
    await queryClient.invalidateQueries({ queryKey: ["product_component_grams_rows", productId] });
  };

  // 그룹 전체 UNLINK — 사이즈별로 나뉜 사용량 행이 여러 개여도 그 그룹(COMPONENT 또는 재료)의 모든 행을 지운다.
  const unlink = useMutation({
    mutationFn: async (group: { componentId: string | null; ingredientId: string | null }) => {
      let query = supabase.from("product_components").delete().eq("product_id", productId);
      query =
        group.componentId != null
          ? query.eq("component_id", group.componentId)
          : query.eq("ingredient_id", group.ingredientId as string);
      const { error } = await query;
      if (error) throw error;
    },
    onSuccess: invalidateLinks,
  });

  const updateUsage = useMutation({
    mutationFn: async ({
      linkId,
      patch,
    }: {
      linkId: string;
      patch: { formula_version_id?: string | null; quantity_g?: number | null };
    }) => {
      const { error } = await supabase.from("product_components").update(patch).eq("id", linkId);
      if (error) throw error;
    },
    onSuccess: invalidateLinks,
  });

  // 사이즈별 사용량 행 하나만 제거 (컴포넌트 전체 UNLINK와 달리 다른 사이즈 행은 남긴다)
  const removeUsageRow = useMutation({
    mutationFn: async (linkId: string) => {
      const { error } = await supabase.from("product_components").delete().eq("id", linkId);
      if (error) throw error;
    },
    onSuccess: invalidateLinks,
  });

  // 이미 링크된 그룹(COMPONENT 또는 재료)에 특정 Product Size 전용 사용량 행을 추가한다.
  // Preserve common targets; size-specific rows override them without deleting the originals.
  const addSizeUsage = useMutation({
    mutationFn: async ({
      componentId,
      ingredientId,
      productSizeId,
      sortOrder,
      unspecifiedRowId,
    }: {
      componentId: string | null;
      ingredientId: string | null;
      productSizeId: string | null;
      sortOrder: number;
      unspecifiedRowId: string | null;
    }) => {
      const userId = await currentUserId();
      const option = (sizes.data ?? []).find((s) => s.id === productSizeId);
      const profileId = productSizeId
        ? await ensureStandardProfile(productId, option?.cake_size_id ?? "", productSizeId)
        : null;
      if (productSizeId && !profileId)
        throw new Error("공용 규격의 형태를 SETTINGS에서 지정하세요");
      const { error } = await supabase.from("product_components").insert({
        user_id: userId,
        product_id: productId,
        component_id: componentId,
        ingredient_id: ingredientId,
        product_size_id: profileId,
        formula_version_id:
          (links.data ?? []).find((r) => r.id === unspecifiedRowId)?.formula_version_id ?? null,
        quantity_g: (links.data ?? []).find((r) => r.id === unspecifiedRowId)?.quantity_g ?? null,
        sort_order: sortOrder,
      });
      if (error) throw error;
      // Preserve common rows. Scoped overrides are resolved at read time.
    },
    onSuccess: invalidateLinks,
  });

  const remove = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("products").delete().eq("id", productId);
      if (error) throw error;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["products"] });
      void navigate({ to: "/products" });
    },
  });

  const [adding, setAdding] = useState(false);
  const [addingIngredient, setAddingIngredient] = useState(false);
  const [editingLayout, setEditingLayout] = useState(false);
  const [linkingOrder, setLinkingOrder] = useState(false);

  // 2026-10-12 사용자 요청: Product 쪽에서도 주문을 연결/해제할 수 있도록 — 주문의
  // product_id를 이 Product로 설정(연결)하거나 null로 되돌린다(해제).
  const invalidateProductOrders = async () => {
    await queryClient.invalidateQueries({ queryKey: ["orders", "by_product", productId] });
    await queryClient.invalidateQueries({ queryKey: ["orders"] });
    await queryClient.invalidateQueries({ queryKey: ["products"] });
  };
  const linkOrder = useMutation({
    mutationFn: async (orderId: string) => {
      const { error } = await supabase
        .from("orders")
        .update({ product_id: productId })
        .eq("id", orderId);
      if (error) throw error;
    },
    onSuccess: invalidateProductOrders,
  });
  const unlinkOrder = useMutation({
    mutationFn: async (orderId: string) => {
      const { error } = await supabase
        .from("orders")
        .update({ product_id: null })
        .eq("id", orderId);
      if (error) throw error;
    },
    onSuccess: invalidateProductOrders,
  });

  const sectionOrder = resolveSectionOrder(pilotSettings.data?.product_page_section_order);
  const updateSectionOrder = useMutation({
    mutationFn: async (order: ProductSectionKey[]) => {
      const user_id = await currentUserId();
      const current = pilotSettings.data;
      const { error } = await supabase.from("pilot_settings").upsert({
        user_id,
        monthly_overhead: current?.monthly_overhead ?? 0,
        monthly_unit_count: current?.monthly_unit_count ?? 0,
        product_page_section_order: order,
      });
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["pilot_settings"] }),
  });

  function moveSection(key: ProductSectionKey, direction: -1 | 1) {
    const idx = sectionOrder.indexOf(key);
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= sectionOrder.length) return;
    const next = [...sectionOrder];
    [next[idx], next[targetIdx]] = [next[targetIdx]!, next[idx]!];
    updateSectionOrder.mutate(next);
  }

  if (product.isLoading) {
    return <p className="font-mono text-xs uppercase text-muted-foreground">LOADING…</p>;
  }
  if (!product.data) {
    return <p className="font-mono text-xs uppercase text-muted-foreground">PRODUCT NOT FOUND</p>;
  }

  const data = product.data;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
        <div className="space-y-2">
          <InlineName value={data.name} onSave={(name) => updateProduct.mutate({ name })} />
          <p className="font-mono text-xs uppercase text-muted-foreground">
            CREATED {formatDateTime(data.created_at)} · UPDATED {formatDateTime(data.updated_at)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CategorySelect
            className={selectClass + " w-auto"}
            value={data.category_id ?? ""}
            onChange={(id) => updateProduct.mutate({ category_id: id || null })}
            emptyLabel="NO CATEGORY"
          />
          {/* 2026-10-12 사용자 요청: PRODUCT 레벨 제작방법(TECHNIQUE CATEGORY) 선택은 제거 —
              제작방법은 PRODUCT가 아니라 그 안의 각 COMPONENT별로 지정된다(COMPONENT 상세 페이지).
              products.technique_category_id 컬럼/값 자체는 그대로 두되(다른 화면에서 참조하지
              않음), 이 선택 UI만 없앤다. */}
          <button
            type="button"
            className={`${buttonClass} text-xs`}
            onClick={() => setEditingLayout((v) => !v)}
          >
            {editingLayout ? "화면 구성 편집 종료" : "화면 구성 편집"}
          </button>
        </div>
      </div>

      {editingLayout && (
        <p className="border border-dashed border-border p-2 font-mono text-xs text-muted-foreground">
          아래 각 섹션 옆의 ▲▼로 순서를 바꿀 수 있습니다 — 모든 PRODUCT 페이지에 공통으로
          적용됩니다.
        </p>
      )}

      {(() => {
        const sectionNodes: Record<ProductSectionKey, ReactNode> = {
          IMAGES: <ProductImagesSection productId={productId} product={data} />,
          DESIGN: <ProductDesignSection productId={productId} product={data} />,
          EFFICIENCY: <ProductEfficiencySection productId={productId} />,
          SIZES: (
            <div className="space-y-3">
              <ProductSizesSection
                productId={productId}
                usageTotals={usageTotals}
                costTotals={costTotals}
                perCakeExtras={perCakeExtras}
              />
              <details>
                <summary className="cursor-pointer text-sm">
                  이 제품의 기존 주문 사이즈 이력
                </summary>
                <ProductOrderSizesSection orders={sortedProductOrders} />
              </details>
            </div>
          ),
          ORDERS: (
            <SectionCard
              title="ORDERS"
              subtitle={<>연결된 주문 {sortedProductOrders.length}건 · deliver date 최신순</>}
              action={
                <button
                  type="button"
                  className={buttonClass}
                  onClick={() => setLinkingOrder((v) => !v)}
                >
                  {linkingOrder ? "CLOSE" : "+ LINK ORDER"}
                </button>
              }
            >
              {linkingOrder && (
                <LinkOrderPanel
                  productId={productId}
                  linkedOrderIds={sortedProductOrders.map((o) => o.id)}
                  onLink={(orderId) => linkOrder.mutate(orderId)}
                />
              )}
              {productOrders.isLoading ? (
                <p className="font-mono text-xs text-muted-foreground">LOADING…</p>
              ) : sortedProductOrders.length === 0 ? (
                <p className="font-mono text-xs text-muted-foreground">
                  아직 이 PRODUCT로 들어온 주문이 없습니다. 위 "+ LINK ORDER"로 기존 주문을 연결할
                  수 있습니다.
                </p>
              ) : (
                <ul className="divide-y divide-border">
                  {sortedProductOrders.map((o) => (
                    <li key={o.id} className="flex items-center gap-2 py-2">
                      <Link
                        to="/orders/$orderId"
                        params={{ orderId: o.id }}
                        className="flex flex-1 flex-wrap items-center justify-between gap-2 text-sm hover:bg-secondary"
                      >
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs text-muted-foreground">
                            {o.order_number}
                          </span>
                          <span>{o.customers?.name ?? "—"}</span>
                          {o.recipient && (
                            <span className="text-muted-foreground">→ {o.recipient}</span>
                          )}
                          <span
                            className="font-mono text-[10px] uppercase px-1.5 py-0.5"
                            style={{
                              backgroundColor: orderStatusColor(null, o.status) + "22",
                              color: orderStatusColor(null, o.status),
                            }}
                          >
                            {orderStatusLabel(o.status)}
                          </span>
                        </span>
                        <span className="font-mono text-xs text-muted-foreground">
                          {deliverDateLabel(o)}
                        </span>
                      </Link>
                      <button
                        type="button"
                        title="이 PRODUCT에서 연결 해제"
                        className="shrink-0 px-2 font-mono text-xs text-muted-foreground hover:text-foreground"
                        onClick={() => {
                          if (confirm(`주문 ${o.order_number}의 연결을 해제할까요?`)) {
                            unlinkOrder.mutate(o.id);
                          }
                        }}
                      >
                        UNLINK
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
          ),
          NOTES: (
            <SectionCard title="NOTES">
              <NotesEditor
                value={data.notes ?? ""}
                onSave={(notes) => updateProduct.mutate({ notes })}
              />
            </SectionCard>
          ),
          DEVELOPMENT: (
            <div className="grid grid-cols-1 gap-3">
              <ProductFormulasSection productId={productId} />
            </div>
          ),
          COST_ADJUSTMENT: (
            <div className="space-y-3">
              <Field label="원가를 확인할 공용 완성 규격">
                <select
                  className={selectClass}
                  value={costSizeId}
                  onChange={(e) => setCostSizeId(e.target.value)}
                >
                  <option value="">— 사이즈 선택 —</option>
                  {(sizes.data ?? []).map((size) => (
                    <option key={size.id} value={size.id}>
                      {formatProductSizeLabel(size) ||
                        standardList.find((s) => s.id === size.cake_size_id)?.name ||
                        "—"}
                    </option>
                  ))}
                </select>
              </Field>
              {/* 총원가 — 2026-09-30: 2/3열 위에 좁게 끼어있던 걸 상단 풀와이드 배너로 올림(가독성 개선) */}
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border border-border bg-card p-3">
                <div>
                  <p className="label-caps text-muted-foreground">총원가</p>
                  <p className="mt-1 font-mono text-3xl font-semibold tabular-nums text-foreground">
                    {selectedSummary?.complete
                      ? fmtCurrency(totalComponentsCost + perCakeExtras)
                      : "사이즈 선택 / 원가 미확정"}
                  </p>
                </div>
                <div className="flex-1 min-w-[18rem] space-y-1 font-mono text-xs text-muted-foreground">
                  <p>
                    = COMPONENTS & ADJUSTMENT{" "}
                    {selectedSummary?.complete ? fmtCurrency(totalComponentsCost) : "미확정"} +
                    PRODUCTION COST {fmtCurrency(perCakeExtras)}
                  </p>
                  <p>
                    (PRODUCTION COST = 항목 합계 {fmtCurrency(perCakeExtras - overheadPerCake)} +
                    OVERHEAD {fmtCurrency(overheadPerCake)} — 아래 PRODUCTION COST 합계와 같아야
                    합니다)
                  </p>
                  <p>
                    선택한 사이즈의 공통/개별 사용량을 적용합니다. 미입력 중량·가격·Formula 버전이
                    있으면 알려진 원가 소계만 표시합니다. 제조 수율·과거 원가 스냅샷은 아직 반영하지
                    않습니다.
                  </p>
                </div>
              </div>

              {/* 아래 2단 — COMPONENTS(더 넓게) + PRODUCTION COST */}
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-[3fr_2fr]">
                <SectionCard
                  title="COMPONENTS & PRODUCT-SPECIFIC ADJUSTMENT"
                  subtitle={
                    <>
                      선택 사이즈의 알려진 원가 소계{" "}
                      {costSizeId ? fmtCurrency(totalComponentsCost) : "사이즈를 선택하세요"}
                    </>
                  }
                  bodyClassName="max-h-[480px] overflow-y-auto"
                  action={
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className={buttonClass}
                        onClick={() => {
                          setAdding((v) => !v);
                          setAddingIngredient(false);
                        }}
                      >
                        {adding ? "CLOSE" : "+ ADD COMPONENT"}
                      </button>
                      <button
                        type="button"
                        className={buttonClass}
                        onClick={() => {
                          setAddingIngredient((v) => !v);
                          setAdding(false);
                        }}
                      >
                        {addingIngredient ? "CLOSE" : "+ ADD INGREDIENT"}
                      </button>
                    </div>
                  }
                >
                  <p className="mb-2 font-mono text-xs text-muted-foreground">
                    여기서 지정하는 FORMULA VERSION/사용량은 이 PRODUCT에만 적용됩니다 — 보통은 해당
                    COMPONENT의 Development Entry에서 "이 PRODUCT에만 적용"으로 저장하면 자동으로
                    반영되고, COMPONENT의 Current Formula 자체는 바뀌지 않습니다.
                  </p>
                  {adding && (
                    <AddComponentPanel
                      productId={productId}
                      linkedIds={[
                        ...new Set(
                          (links.data ?? [])
                            .map((l) => l.component_id)
                            .filter((id): id is string => id != null),
                        ),
                      ]}
                      onDone={() => setAdding(false)}
                    />
                  )}
                  {addingIngredient && (
                    <AddIngredientPanel
                      productId={productId}
                      linkedIds={[
                        ...new Set(
                          (links.data ?? [])
                            .map((l) => l.ingredient_id)
                            .filter((id): id is string => id != null),
                        ),
                      ]}
                      onDone={() => setAddingIngredient(false)}
                    />
                  )}
                  {(links.data ?? []).length === 0 ? (
                    <p className="font-mono text-xs uppercase text-muted-foreground">
                      NO COMPONENTS LINKED
                    </p>
                  ) : (
                    <>
                      <ul className="divide-y divide-border border border-border">
                        {groupComponentLinks(links.data ?? []).map((group) => {
                          // 예상원가 합계는 사이즈가 지정된 행만 합산한다 — 사이즈 미지정 행은 어느 사이즈의
                          // 원가에도 속하지 않아 합산에 넣으면 SIZES 섹션의 사이즈별 원가와 안 맞게 된다.
                          const sizedRows =
                            selectedSummary?.rows.filter((r) =>
                              group.rows.some((g) => g.id === r.id),
                            ) ?? [];
                          const groupCosts = sizedRows.map((r) => rowCost(r, costsByComponent));
                          const groupTotal = groupCosts.some((c) => c != null)
                            ? groupCosts.reduce((sum: number, c) => sum + (c ?? 0), 0)
                            : null;
                          const groupHasMissingPrice = groupCosts.some((c) => c == null);
                          return (
                            <li key={group.key} className="space-y-2 px-3 py-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                {group.kind === "component" ? (
                                  <Link
                                    to="/components/$componentId"
                                    params={{ componentId: group.componentId as string }}
                                    className="text-base font-medium hover:underline"
                                  >
                                    {group.name}
                                  </Link>
                                ) : (
                                  <span className="flex items-center gap-2 text-base font-medium">
                                    <Link
                                      to="/ingredients/$ingredientId"
                                      params={{ ingredientId: group.ingredientId as string }}
                                      className="hover:underline"
                                    >
                                      {group.name}
                                    </Link>
                                    <span className="label-caps text-xs text-muted-foreground">
                                      재료 직접 링크
                                    </span>
                                  </span>
                                )}
                                <div className="flex items-center gap-3">
                                  {groupTotal != null && (
                                    <span className="label-caps font-mono text-base font-semibold text-foreground tabular-nums">
                                      예상원가 {fmtCurrency(groupTotal)}
                                      {groupHasMissingPrice ? "*" : ""}
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    className="label-caps px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
                                    onClick={() => {
                                      if (
                                        confirm(
                                          group.kind === "component"
                                            ? "이 COMPONENT의 모든 사이즈별 사용량이 함께 삭제됩니다. UNLINK 할까요?"
                                            : "이 재료의 모든 사이즈별 사용량이 함께 삭제됩니다. UNLINK 할까요?",
                                        )
                                      )
                                        unlink.mutate({
                                          componentId: group.componentId,
                                          ingredientId: group.ingredientId,
                                        });
                                    }}
                                  >
                                    UNLINK
                                  </button>
                                </div>
                              </div>
                              {group.rows.map((link) => (
                                <div
                                  key={link.id}
                                  className="space-y-1.5 border border-border bg-muted/20 p-2"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="label-caps text-xs font-medium text-foreground">
                                      {link.product_size_id
                                        ? sizeLabelFor(sizes.data ?? [], link.product_size_id)
                                        : "전체 (사이즈 미지정)"}
                                    </span>
                                    <div className="flex items-center gap-3">
                                      {(() => {
                                        if (link.product_size_id == null || link.quantity_g == null)
                                          return null;
                                        const cost = rowCost(link, costsByComponent);
                                        if (cost == null) return null;
                                        return (
                                          <span className="font-mono text-base font-semibold text-foreground tabular-nums">
                                            예상원가 {fmtCurrency(cost)}
                                          </span>
                                        );
                                      })()}
                                      {group.rows.length > 1 && (
                                        <button
                                          type="button"
                                          className="label-caps px-1 text-xs text-muted-foreground hover:text-foreground"
                                          onClick={() => removeUsageRow.mutate(link.id)}
                                        >
                                          이 사이즈 행 제거
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                  <ComponentUsageEditor
                                    link={link}
                                    onSave={(patch) =>
                                      updateUsage.mutate({ linkId: link.id, patch })
                                    }
                                  />
                                  {(() => {
                                    if (link.product_size_id == null) {
                                      return (
                                        <p className="font-mono text-xs text-destructive">
                                          공통 사용량 — 해당 사이즈의 별도 행이 없을 때 적용합니다.
                                        </p>
                                      );
                                    }
                                    const cost = rowCost(link, costsByComponent);
                                    if (link.quantity_g == null || cost != null) return null;
                                    return (
                                      <p className="font-mono text-xs text-muted-foreground">
                                        {link.component_id != null
                                          ? "원가 미확정 — 지정 Formula 버전과 재료 구입가를 확인하세요"
                                          : "원가 정보 없음 — 이 재료에 구입가를 확인하세요"}
                                      </p>
                                    );
                                  })()}
                                </div>
                              ))}
                              {(() => {
                                const availableSizes = (sizes.data ?? []).filter(
                                  (s) => !group.rows.some((r) => r.product_size_id === s.id),
                                );
                                if (availableSizes.length === 0) return null;
                                return (
                                  <select
                                    className={selectClass + " w-auto"}
                                    value=""
                                    onChange={(e) => {
                                      const sizeId = e.target.value;
                                      if (!sizeId) return;
                                      const unspecifiedRow = group.rows.find(
                                        (r) => r.product_size_id == null,
                                      );
                                      addSizeUsage.mutate({
                                        componentId: group.componentId,
                                        ingredientId: group.ingredientId,
                                        productSizeId: sizeId,
                                        sortOrder: group.rows.length,
                                        unspecifiedRowId: unspecifiedRow?.id ?? null,
                                      });
                                    }}
                                  >
                                    <option value="">+ 사이즈별 사용량 추가…</option>
                                    {availableSizes.map((s) => (
                                      <option key={s.id} value={s.id}>
                                        {formatProductSizeLabel(s)}
                                        {s.is_default ? " (DEFAULT)" : ""}
                                      </option>
                                    ))}
                                  </select>
                                );
                              })()}
                            </li>
                          );
                        })}
                      </ul>
                    </>
                  )}
                </SectionCard>

                {/* 2026-10-06 사용자 요청: Product의 "현재 레시피 정보" — 새 레시피 시스템이 아니라
            위 PRODUCT COMPONENTS가 실제로 가리키는 Formula + Formula Version을 보기 좋게 요약만
            한다. 같은 Formula Version을 여러 Component가 쓰더라도 한 번만 보여준다(dedupe). */}
                <SectionCard title="CURRENT RECIPE INFORMATION">
                  {(() => {
                    const seen = new Map<
                      string,
                      { formulaName: string; versionNumber: number; status: string }
                    >();
                    for (const l of links.data ?? []) {
                      if (l.formula_version_id && l.formula_versions) {
                        seen.set(l.formula_version_id, {
                          formulaName: l.formula_versions.formulas?.name ?? "—",
                          versionNumber: l.formula_versions.version_number,
                          status: l.formula_versions.status,
                        });
                      }
                    }
                    const entries = [...seen.values()];
                    return entries.length === 0 ? (
                      <p className="font-mono text-xs text-muted-foreground">
                        아직 FORMULA VERSION이 지정된 COMPONENT가 없습니다.
                      </p>
                    ) : (
                      <ul className="divide-y divide-border">
                        {entries.map((e, i) => (
                          <li key={i} className="py-1.5 text-sm">
                            {e.formulaName} — v{e.versionNumber}
                          </li>
                        ))}
                      </ul>
                    );
                  })()}
                </SectionCard>

                {/* PRODUCTION COST 항목 */}
                <ProductCostItemsSection productId={productId} overheadPerCake={overheadPerCake} />
              </div>
            </div>
          ),
        };

        return sectionOrder.map((key, idx) => (
          <div key={key}>
            {editingLayout && (
              <div className="mb-1 flex items-center justify-between border border-dashed border-border px-2 py-1">
                <span className="label-caps text-xs text-muted-foreground">
                  {SECTION_LABELS[key]}
                </span>
                <div className="flex gap-1">
                  <button
                    type="button"
                    className="px-2 py-1 text-xs disabled:opacity-30"
                    disabled={idx === 0}
                    onClick={() => moveSection(key, -1)}
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    className="px-2 py-1 text-xs disabled:opacity-30"
                    disabled={idx === sectionOrder.length - 1}
                    onClick={() => moveSection(key, 1)}
                  >
                    ▼
                  </button>
                </div>
              </div>
            )}
            {sectionNodes[key]}
          </div>
        ));
      })()}

      <div className="pt-2">
        <button
          type="button"
          className={buttonClass}
          onClick={() => {
            if (confirm("DELETE THIS PRODUCT?")) remove.mutate();
          }}
        >
          DELETE PRODUCT
        </button>
      </div>
    </div>
  );
}

function InlineName({ value, onSave }: { value: string; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <input
      className="w-full max-w-lg border border-transparent bg-transparent px-0 py-1 text-lg text-foreground outline-none hover:border-border focus:border-foreground"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        const next = draft.trim();
        if (next && next !== value) onSave(next);
        else setDraft(value);
      }}
    />
  );
}

function NotesEditor({ value, onSave }: { value: string; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <textarea
      rows={5}
      className={inputClass}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== value) onSave(draft);
      }}
      placeholder="NOTES"
    />
  );
}

function AddComponentPanel({
  productId,
  linkedIds,
  onDone,
}: {
  productId: string;
  linkedIds: string[];
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const components = useQuery(componentsQuery());
  const [search, setSearch] = useState("");
  const [techniqueCategoryId, setTechniqueCategoryId] = useState("");

  const results = (components.data ?? []).filter(
    (c) => !linkedIds.includes(c.id) && c.name.toLowerCase().includes(search.trim().toLowerCase()),
  );

  const link = useMutation({
    mutationFn: async (componentId: string) => {
      const userId = await currentUserId();
      const { error } = await supabase.from("product_components").insert({
        user_id: userId,
        product_id: productId,
        component_id: componentId,
        sort_order: linkedIds.length,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ["product_components", productId],
      });
      await queryClient.invalidateQueries({ queryKey: ["products"] });
      onDone();
    },
  });

  const createAndLink = useMutation({
    mutationFn: async () => {
      const userId = await currentUserId();
      const { data, error } = await supabase
        .from("components")
        .insert({
          user_id: userId,
          name: search.trim(),
          technique_category_id: techniqueCategoryId || null,
          // 2026-10-13: 빈 문자열 → DB 트리거(components_auto_scaling_mode)가 TECHNIQUE
          // CATEGORY로 자동판정(SHEET=MOULD, 그 외=BASE_WEIGHT).
          scaling_mode: "",
        })
        .select("id")
        .single();
      if (error) throw error;
      const { error: linkError } = await supabase.from("product_components").insert({
        user_id: userId,
        product_id: productId,
        component_id: data.id,
        sort_order: linkedIds.length,
      });
      if (linkError) throw linkError;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["components"] });
      await queryClient.invalidateQueries({
        queryKey: ["product_components", productId],
      });
      await queryClient.invalidateQueries({ queryKey: ["products"] });
      onDone();
    },
  });

  return (
    <div className="mb-4 space-y-3 border border-dashed border-border p-3">
      <Field label="SEARCH EXISTING COMPONENT">
        <input
          autoFocus
          className={inputClass}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="LEMON CURD"
        />
      </Field>
      {results.length > 0 && (
        <ul className="divide-y divide-border border border-border">
          {results.slice(0, 8).map((component) => (
            <li key={component.id} className="flex items-center justify-between gap-2 px-3 py-2">
              <span className="text-sm">{component.name}</span>
              <button
                type="button"
                className="label-caps px-2 py-1 text-xs"
                onClick={() => link.mutate(component.id)}
              >
                LINK
              </button>
            </li>
          ))}
        </ul>
      )}
      {search.trim() && results.length === 0 && (
        <div className="space-y-3">
          <p className="font-mono text-xs uppercase text-muted-foreground">NO MATCH</p>
          <Field label="TECHNIQUE CATEGORY (OPTIONAL)">
            <TechniqueSelect
              className={selectClass}
              value={techniqueCategoryId}
              onChange={setTechniqueCategoryId}
              emptyLabel="—"
            />
          </Field>
          <button
            type="button"
            className={primaryButtonClass}
            disabled={createAndLink.isPending}
            onClick={() => createAndLink.mutate()}
          >
            {`CREATE "${search.trim().toUpperCase()}"`}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * 원물 재료(예: 바나나 슬라이스)를 배합/Component 없이 바로 Product에 링크(2026-09-23).
 * Ingredient Master를 검색해서 링크만 하고, 없으면 그 자리서 새 재료를 만들어 링크한다.
 */
function AddIngredientPanel({
  productId,
  linkedIds,
  onDone,
}: {
  productId: string;
  linkedIds: string[];
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const ingredients = useQuery(ingredientsQuery());
  const [search, setSearch] = useState("");

  const results = (ingredients.data ?? []).filter(
    (i) => !linkedIds.includes(i.id) && i.name.toLowerCase().includes(search.trim().toLowerCase()),
  );

  const link = useMutation({
    mutationFn: async (ingredientId: string) => {
      const userId = await currentUserId();
      const { error } = await supabase.from("product_components").insert({
        user_id: userId,
        product_id: productId,
        ingredient_id: ingredientId,
        sort_order: linkedIds.length,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ["product_components", productId],
      });
      await queryClient.invalidateQueries({ queryKey: ["products"] });
      onDone();
    },
  });

  const createAndLink = useMutation({
    mutationFn: async () => {
      const userId = await currentUserId();
      const { data, error } = await supabase
        .from("ingredients")
        .insert({ user_id: userId, name: search.trim() })
        .select("id")
        .single();
      if (error) throw error;
      const { error: linkError } = await supabase.from("product_components").insert({
        user_id: userId,
        product_id: productId,
        ingredient_id: data.id,
        sort_order: linkedIds.length,
      });
      if (linkError) throw linkError;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["ingredients"] });
      await queryClient.invalidateQueries({
        queryKey: ["product_components", productId],
      });
      await queryClient.invalidateQueries({ queryKey: ["products"] });
      onDone();
    },
  });

  return (
    <div className="mb-4 space-y-3 border border-dashed border-border p-3">
      <Field label="SEARCH INGREDIENT MASTER">
        <input
          autoFocus
          className={inputClass}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="바나나"
        />
      </Field>
      {results.length > 0 && (
        <ul className="divide-y divide-border border border-border">
          {results.slice(0, 8).map((ingredient) => (
            <li key={ingredient.id} className="flex items-center justify-between gap-2 px-3 py-2">
              <span className="text-sm">{ingredient.name}</span>
              <button
                type="button"
                className="label-caps px-2 py-1 text-xs"
                onClick={() => link.mutate(ingredient.id)}
              >
                LINK
              </button>
            </li>
          ))}
        </ul>
      )}
      {search.trim() && results.length === 0 && (
        <div className="space-y-3">
          <p className="font-mono text-xs uppercase text-muted-foreground">NO MATCH</p>
          <button
            type="button"
            className={primaryButtonClass}
            disabled={createAndLink.isPending}
            onClick={() => createAndLink.mutate()}
          >
            {`CREATE "${search.trim().toUpperCase()}"`}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Component 링크마다 "이 Product에서 실제로 어떤 Formula Version을, 몇 그램 쓰는지" 지정.
 * Component는 Formula Version을 여러 개 가질 수 있으므로 버전까지 지정한다.
 * Formula 자체의 기준 배합량과 이 Product에서의 실사용량은 다를 수 있다 (예: 배치 1kg 중 150g만 사용).
 */
function UsageQuantityInput({
  quantityG,
  onSave,
  unitLabel = "G 실사용량",
}: {
  quantityG: number | null;
  onSave: (quantityG: number | null) => void;
  unitLabel?: string;
}) {
  const [quantityDraft, setQuantityDraft] = useState(quantityG?.toString() ?? "");
  useEffect(() => {
    setQuantityDraft(quantityG?.toString() ?? "");
  }, [quantityG]);

  return (
    <div className="flex items-center gap-1">
      <input
        type="number"
        inputMode="decimal"
        step="any"
        className={inputClass + " !w-16"}
        placeholder="0"
        value={quantityDraft}
        onChange={(e) => setQuantityDraft(e.target.value)}
        onBlur={() => {
          const trimmed = quantityDraft.trim();
          const next = trimmed === "" ? null : Number(trimmed);
          if (next !== null && Number.isNaN(next)) {
            setQuantityDraft(quantityG?.toString() ?? "");
            return;
          }
          if (next !== (quantityG ?? null)) onSave(next);
        }}
      />
      <span className="whitespace-nowrap font-mono text-xs text-muted-foreground">{unitLabel}</span>
    </div>
  );
}

function ComponentUsageEditor({
  link,
  onSave,
}: {
  link: ProductComponentRow;
  onSave: (patch: { formula_version_id?: string | null; quantity_g?: number | null }) => void;
}) {
  const formulas = useQuery(formulasByComponentQuery(link.component_id ?? ""));
  const experimentOnly = useExperimentOnlyVersionIds();
  // 2026-11-13: 버전은 고르지 않는다 — 포뮬라마다 번호가 가장 높은 버전이 항상 적용된다.
  // 2026-12-15 (#112): 결정 전 R&D 실험 버전은 빼고, 실험 목록을 불러오기 전에는 자동 저장하지 않는다.
  const versionOptions = (formulas.data ?? []).flatMap((formula) => {
    const latest = pickEffectiveFormulaVersion(formula.formula_versions, experimentOnly);
    return latest ? [{ id: latest.id, label: `${formula.name} · V${latest.version_number}` }] : [];
  });
  const linkedFormulaLabel = (formulas.data ?? []).find((f) =>
    f.formula_versions.some((v) => v.id === link.formula_version_id),
  )?.name;
  const latestOfLinked = versionOptions.find((o) => o.label.startsWith(`${linkedFormulaLabel} · `));
  const wantedVersionId = !experimentOnly
    ? null
    : (latestOfLinked?.id ?? (link.formula_version_id ? null : versionOptions[0]?.id));
  useEffect(() => {
    if (wantedVersionId && wantedVersionId !== link.formula_version_id)
      onSave({ formula_version_id: wantedVersionId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedVersionId, link.formula_version_id]);

  // 실사용량 입력 시 해당 FORMULA VERSION의 총량(g)을 바로 옆에 보여줘서 "전체 중 몇 g을 쓰는지" 비교하며 입력하기 쉽게 함
  const versionIngredients = useQuery(versionIngredientsQuery(link.formula_version_id ?? null));
  const versionTotalGrams = (versionIngredients.data ?? []).reduce(
    (sum, row) => sum + (toGrams(Number(row.amount), row.unit) ?? 0),
    0,
  );

  // 재료(원물) 직접 링크는 배합/FORMULA VERSION이 없으므로 실사용량(g)만 입력한다(2026-09-23).
  if (link.component_id == null) {
    return (
      <UsageQuantityInput
        quantityG={link.quantity_g}
        onSave={(quantity_g) => onSave({ quantity_g })}
      />
    );
  }

  if (versionOptions.length === 0) {
    return (
      <p className="font-mono text-xs uppercase text-muted-foreground">
        이 COMPONENT에 연결된 FORMULA VERSION이 없음
      </p>
    );
  }

  const selectedLabel = latestOfLinked?.label ?? versionOptions[0]?.label ?? "—";

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-mono text-xs text-muted-foreground" title={selectedLabel}>
        {selectedLabel} (최신)
      </span>
      <UsageQuantityInput
        quantityG={link.quantity_g}
        onSave={(quantity_g) => onSave({ quantity_g })}
      />
      {link.formula_version_id && versionTotalGrams > 0 && (
        <span className="whitespace-nowrap font-mono text-xs text-muted-foreground">
          / 이 레시피 총량 {fmtNumber(versionTotalGrams)}g
        </span>
      )}
    </div>
  );
}
