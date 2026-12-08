import { OrderProductLineSettings } from "@/components/pilot/OrderProductLineSettings";
import { PopupWorkflowSettings } from "@/components/pilot/PopupWorkflowSettings";
import { useState, type ReactNode } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { CategoryManager } from "@/components/pilot/CategoryManager";
import { CakeSizeMouldPairs } from "@/components/pilot/CakeSizeMouldPairs";
import { MouldManager } from "@/components/pilot/MouldManager";
import { PastryMeasurementGuide } from "@/components/pilot/PastryMeasurementGuide";
import { CakeSizeManager } from "@/components/pilot/CakeSizeManager";
import { CustomSpecManager } from "@/components/pilot/CustomSpecManager";
import { ConfectionerySpecManager } from "@/components/pilot/ConfectionerySpecManager";
import { SizeSpecManager } from "@/components/pilot/SizeSpecManager";
import { BaseWeightManager } from "@/components/pilot/BaseWeightManager";
import { TechniqueCategoryManager } from "@/components/pilot/TechniqueCategoryManager";
import { MethodManager } from "@/components/pilot/MethodManager";
import { TaskTypeManager } from "@/components/pilot/TaskTypeManager";
import { DailyTaskTemplateManager } from "@/components/pilot/DailyTaskTemplateManager";
import { IngredientFunctionManager } from "@/components/pilot/IngredientFunctionManager";
import {
  IngredientGroupBulkAssign,
  IngredientGroupManager,
} from "@/components/pilot/IngredientGroupManager";
import { FlavourFamilyManager } from "@/components/pilot/FlavourFamilyManager";
import { AromaTagManager } from "@/components/pilot/AromaTagManager";
import { CostItemManager } from "@/components/pilot/CostItemManager";
import { MonthlyOverheadSettings } from "@/components/pilot/MonthlyOverheadSettings";
import { OrdersCalendarFeedSection } from "@/components/pilot/OrdersCalendarFeedSection";
import { OrderStatusColorsSettings } from "@/components/pilot/OrderStatusColorsSettings";
import { CustomerCareSettings } from "@/components/pilot/CustomerCareSettings";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({
    meta: [
      { title: "PILOT — Settings" },
      { name: "description", content: "PILOT settings: master data" },
      { property: "og:title", content: "PILOT — Settings" },
      {
        property: "og:description",
        content: "PILOT settings: master data",
      },
    ],
  }),
  component: SettingsPage,
});

/** 접이식 Settings 섹션 래퍼 — 화면이 길어지므로 섹션별로 접는다 */
function SettingsSection({
  title,
  defaultOpen = false,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "flex min-h-[32px] w-full items-center justify-between gap-2 border border-border bg-card px-3 py-1.5 text-left hover:bg-secondary",
        )}
      >
        <span className="label-caps text-muted-foreground">{title}</span>
        <span className="label-caps text-xs text-muted-foreground">
          {open ? "− CLOSE" : "+ OPEN"}
        </span>
      </button>
      {open && <div className="mt-2">{children}</div>}
    </div>
  );
}

/** 같은 계열 지표를 2열 그리드로 묶는 그룹 래퍼 (2026-09-23, 사용자 요청 — "규칙없이 나열" 개선) */
function SettingsGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <p className="label-caps text-[11px] text-muted-foreground">{label}</p>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">{children}</div>
    </div>
  );
}

