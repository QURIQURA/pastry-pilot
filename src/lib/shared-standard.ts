import type { Tables } from "@/integrations/supabase/types";
import type { ProductSize } from "@/lib/product-size";

/** Geometry has one source: the shared finished-standard catalog. Pricing/usage
 * profile IDs remain internal so existing cost and stock history keeps its links. */
export function canonicalProfile(
  profile: ProductSize,
  standard: Tables<"cake_sizes">,
): ProductSize {
  return {
    ...profile,
    shape: standard.shape === "SQUARE" ? "RECTANGLE" : (standard.shape ?? ""),
    diameter_mm: standard.diameter_mm,
    length_mm: standard.length_mm,
    width_mm: standard.width_mm,
    height_mm: standard.height_mm,
  };
}

/** Settings > Product Lines key for bite-size confectionery (정과 등). */
export const CONFECTIONERY_LINE_KEY = "confectionery";

type CategoryLike = {
  id: string;
  parent_id: string | null;
  name: string;
  product_line_key?: string | null;
};

/** 2026-12-08 (Issue #102): 카테고리(또는 상위 카테고리)가 Confectionery 라인에 연결돼 있거나
 * 이름이 Confectionery이면 그 제품은 케익 사이즈 대신 CONFECTIONERY 규격만 쓴다. */
export function isConfectioneryCategory(
  categories: CategoryLike[],
  categoryId: string | null | undefined,
): boolean {
  const byId = new Map(categories.map((c) => [c.id, c]));
  let current = categoryId ? byId.get(categoryId) : undefined;
  for (let guard = 0; current && guard < 20; guard += 1) {
    if (current.product_line_key === CONFECTIONERY_LINE_KEY || /confection/i.test(current.name))
      return true;
    current = current.parent_id ? byId.get(current.parent_id) : undefined;
  }
  return false;
}

/** Confectionery 제품 → CONFECTIONERY 규격만, 그 외 제품 → CONFECTIONERY 제외(기존과 동일). */
export function standardsForProduct<T extends { kind: string }>(
  standards: T[],
  confectionery: boolean,
): T[] {
  return standards.filter((s) => (s.kind === "CONFECTIONERY") === confectionery);
}

export function sharedStandardOptions(
  standards: Tables<"cake_sizes">[],
  profiles: ProductSize[],
  productId: string,
  confectionery = false,
): ProductSize[] {
  return standardsForProduct(standards, confectionery).map((standard) => {
    const matches = profiles.filter(
      (p) => p.product_id === productId && p.cake_size_id === standard.id,
    );
    if (matches.length > 1)
      throw new Error("같은 공용 규격에 중복된 제품 가격·구성 기록이 있습니다. 정리가 필요합니다.");
    const profile = matches[0] ?? {
      id: standard.id,
      product_id: productId,
      user_id: standard.user_id,
      cake_size_id: standard.id,
      is_default: false,
      selling_price: null,
      monthly_unit_count: null,
      notes: null,
      created_at: standard.created_at,
      updated_at: standard.updated_at,
      mould_id: null,
      mould_diameter_mm: null,
      finished_diameter_mm: null,
      finished_height_mm: null,
      shape: "",
      diameter_mm: null,
      length_mm: null,
      width_mm: null,
      height_mm: null,
    };
    return canonicalProfile(profile, standard);
  });
}
