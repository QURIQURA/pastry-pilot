import assert from "node:assert/strict";
import test from "node:test";
import { loadTs } from "./load-ts.mjs";

const { groupCategoriesByLine } = await loadTs("src/lib/category-lines.ts");

const lines = [
  { key: "weekly_cake", label: "Weekly Surprise Cake", active: true },
  { key: "confectionery", label: "Confectionery Box", active: true },
];
const cat = (id, name, product_line_key = null, parent_id = null) => ({
  id,
  name,
  product_line_key,
  parent_id,
  sort_order: 0,
});

test("groups categories in product line order, unlinked last", () => {
  const groups = groupCategoriesByLine(
    [
      cat("a", "Secret Mission"),
      cat("b", "Confectionery Box", "confectionery"),
      cat("c", "Tart", "weekly_cake"),
    ],
    lines,
  );
  assert.deepEqual(
    groups.map((g) => [g.label, g.items.map((i) => i.category.name)]),
    [
      ["Weekly Surprise Cake", ["Tart"]],
      ["Confectionery Box", ["Confectionery Box"]],
      ["NO PRODUCT LINE", ["Secret Mission"]],
    ],
  );
});

test("subcategory follows its parent's line; unknown keys count as unlinked", () => {
  const groups = groupCategoriesByLine(
    [
      cat("p", "Boxes", "confectionery"),
      cat("k", "Mini", null, "p"),
      cat("x", "Old", "deleted_line"),
    ],
    lines,
  );
  assert.deepEqual(
    groups.map((g) => [g.key, g.items.map((i) => [i.category.name, i.depth])]),
    [
      [
        "confectionery",
        [
          ["Boxes", 0],
          ["Mini", 1],
        ],
      ],
      [null, [["Old", 0]]],
    ],
  );
});
