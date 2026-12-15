/**
 * PILOT — FORMULA 도메인 헬퍼
 * 배합 데이터는 formulas가 아니라 formula_versions에 속한다.
 */
import type { Tables } from "@/integrations/supabase/types";

export type Mould = Tables<"moulds">;
export type Formula = Tables<"formulas">;
export type FormulaVersion = Tables<"formula_versions">;
export type FormulaVersionIngredient = Tables<"formula_version_ingredients">;
export type FormulaVersionBatch = Tables<"formula_version_batches">;

/**
 * 2026-12-14 사용자 확정 — DRAFT/CURRENT/TESTING 상태는 의미가 없다(적용 버전은 항상 버전 번호가 가장
 * 높은 것). formula_versions.status는 보관 표시용으로만 쓴다: ARCHIVED(보관/폐기), SUPERSEDED(옛 이전 버전).
 * 그 밖의 값(DRAFT 등)은 DB 기본값일 뿐 화면에 보이거나 판단에 쓰이지 않는다.
 */
export const ARCHIVE_STATUSES = ["ARCHIVED", "SUPERSEDED"] as const;

export function isArchivedStatus(status: string | null | undefined): boolean {
  return status === "ARCHIVED" || status === "SUPERSEDED";
}

export function versionLabel(versionNumber: number): string {
  return `V${versionNumber}`;
}

/**
 * "적용 버전" 선택 규칙 (2026-11-13, 사용자 확정): 상태와 무관하게 version_number가 가장 높은 것.
 * 과거 버전은 COMPONENTS 탭에서 직접 열어야만 보인다.
 * 2026-12-15 (#112): 아직 적용(PROMOTED)되지 않은 R&D 실험 버전(experimentOnly, experiment-versions.ts)은
 * 후보에서 뺀다. 남는 버전이 없으면 예전처럼 전체에서 고른다.
 */
export function pickEffectiveFormulaVersion<T extends { version_number: number; id?: string }>(
  versions: readonly T[],
  experimentOnly?: ReadonlySet<string>,
): T | null {
  if (versions.length === 0) return null;
  const usable =
    experimentOnly && experimentOnly.size
      ? versions.filter((v) => !(v.id && experimentOnly.has(v.id)))
      : versions;
  const pool = usable.length ? usable : versions;
  return pool.reduce((best, v) => (v.version_number > best.version_number ? v : best));
}

export const UNITS = ["g", "kg", "ml", "l", "ea", "%"] as const;

/** INGREDIENTS 표의 "보조 계량" 단위(2026-09-30) — 그램(계산용)과 별개로 표시용으로만 같이 적어두는
 * 계량 방법. 자유 텍스트였던 걸 드롭다운으로 바꾸면서, 제과에서 흔히 쓰는 단위를 미리 넣어둔다. */
export const SECONDARY_UNITS = [
  "개",
  "tsp",
  "tbsp",
  "cup",
  "oz",
  "pinch",
  "dash",
  "방울",
  "장",
  "스틱",
] as const;

/** 숫자 포맷 — 불필요한 소수점 제거 */
export function fmtNumber(value: number, digits = 1): string {
  if (!Number.isFinite(value)) return "—";
  const fixed = value.toFixed(digits);
  return fixed.replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");
}

export function parseNumber(input: string): number {
  const n = Number(input);
  return Number.isFinite(n) ? n : 0;
}

/** 그램 환산 (무게 단위만 합산 대상) */
export function toGrams(amount: number, unit: string): number | null {
  switch (unit) {
    case "g":
      return amount;
    case "kg":
      return amount * 1000;
    case "ml":
      return amount; // 1ml ≈ 1g 근사
    case "l":
      return amount * 1000;
    default:
      return null;
  }
}

export interface DiffRow {
  name: string;
  from: string | null;
  to: string | null;
}

/** 두 버전의 배합 차이 */
export function diffIngredients(
  a: { name: string; amount: number; unit: string }[],
  b: { name: string; amount: number; unit: string }[],
): DiffRow[] {
  const keys = Array.from(new Set([...a.map((r) => r.name), ...b.map((r) => r.name)])).sort();
  const rows: DiffRow[] = [];
  for (const name of keys) {
    const left = a.find((r) => r.name === name);
    const right = b.find((r) => r.name === name);
    const from = left ? `${fmtNumber(left.amount, 2)}${left.unit}` : null;
    const to = right ? `${fmtNumber(right.amount, 2)}${right.unit}` : null;
    if (from !== to) rows.push({ name, from, to });
  }
  return rows;
}
