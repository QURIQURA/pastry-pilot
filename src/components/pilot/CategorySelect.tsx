import { useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { categoriesQuery, pilotSettingsQuery, resolvedOrderProductLines } from "@/lib/queries";
import { groupCategoriesByLine } from "@/lib/category-lines";
import { selectClass } from "./ui";
import { CategoryCreateForm } from "./CategoryCreateForm";

const NEW_VALUE = "__new_category__";

/**
 * 카테고리 선택 드롭다운. 맨 아래 "+ NEW CATEGORY"로 즉석 생성 후 자동 선택.
 * 선택지는 SETTINGS → PRODUCT LINES 순서로 묶어 보여준다(pastry-pilot#100).
 *
 * NEW CATEGORY 창은 document.body로 portal 렌더한다. 이 드롭다운은 보통 다른 <form>
 * (NEW PRODUCT 모달)과 <label>(Field) 안에 놓이는데, 그 안에 <form>을 중첩하면 Chromium에서
 * 안쪽 폼의 React onSubmit이 실행되지 않고 브라우저 기본 제출(페이지 새로고침)이 일어나
 * 카테고리가 저장되지 않았다(2026-12-01). portal이어도 React 합성 이벤트는 바깥 폼으로
 * 올라가므로 CategoryCreateForm이 submit 전파를 멈춘다.
 */
export function CategorySelect({
  value,
  onChange,
  emptyLabel = "NO CATEGORY",
  className,
}: {
  value: string;
  onChange: (id: string) => void;
  emptyLabel?: string;
  className?: string;
}) {
  const categories = useQuery(categoriesQuery());
  const settings = useQuery(pilotSettingsQuery());
  const lines = resolvedOrderProductLines(settings.data?.product_lines);
  const groups = groupCategoriesByLine(categories.data ?? [], lines);
  const [creating, setCreating] = useState(false);

  return (
    <>
      <select
        className={className ?? selectClass}
        value={value}
        onChange={(e) => {
          if (e.target.value === NEW_VALUE) {
            setCreating(true);
            return;
          }
          onChange(e.target.value);
        }}
      >
        <option value="">{emptyLabel}</option>
        {groups.map((group) => (
          <optgroup key={group.key ?? "__none__"} label={group.label}>
            {group.items.map(({ category, depth }) => (
              <option key={category.id} value={category.id}>
                {`${"— ".repeat(depth)}${category.name}`}
              </option>
            ))}
          </optgroup>
        ))}
        <option value={NEW_VALUE}>+ NEW CATEGORY</option>
      </select>

      {creating &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-foreground/20 sm:items-center sm:p-3">
            <div className="w-full max-w-md border border-border bg-background">
              <div className="flex items-center justify-between border-b border-border px-3 py-2">
                <span className="label-caps">NEW CATEGORY</span>
                <button
                  type="button"
                  className="label-caps px-2 py-2"
                  onClick={() => setCreating(false)}
                >
                  CLOSE
                </button>
              </div>
              <div className="p-3">
                <CategoryCreateForm
                  onCancel={() => setCreating(false)}
                  onCreated={(id) => {
                    setCreating(false);
                    onChange(id);
                  }}
                />
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