function SettingsPage() {
  return (
    <div className="space-y-3">
      <div className="border-b border-border pb-4">
        <h1 className="label-caps text-foreground">SETTINGS</h1>
      </div>

      {/*
        2026-10-06 — 사용자 요청: 설정 항목이 나열식이라 직관적이지 않으니, 앱의 실제
        메뉴 구조(ORDERS / PRODUCTS / COMPONENTS / FORMULAS / INGREDIENTS / COST)를
        그대로 따라 그룹화한다. 각 그룹은 "그 메뉴의 상세 페이지에서 실제로 쓰이는
        드롭다운/마스터데이터가 어디에 있는지"를 기준으로 분류했다.
          - PRODUCTS: 제품 분류(CATEGORIES), 사이즈용 MOULDS, 제품의 TECHNIQUE CATEGORY
          - COMPONENTS: 컴포넌트 생성/작업 흐름에 쓰이는 WORKFLOW TEMPLATES, TASK TYPES
          - FORMULAS: 포뮬러 버전에 쓰이는 METHODS(기법 카테고리별), BASE WEIGHTS
          - INGREDIENTS: 재료 태깅용 FUNCTIONS / FLAVOUR FAMILIES / AROMA TAGS
          - COST: 제품 원가 계산에 쓰이는 COST ITEMS / MONTHLY OVERHEAD
      */}

      <SettingsSection title="사용 설명서 · 측정 순서와 크림 참고량">
        <PastryMeasurementGuide />
      </SettingsSection>

      <SettingsGroup label="ORDERS">
        <SettingsSection title="PRODUCT LINES" defaultOpen>
          <OrderProductLineSettings />
        </SettingsSection>
        <SettingsSection title="GOOGLE 캘린더 구독 (.ics)">
          <OrdersCalendarFeedSection />
        </SettingsSection>
        {/* DIETARY TAGS 편집은 SHCS admin > Questions에서 관리합니다. */}
        <SettingsSection title="SNL · 팝업 진행 단계" defaultOpen>
          <PopupWorkflowSettings />
        </SettingsSection>
        <SettingsSection title="ORDER STATUS COLORS" defaultOpen>
          <OrderStatusColorsSettings />
        </SettingsSection>
      </SettingsGroup>

      {/* 2026-11-06 사용자 요청: CUSTOMER CARE 단계와 문자/이메일 문구를 한 곳에서 관리 */}
      <SettingsSection title="CUSTOMER CARE · 단계와 문자/이메일 문구">
        <CustomerCareSettings />
      </SettingsSection>

      <SettingsSection title="공용 완성 규격 ↔ 시트 몰드 (나란히 비교)" defaultOpen>
        <p className="mb-3 text-sm text-muted-foreground">
          주문·제품·작업 세션·생산·원가·재고에서 같은 규격을 사용합니다. 제품별 판매가와 사용량은
          제품 화면에서 설정하세요.
        </p>
        <div className="mb-4">
          <CakeSizeMouldPairs />
        </div>
        {/* 2026-11-05: 공용 완성 규격 ↔ 시트 몰드를 나란히 놓고 비교하며 정리한다(좁은 화면에서는 위아래). */}
        <div className="grid grid-cols-1 items-start gap-3 xl:grid-cols-2">
          <div className="min-w-0 space-y-3">
            <CakeSizeManager />
            {/* 2026-11-26 (Issue #69): 공용 완성 규격 하위 CUSTOM — 멀티레이어 × 레이어별 컴포넌트 세트 */}
            <CustomSpecManager />
            {/* 2026-12-08 (Issue #102): Confectionery(정과 등) 제품 전용 규격 — 케익 사이즈와 분리 */}
            <ConfectionerySpecManager />
          </div>
          <div className="min-w-0">
            <MouldManager />
          </div>
        </div>
      </SettingsSection>

      <SettingsSection title="규격 스펙 (완성 사이즈 = 기준 × 개수의 합)" defaultOpen>
        <SizeSpecManager />
      </SettingsSection>

      <SettingsGroup label="PRODUCTS">
        <SettingsSection title="CATEGORIES" defaultOpen>
          <CategoryManager />
        </SettingsSection>
        <SettingsSection title="TECHNIQUE CATEGORIES">
          <TechniqueCategoryManager />
        </SettingsSection>
      </SettingsGroup>

      <SettingsGroup label="COMPONENTS">
        <SettingsSection title="TASK TYPES">
          <TaskTypeManager />
        </SettingsSection>
        <SettingsSection title="DAILY TASKS (제품과 무관한 작업)">
          <DailyTaskTemplateManager />
        </SettingsSection>
      </SettingsGroup>

      <SettingsGroup label="FORMULAS">
        <SettingsSection title="METHODS (TECHNIQUE CATEGORY별)">
          <MethodManager />
        </SettingsSection>
        <SettingsSection title="BASE WEIGHTS">
          <BaseWeightManager />
        </SettingsSection>
      </SettingsGroup>

      <SettingsGroup label="INGREDIENTS">
        <SettingsSection title="INGREDIENT FUNCTIONS">
          <IngredientFunctionManager />
        </SettingsSection>
        <SettingsSection title="INGREDIENT GROUPS (공정별 재료 분류 — WORK SESSION 자동 정렬 기준)">
          <div className="space-y-3">
            <IngredientGroupManager />
            <IngredientGroupBulkAssign />
          </div>
        </SettingsSection>
        <SettingsSection title="FLAVOUR FAMILIES">
          <FlavourFamilyManager />
        </SettingsSection>
        <SettingsSection title="AROMA TAGS">
          <AromaTagManager />
        </SettingsSection>
      </SettingsGroup>

      <SettingsGroup label="COST">
        <p className="mb-3 font-mono text-[11px] text-muted-foreground">
          PRODUCT 페이지의 "FULL PRODUCTION COST"는 RAW MATERIAL(재료 원가) + 여기 COST ITEMS의
          UTILITY/CONSUMABLE/PACKAGING(케익 1개당) + 아래 MONTHLY OVERHEAD(월 고정비÷월 예상 케익
          개수)를 모두 합한 금액입니다. 각 항목의 산정 근거는 COST ITEMS의 "이력"에서
          확인/수정하세요.
        </p>
        <SettingsSection title="COST ITEMS (UTILITY / PACKAGING / CONSUMABLE / OVERHEAD)">
          <CostItemManager />
        </SettingsSection>
        <SettingsSection title="MONTHLY OVERHEAD">
          <MonthlyOverheadSettings />
        </SettingsSection>
      </SettingsGroup>
    </div>
  );
}
