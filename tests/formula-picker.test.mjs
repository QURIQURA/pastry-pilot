import assert from "node:assert/strict";
import test from "node:test";
import { loadTs } from "./load-ts.mjs";

const { filterFormulaCandidates, hasLatestVersionDietaryTag } = await loadTs(
  "src/lib/formula-picker.ts",
);
const techniques = [
  { id: "pastry", slot_group: "SHEET" },
  { id: "sponge", parent_id: "pastry", slot_group: null },
  { id: "cream", slot_group: "CREAM" },
  { id: "fruit", slot_group: "FILLING" },
];
const formulas = [
  { id: "1", name: "Vanilla Chiffon", technique_category_id: "sponge" },
  { id: "2", name: "Vanilla Chantilly", technique_category_id: "cream" },
  { id: "3", name: "Lemon Curd", technique_category_id: "fruit" },
  { id: "4", name: "Legacy Recipe", technique_category_id: null },
  {
    id: "5",
    name: "Greek Yogurt Cream",
    technique_category_id: null,
    components: { technique_category_id: "cream" },
  },
];
const ids = (slot, selected = "", search = "", scope = "compatible") =>
  filterFormulaCandidates(formulas, techniques, slot, selected, search, scope).map((row) => row.id);

test("uses inherited and component technique groups with the existing insert/filling convention", () => {
  assert.deepEqual(ids("SHEET"), ["1"]);
  assert.deepEqual(ids("CREAM"), ["5", "2"]);
  assert.deepEqual(ids("FILLING"), ["3"]);
  assert.deepEqual(ids("INSERT"), ["3"]);
  assert.equal(ids("COOKIE").length, formulas.length);
});

test("keeps the linked formula visible through role and text filters", () => {
  assert.deepEqual(ids("SHEET", "2", "no match"), ["2"]);
  assert.deepEqual(ids("SHEET", "", " vanilla ", "all"), ["2", "1"]);
  assert.deepEqual(ids("SHEET", "", "legacy", "unclassified"), ["4"]);
});

test("a dietary tag on an earlier version does not qualify the newest version", () => {
  const versions = [
    { id: "new", version_number: 2 },
    { id: "old", version_number: 1 },
  ];
  assert.equal(
    hasLatestVersionDietaryTag(
      versions,
      [{ formula_version_id: "old", dietary_tag_id: "df" }],
      "df",
    ),
    false,
  );
  assert.equal(
    hasLatestVersionDietaryTag(
      versions,
      [{ formula_version_id: "new", dietary_tag_id: "df" }],
      "df",
    ),
    true,
  );
});

test("R&D experiment versions are skipped as the applied version until promoted (#112)", async () => {
  const { pickEffectiveFormulaVersion } = await loadTs("src/lib/formula.ts");
  const versions = [
    { id: "v1", version_number: 1 },
    { id: "v2", version_number: 2 },
    { id: "trial", version_number: 3 },
  ];
  assert.equal(pickEffectiveFormulaVersion(versions)?.id, "trial");
  assert.equal(pickEffectiveFormulaVersion(versions, new Set(["trial"]))?.id, "v2");
  // Nothing left after excluding: fall back to the highest version.
  assert.equal(pickEffectiveFormulaVersion([versions[2]], new Set(["trial"]))?.id, "trial");
  const links = [{ formula_version_id: "trial", dietary_tag_id: "gf" }];
  assert.equal(hasLatestVersionDietaryTag(versions, links, "gf"), true);
  assert.equal(hasLatestVersionDietaryTag(versions, links, "gf", new Set(["trial"])), false);
});
