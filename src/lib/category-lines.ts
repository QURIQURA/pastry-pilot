import { flattenCategories, type Category } from "@/lib/pilot";
import type { OrderProductLine } from "@/lib/queries";

/**
 * Product category ↔ Settings PRODUCT LINE link (pastry-pilot#100).
 * categories.product_line_key holds the line's stable key (pilot_settings.product_lines[].key).
 * A subcategory without its own key follows its parent's line.
 */
export function effectiveLineKey(category: Category, byId: Map<string, Category>): string | null {
  let current: Category | undefined = category;
  const seen = new Set<string>();
  while (current && !seen.has(current.id)) {
    if (current.product_line_key) return current.product_line_key;
    seen.add(current.id);
    current = current.parent_id ? byId.get(current.parent_id) : undefined;
  }
  return null;
}

export type CategoryLineGroup = {
  key: string | null;
  label: string;
  items: { category: Category; depth: number }[];
};

/** Categories grouped in product line order; unlinked (or unknown key) last. */
export function groupCategoriesByLine(
  categories: Category[],
  lines: OrderProductLine[],
): CategoryLineGroup[] {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const known = new Set(lines.map((l) => l.key));
  const buckets = new Map<string | null, { category: Category; depth: number }[]>();
  for (const item of flattenCategories(categories)) {
    const raw = effectiveLineKey(item.category, byId);
    const key = raw && known.has(raw) ? raw : null;
    const list = buckets.get(key) ?? [];
    list.push(item);
    buckets.set(key, list);
  }
  const groups: CategoryLineGroup[] = [];
  for (const line of lines) {
    const items = buckets.get(line.key);
    if (items?.length) groups.push({ key: line.key, label: line.label, items });
  }
  const unlinked = buckets.get(null);
  if (unlinked?.length) groups.push({ key: null, label: "NO PRODUCT LINE", items: unlinked });
  return groups;
}
