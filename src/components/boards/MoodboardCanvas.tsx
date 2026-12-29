import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eraser, ImagePlus, Move, NotebookText, RotateCw, StickyNote, X } from "lucide-react";
import { removeBackground } from "@imgly/background-removal";
import { supabase } from "@/integrations/supabase/client";
import {
  boardImageSrc,
  currentUserId,
  designMoodboardItemsQuery,
  uploadBoardImage,
  type DesignMoodboardItem,
} from "@/lib/boards/backend";
import { BoardImage, isNoteImage } from "./BoardImage";
import {
  LinkedNotes,
  NoteToBoard,
  useBoardNav,
  useElementNotes,
  useReportElement,
} from "./LinkedNotes";
import { NoteImagePicker } from "./NoteImagePicker";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SectionCard, buttonClass } from "@/components/boards/ui";
import { cn } from "@/lib/utils";

/**
 * ORDER 상세 맨 위 MOOD BOARD(2026-10-13 사용자 요청).
 * "피그마/PPT처럼 이미지를 스크랩해서 바로 붙여넣기할 수 있는 보드" — 고정 그리드가 아니라
 * 자유 좌표(x/y, px) 캔버스에 이미지/텍스트 메모를 흩뿌려 놓는 디자인 구상용 보드.
 * - 보드 영역 클릭(포커스) 후 Ctrl+V로 클립보드 이미지를 바로 붙여넣기(Clipboard API, paste 이벤트)
 * - + IMAGE로 파일 선택 업로드도 지원(저장 위치와 공개 여부는 lib/boards/backend.ts가 정한다)
 * - + NOTE로 포스트잇 스타일 텍스트 메모 추가
 * - 각 아이템은 드래그로 이동, 우하단 핸들로 리사이즈, 상단 중앙 핸들로 회전(틸트), 호버 시
 *   우상단 X로 삭제 — 2026-10-13 사용자 요청: "이미지 틸트 내가 조정할 수 있도록"(생성 시 랜덤으로
 *   주던 각도를 드래그로 직접 조절 가능하게).
 * - 메모(NOTE) 색상은 생성 시 랜덤 배정 후, 헤더의 네이티브 컬러 피커로 언제든 자유롭게
 *   바꿀 수 있다(2026-10-13 사용자 요청: "메모 컬러도 자율적으로 수정"). 2026-10-14 사용자
 *   요청으로 프리셋 스와치 버튼은 제거했다 — "기본으로 주어진 색상들이 실수로 자꾸 눌려서
 *   내가 정해둔 색상을 잃어버린다"는 피드백에 따라, 색상은 이제 컬러 피커로만 바꾼다
 *   (NOTE_COLORS 배열은 생성 시 랜덤 초기값 용도로만 남아있고 더 이상 클릭 가능한 버튼이 아님).
 * - 메모(NOTE) 카드 모양(셰입)도 사각형/정사각형/원형/삼각형 중 헤더에서 언제든 바꿀 수 있다
 *   (2026-10-14 사용자 요청: "메모 카드에 셰입 선택 옵션 추가" → "사각 하나를 정사각으로 바꾸고
 *   삼각형도 추가"). 이미지 카드는 대상 아님. 정사각형 선택 시 현재 폭/높이 중 작은 쪽으로
 *   맞춰 즉시 1:1 비율로 리사이즈한다(그래야 "정사각"이라는 이름이 실제와 맞음).
 * - 메모 색상에 두 번째 컬러(color2)를 추가하면 단색 대신 135deg 그라데이션으로 표시된다
 *   (2026-10-14 사용자 요청: "메모 컬러 그라데이션 기능도 추가"). color2를 다시 비우면 단색으로 복귀.
 * - 삼각형 등 셰입이 clip-path로 모서리를 잘라내면, 그 영역은 브라우저가 포인터 히트테스트
 *   대상에서도 제외해버려서 헤더(이동 트리거)가 거기 있으면 드래그가 먹통이 된다(2026-10-14
 *   사용자 리포트: "셰입에 따라 잘리면 활성화가 안 돼서 못 움직임"). 대책 C안(A+B 결합) 적용:
 *   (A) 셰입으로 잘리는 박스 "뒤"에 잘리지 않는 전체 사각형 투명 레이어를 깔아 바운딩 박스
 *       어디를 눌러도 최소한 이동은 되게 한다(보이는 부분은 그 위의 실제 콘텐츠가 그대로 받음).
 *   (B) 회전 핸들처럼 셰입 밖(좌상단)에 항상 보이는 전용 "이동" 그립 아이콘을 추가해 셰입과
 *       무관하게 확실한 그랩 지점을 제공한다.
 * - 메모 헤더(셰입/컬러/그라데이션 컨트롤)는 평소엔 숨겨져 있다가 카드에 마우스를 올렸을 때만
 *   보인다(2026-10-14 사용자 요청: "도형 프리셋도 시각적으로 거슬린다" A안 — 회전/리사이즈/삭제
 *   핸들과 동일한 group-hover 패턴으로 통일).
 * - 카드(이미지/메모 모두)는 어디를 클릭하든 항상 맨 앞으로 올라온다(2026-10-14 사용자 요청:
 *   "도형 어디를 눌러도 맨앞으로 당겨지도록, 이미지처럼" — 최상위 아이템 div에 캡처 단계
 *   onPointerDownCapture로 bringToFront를 걸어, 텍스트영역처럼 내부에서 stopPropagation하는
 *   요소를 클릭해도 항상 맨 앞으로 온다).
 * - 드래그/리사이즈/회전 중에는 로컬 상태(livePos)만 갱신하고, 포인터를 뗄 때(pointerup)만 DB에
 *   커밋한다 — WorkflowTimeline.tsx의 드래그 패턴과 동일한 방식(과도한 쓰기 방지).
 * - 이미지 카드는 호버 시 좌상단에 지우개 아이콘("배경 제거")이 뜬다(2026-10-14 사용자 요청:
 *   "무드보드에 이미지 배경지우는거 기능 추가할수있어?" → 서버 API 비용 없이 브라우저에서 바로
 *   처리하는 쪽을 선택). @imgly/background-removal(브라우저 WASM, API 키/서버 비용 없음)로 그
 *   자리에서 배경을 투명하게 만들고, 결과 PNG를 같은 Storage 버킷에 새 파일로 올린 뒤 그 아이템의
 *   image_url만 그걸로 바꾼다 — 처리 중엔 그 카드에만 로딩 스피너를 보여주고, 첫 호출 때 모델
 *   파일(수십MB)을 내려받느라 다소 걸릴 수 있다.
 * - 실행취소(2026-10-14 사용자 요청: "무드보드 액션 실행취소 할수있게 만들수있어? command+z누르면
 *   돌아가게") — 보드에 포커스가 있을 때(클릭 후 Ctrl+V 하는 것과 동일한 포커스 조건) ⌘Z/Ctrl+Z를
 *   누르면 바로 직전 액션(이동/리사이즈/회전/셰입/색상/그라데이션/메모 내용/배경 제거/추가/삭제)을
 *   하나씩 되돌린다. 인메모리 스택(undoStackRef)이라 새로고침하면 비워진다 — 서버에 영구 저장할
 *   만한 기능은 아니라고 판단했다. 삭제·배경 제거를 안전하게 되돌리려면 그 파일이 Storage에 그대로
 *   남아있어야 하므로, 2026-10-14부터 아이템 삭제/배경 제거 시 이전 Storage 파일을 더 이상 지우지
 *   않는다(약간의 스토리지 누적은 감수 — 완전한 되돌리기가 더 중요하다는 판단). 텍스트 박스 안에서
 *   누른 ⌘Z/Ctrl+Z는 브라우저 기본 텍스트 되돌리기로 그대로 넘긴다(여기서 가로채지 않음).
 */
/** 오더 무드보드/디자인 무드보드가 공유하는 아이템 형태 */
type MoodboardItem = Omit<DesignMoodboardItem, "board_id">;

/**
 * 아이템이 저장되는 곳. 디자인 보드(design_moodboard_items)와 PILOT 오더 무드보드
 * (order_moodboard_items)가 같은 캔버스를 쓴다. 기능은 100% 동일하다.
 */
export interface MoodboardSource {
  table: "design_moodboard_items";
  /** 이미지 경로의 폴더 — {user_id}/{folder}/... */
  folder: string;
  /** 새 아이템에 함께 저장할 소속 컬럼 */
  scopeFields: Record<string, string>;
  query: ReturnType<typeof designMoodboardItemsQuery>;
}

const BOARD_HEIGHT = 620;
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 4;
const DEFAULT_IMAGE_WIDTH = 200;
const DEFAULT_NOTE_SIZE = { width: 180, height: 140 };
const NOTE_COLORS = ["#fde68a", "#fecaca", "#bbf7d0", "#bfdbfe", "#e9d5ff"];

/**
 * 메모 카드 셰입(모양) 옵션(2026-10-14 사용자 요청: "고정된 사각형 말고 동그라미 등 다른 shape
 * 선택" → "사각 하나를 정사각으로 바꾸고 삼각형도 추가"). radiusClass는 둥근 모서리용, clipPath는
 * border-radius로 표현 안 되는 모양(삼각형)용 — 적용 시 둘 중 하나만 의미를 가진다.
 */
const NOTE_SHAPES = [
  {
    value: "rect",
    label: "Rectangle",
    radiusClass: "rounded-none",
    clipPath: null,
    forceSquare: false,
  },
  {
    value: "square",
    label: "Square",
    radiusClass: "rounded-none",
    clipPath: null,
    forceSquare: true,
  },
  {
    value: "circle",
    label: "Circle",
    radiusClass: "rounded-full",
    clipPath: null,
    forceSquare: false,
  },
  {
    value: "triangle",
    label: "Triangle",
    radiusClass: "rounded-none",
    clipPath: "polygon(50% 0%, 0% 100%, 100% 100%)",
    forceSquare: false,
  },
] as const;

function shapeRadiusClass(shape: string | null | undefined): string {
  return NOTE_SHAPES.find((s) => s.value === shape)?.radiusClass ?? "rounded-none";
}

function shapeClipPath(shape: string | null | undefined): string | undefined {
  return NOTE_SHAPES.find((s) => s.value === shape)?.clipPath ?? undefined;
}

/**
 * 메모 패턴(배경 꾸미기) 옵션 — 2026-10-15 사용자 요청: "메모도형 컬러 그라데이션이랑
 * 패턴-물결패턴지그재그패턴(두가지색상선택) 기능 추가". 기존 그라데이션 토글을 4가지 선택지로
 * 확장: 단색/그라데이션/물결/지그재그. 물결·지그재그도 그라데이션처럼 두 번째 컬러(color2)를 쓴다.
 */
const NOTE_PATTERNS = [
  { value: "solid", label: "Solid" },
  { value: "gradient", label: "Gradient" },
  { value: "wave", label: "Wave" },
  { value: "zigzag", label: "Zigzag" },
] as const;

type NotePatternValue = (typeof NOTE_PATTERNS)[number]["value"];

/** 물결 패턴용 SVG 타일(data URI) — 두 컬러로 가로 물결 띠를 반복시킨다. */
function wavePatternDataUri(c1: string, c2: string): string {
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='40' height='20'>` +
    `<rect width='40' height='20' fill='${c2}'/>` +
    `<path d='M0 12 Q10 2 20 12 T40 12 V20 H0 Z' fill='${c1}'/>` +
    `</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/**
 * 메모 배경 — pattern 값에 따라 단색/그라데이션/물결/지그재그 중 하나로 그린다. 과거 데이터
 * 호환: pattern 컬럼이 없던 시절 color2만으로 그라데이션을 표시하던 아이템은 마이그레이션 때
 * pattern="gradient"로 채워뒀으므로 별도 분기 없이 pattern 값만 보면 된다.
 */
function noteBackgroundStyle(
  item: Pick<MoodboardItem, "color" | "color2" | "pattern">,
): React.CSSProperties {
  const c1 = item.color ?? "#fde68a";
  const c2 = item.color2 ?? "#ffffff";
  const pattern = (item.pattern ?? "solid") as NotePatternValue;
  if (pattern === "gradient") {
    return { background: `linear-gradient(135deg, ${c1} 0%, ${c2} 100%)` };
  }
  if (pattern === "wave") {
    return {
      backgroundColor: c2,
      backgroundImage: wavePatternDataUri(c1, c2),
      backgroundRepeat: "repeat",
      backgroundSize: "40px 20px",
    };
  }
  if (pattern === "zigzag") {
    return {
      backgroundColor: c2,
      backgroundImage: [
        `linear-gradient(135deg, ${c1} 25%, transparent 25%)`,
        `linear-gradient(225deg, ${c1} 25%, transparent 25%)`,
        `linear-gradient(315deg, ${c1} 25%, transparent 25%)`,
        `linear-gradient(45deg, ${c1} 25%, transparent 25%)`,
      ].join(", "),
      backgroundPosition: "10px 0, 10px 0, 0 0, 0 0",
      backgroundSize: "20px 20px",
    };
  }
  return { background: c1 };
}

function readImageSize(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      resolve({ width: DEFAULT_IMAGE_WIDTH, height: DEFAULT_IMAGE_WIDTH });
      URL.revokeObjectURL(url);
    };
    img.src = url;
  });
}

type LivePos = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
};

/** 실행취소(⌘Z) 스택 항목 — 2026-10-14. "update"는 바뀐 필드만 이전 값으로 되돌리고,
 * "insert"는 방금 만든 아이템을 지우고, "delete"는 지워진 아이템을 그대로(같은 id로) 되살린다. */
type UndoEntry =
  | { type: "update"; id: string; before: Partial<MoodboardItem> }
  | { type: "insert"; id: string }
  | { type: "delete"; item: MoodboardItem };

const MAX_UNDO_ENTRIES = 50;

export function DesignMoodboardSection({
  boardId,
  title,
  focusItemId,
}: {
  boardId: string;
  title: string;
  focusItemId?: string | undefined;
}) {
  return (
    <MoodboardCanvas
      title={title}
      boardId={boardId}
      focusItemId={focusItemId}
      source={{
        table: "design_moodboard_items",
        folder: `design/${boardId}`,
        scopeFields: { board_id: boardId },
        query: designMoodboardItemsQuery(boardId),
      }}
    />
  );
}

/** Linked notes of one item: a small button on the card, with the number once there are any. */
function ItemNotes({
  boardId,
  item,
}: {
  boardId: string;
  item: Pick<MoodboardItem, "id" | "kind" | "content">;
}) {
  const count = useElementNotes(boardId).get(item.id) ?? 0;
  const text = item.kind === "note" ? (item.content ?? "").trim() : "";
  const [first = "", ...rest] = text.split("\n");
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "absolute -bottom-2 left-1/2 h-5 -translate-x-1/2 items-center gap-0.5 rounded-full border border-border bg-background px-1.5 font-mono text-[10px] text-muted-foreground hover:text-foreground data-[state=open]:flex",
            count ? "flex" : "hidden group-hover:flex",
          )}
          onPointerDown={(e) => e.stopPropagation()}
          title="연결된 노트"
        >
          <NotebookText className="h-3 w-3" /> {count || ""}
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="w-72 rounded-none p-3"
        // React sends the popover's events up to the canvas: without this, typing or dragging in it
        // would undo or move items on the board.
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        onPaste={(e) => e.stopPropagation()}
      >
        <LinkedNotes
          boardId={boardId}
          elementId={item.id}
          title={first || (item.kind === "image" ? "Moodboard image" : "")}
          body={rest.join("\n").trim()}
        />
      </PopoverContent>
    </Popover>
  );
}

export function MoodboardCanvas({
  source,
  title = "MOOD BOARD",
  boardId,
  focusItemId,
}: {
  source: MoodboardSource;
  /** Set for design boards; note links are offered only for these. */
  boardId?: string | undefined;
  /** Item to bring into view (link from a note). */
  focusItemId?: string | undefined;
  title?: string;
}) {
  const queryClient = useQueryClient();
  const { table: tableName, folder, scopeFields, query: queryOpts } = source;
  const items = useQuery(queryOpts);
  const boardRef = useRef<HTMLDivElement>(null);
  // 확대/축소·이동(Miro/Figma식, 2026-11-13) — view = 월드 원점의 화면 오프셋(x,y)과 배율(z).
  // Ctrl/⌘+휠·핀치 = 확대/축소(커서 기준), 휠 = 이동, 빈 곳 드래그 = 이동. 아이템 좌표는 항상 월드 좌표.
  const [view, setView] = useState({ x: 0, y: 0, z: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const worldRef = useRef<HTMLDivElement>(null);
  const panSession = useRef<{ sx: number; sy: number; vx: number; vy: number } | null>(null);
  const [panning, setPanning] = useState(false);
  const zoomAt = (factor: number, cx: number, cy: number) =>
    setView((v) => {
      const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.z * factor));
      const k = z / v.z;
      return { z, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
    });
  const zoomCenter = (factor: number) => {
    const r = boardRef.current?.getBoundingClientRect();
    zoomAt(factor, (r?.width ?? 800) / 2, BOARD_HEIGHT / 2);
  };
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [livePos, setLivePos] = useState<LivePos | null>(null);
  // 배경 제거 처리 중인 아이템 id — 한 번에 하나씩만 처리(2026-10-14)
  const [removingBgId, setRemovingBgId] = useState<string | null>(null);
  // 2026-10-21 버그수정: 네이티브 컬러 피커 팝업은 카드 밖에 떠서, 팝업으로 마우스를 옮기면
  // group-hover가 풀려 툴바(hidden)가 display:none이 되고 그 안의 <input type="color">가 사라져
  // 브라우저가 팝업을 닫아버렸다. 피커가 열려 있는 카드는 호버와 무관하게 툴바를 유지한다.
  const [colorPickerItemId, setColorPickerItemId] = useState<string | null>(null);
  // 실행취소(⌘Z) 스택 — 리렌더를 유발할 필요가 없어 ref로 둔다(2026-10-14)
  const undoStackRef = useRef<UndoEntry[]>([]);
  // 컬러 피커처럼 한 번의 "편집"이 onChange를 연속으로 여러 번 쏘는 입력을 하나의 되돌리기
  // 단계로 묶기 위한 보류 타이머 — key별(보통 item.id + 필드명)로 "최초 이전값"만 유지하다가
  // 잠깐(멈추면) 스택에 커밋한다.
  const pendingUndoRef = useRef<
    Map<string, { before: Partial<MoodboardItem>; timer: ReturnType<typeof setTimeout> }>
  >(new Map());

  const linkable = !!useBoardNav() && !!boardId;
  const [activeId, setActiveId] = useState<string | null>(null);
  useReportElement(activeId);

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: queryOpts.queryKey });
  };

  const rows = items.data ?? [];
  const maxZ = rows.reduce((m, it) => Math.max(m, it.z_index), 0);

  const pushUndo = (entry: UndoEntry) => {
    undoStackRef.current.push(entry);
    if (undoStackRef.current.length > MAX_UNDO_ENTRIES) undoStackRef.current.shift();
  };

  /** 드래그/색상피커처럼 짧은 시간에 여러 번 커밋되는 수정을 되돌리기 한 단계로 묶는다 —
   * coalesceMs 안에 같은 key로 또 호출되면 새 되돌리기 항목을 쌓지 않고 타이머만 리셋한다. */
  const commitUpdate = (
    item: MoodboardItem,
    patch: Partial<MoodboardItem>,
    options?: { coalesceKey?: string; coalesceMs?: number },
  ) => {
    const key = options?.coalesceKey ?? item.id;
    const existing = pendingUndoRef.current.get(key);
    const before: Partial<MoodboardItem> = existing
      ? existing.before
      : Object.fromEntries(
          Object.keys(patch).map((k) => [k, (item as Record<string, unknown>)[k]]),
        );
    if (existing) clearTimeout(existing.timer);
    const timer = setTimeout(() => {
      pendingUndoRef.current.delete(key);
      pushUndo({ type: "update", id: item.id, before });
    }, options?.coalesceMs ?? 500);
    pendingUndoRef.current.set(key, { before, timer });
    update.mutate({ id: item.id, patch });
  };

  const undo = async () => {
    const entry = undoStackRef.current.pop();
    if (!entry) return;
    try {
      if (entry.type === "update") {
        const { error: undoError } = await supabase
          .from(tableName)
          .update(entry.before)
          .eq("id", entry.id);
        if (undoError) throw undoError;
      } else if (entry.type === "insert") {
        const { error: undoError } = await supabase.from(tableName).delete().eq("id", entry.id);
        if (undoError) throw undoError;
      } else {
        const { error: undoError } = await supabase.from(tableName).insert(entry.item as never);
        if (undoError) throw undoError;
      }
      await invalidate();
    } catch (e) {
      setError(`Undo failed — ${(e as Error).message}`);
    }
  };

  /** 보드(canvas) 영역에 포커스가 있을 때만 ⌘Z/Ctrl+Z를 가로챈다 — 메모 텍스트 입력 중이면
   * 브라우저 기본 텍스트 되돌리기를 그대로 둔다(2026-10-14). */
  const handleBoardKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const isUndoShortcut = (e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z";
    if (!isUndoShortcut) return;
    if ((e.target as HTMLElement | null)?.closest("input, textarea")) return;
    e.preventDefault();
    void undo();
  };

  const insertImage = useMutation({
    mutationFn: async ({ file, x, y }: { file: File; x: number; y: number }) => {
      const userId = await currentUserId();
      const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
      const path = `${userId}/${folder}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
      const imageUrl = await uploadBoardImage(path, file, file.type || undefined);
      const dims = await readImageSize(file);
      const width = Math.min(dims.width || DEFAULT_IMAGE_WIDTH, DEFAULT_IMAGE_WIDTH * 1.4);
      const height = dims.width ? (dims.height * width) / dims.width : DEFAULT_IMAGE_WIDTH;
      const { data: inserted, error: insertError } = await supabase
        .from(tableName)
        .insert({
          user_id: userId,
          ...scopeFields,
          kind: "image",
          image_url: imageUrl,
          x,
          y,
          width,
          height,
          // 2026-10-13 사용자 요청: "처음 추가할 땐 기본적으로 틸트하지 않고 정각으로" —
          // 예전엔 랜덤 각도(-3~3도)로 자연스러운 스크랩북 느낌을 줬지만, 틸트를 직접
          // 조정하는 핸들이 생겼으니 시작은 0도(정각)로 두고 조정은 사용자가 하게 한다.
          rotation: 0,
          z_index: maxZ + 1,
        } as never)
        .select("id")
        .single();
      if (insertError) throw insertError;
      return inserted;
    },
    onSuccess: (inserted) => {
      pushUndo({ type: "insert", id: inserted.id });
      return invalidate();
    },
    onError: (e) => setError((e as Error).message),
  });

  const insertNote = useMutation({
    mutationFn: async ({ x, y }: { x: number; y: number }) => {
      const userId = await currentUserId();
      const color = NOTE_COLORS[Math.floor(Math.random() * NOTE_COLORS.length)] ?? NOTE_COLORS[0]!;
      const { data: inserted, error: insertError } = await supabase
        .from(tableName)
        .insert({
          user_id: userId,
          ...scopeFields,
          kind: "note",
          content: "",
          x,
          y,
          width: DEFAULT_NOTE_SIZE.width,
          height: DEFAULT_NOTE_SIZE.height,
          rotation: 0, // 2026-10-13 사용자 요청: 처음엔 정각으로, 틸트는 핸들로 직접 조정
          z_index: maxZ + 1,
          color,
        } as never)
        .select("id")
        .single();
      if (insertError) throw insertError;
      return inserted;
    },
    onSuccess: (inserted) => {
      pushUndo({ type: "insert", id: inserted.id });
      return invalidate();
    },
    onError: (e) => setError((e as Error).message),
  });

  const update = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Partial<MoodboardItem> }) => {
      const { error: updateError } = await supabase.from(tableName).update(patch).eq("id", id);
      if (updateError) throw updateError;
    },
    onSuccess: invalidate,
  });

  const remove = useMutation({
    // 2026-10-14 사용자 요청으로 실행취소를 지원하게 되면서, 삭제해도 Storage의 이미지 파일은
    // 더 이상 지우지 않는다 — 지워버리면 되돌리기(재삽입) 했을 때 image_url이 깨진 링크가 된다.
    mutationFn: async (item: MoodboardItem) => {
      const { error: deleteError } = await supabase.from(tableName).delete().eq("id", item.id);
      if (deleteError) throw deleteError;
      return item;
    },
    onSuccess: (item) => {
      pushUndo({ type: "delete", item });
      return invalidate();
    },
  });

  /**
   * 2026-10-14 사용자 요청: "무드보드에 이미지 배경지우는거 기능 추가할수있어?" — API 비용/키 없이
   * 브라우저에서 바로 처리하는 방식을 택했다(@imgly/background-removal, WASM 기반). 결과 PNG를
   * 같은 Storage 버킷에 새 파일로 올리고 그 아이템의 image_url만 교체한다. 원본 파일은 지우지
   * 않고 그대로 둔다 — 실행취소(⌘Z)로 되돌리면 image_url이 원본으로 다시 가리켜야 하기 때문.
   */
  const handleRemoveBackground = async (item: MoodboardItem) => {
    if (!item.image_url || removingBgId) return;
    const originalUrl = item.image_url;
    setRemovingBgId(item.id);
    setError(null);
    try {
      const sourceRes = await fetch(await boardImageSrc(originalUrl));
      if (!sourceRes.ok) throw new Error(`Could not load image (${sourceRes.status})`);
      const sourceBlob = await sourceRes.blob();
      const resultBlob = await removeBackground(sourceBlob);

      const userId = await currentUserId();
      const path = `${userId}/${folder}/${Date.now()}-${Math.random().toString(36).slice(2)}-nobg.png`;
      const imageUrl = await uploadBoardImage(path, resultBlob, "image/png");

      const { error: updateError } = await supabase
        .from(tableName)
        .update({ image_url: imageUrl })
        .eq("id", item.id);
      if (updateError) throw updateError;

      pushUndo({ type: "update", id: item.id, before: { image_url: originalUrl } });
      await invalidate();
    } catch (e) {
      setError(`Background removal failed — ${(e as Error).message}`);
    } finally {
      setRemovingBgId(null);
    }
  };

  /** A memo that stands for an existing note, or one of its images. The note itself is not copied. */
  const addFromNote = async (row: {
    kind: "note" | "image";
    content?: string;
    image_url?: string;
  }) => {
    const { data: inserted, error: insertError } = await supabase
      .from(tableName)
      .insert({
        user_id: await currentUserId(),
        ...scopeFields,
        ...row,
        ...defaultDropPoint(),
        ...(row.kind === "note"
          ? { ...DEFAULT_NOTE_SIZE, color: NOTE_COLORS[0] }
          : { width: DEFAULT_IMAGE_WIDTH, height: DEFAULT_IMAGE_WIDTH }),
        rotation: 0,
        z_index: maxZ + 1,
      } as never)
      .select("id")
      .single();
    if (insertError) throw insertError;
    pushUndo({ type: "insert", id: inserted.id });
    await invalidate();
    return inserted.id;
  };

  // 노트에서 특정 아이템으로 들어온 경우 — 대상마다 한 번, 그 아이템을 화면 가운데로.
  const focusedItem = useRef<string | null>(null);
  useEffect(() => {
    if (!focusItemId || focusedItem.current === focusItemId) return;
    const it = items.data?.find((r) => r.id === focusItemId);
    const r = boardRef.current?.getBoundingClientRect();
    if (!it || !r) return;
    focusedItem.current = focusItemId;
    setView({
      z: 1,
      x: r.width / 2 - (it.x + it.width / 2),
      y: BOARD_HEIGHT / 2 - (it.y + it.height / 2),
    });
    setActiveId(focusItemId);
  }, [focusItemId, items.data]);

  const bringToFront = (item: MoodboardItem) => {
    if (item.z_index === maxZ) return;
    update.mutate({ id: item.id, patch: { z_index: maxZ + 1 } });
  };

  const fitAll = () => {
    const r = boardRef.current?.getBoundingClientRect();
    if (!r || rows.length === 0) return setView({ x: 0, y: 0, z: 1 });
    const minX = Math.min(...rows.map((i) => i.x));
    const minY = Math.min(...rows.map((i) => i.y));
    const maxX = Math.max(...rows.map((i) => i.x + i.width));
    const maxY = Math.max(...rows.map((i) => i.y + i.height));
    const pad = 40;
    const z = Math.min(
      MAX_ZOOM,
      Math.max(
        MIN_ZOOM,
        Math.min(
          (r.width - pad * 2) / (maxX - minX || 1),
          (BOARD_HEIGHT - pad * 2) / (maxY - minY || 1),
        ),
      ),
    );
    setView({
      z,
      x: (r.width - (maxX - minX) * z) / 2 - minX * z,
      y: (BOARD_HEIGHT - (maxY - minY) * z) / 2 - minY * z,
    });
  };

  const cascadeOffset = (i: number) => i * 24;

  const defaultDropPoint = (i = 0) => {
    // 지금 보이는 화면 중앙(월드 좌표)에 놓는다.
    const rect = boardRef.current?.getBoundingClientRect();
    const v = viewRef.current;
    const cx = rect ? (rect.width / 2 - v.x) / v.z - DEFAULT_IMAGE_WIDTH / 2 : 40;
    const cy = rect ? (BOARD_HEIGHT / 2 - v.y) / v.z - DEFAULT_IMAGE_WIDTH / 2 : 40;
    return { x: cx + cascadeOffset(i), y: cy + cascadeOffset(i) };
  };

  const handlePaste = useCallback(
    (e: React.ClipboardEvent<HTMLDivElement>) => {
      const files = Array.from(e.clipboardData?.items ?? [])
        .filter((it) => it.kind === "file" && it.type.startsWith("image/"))
        .map((it) => it.getAsFile())
        .filter((f): f is File => f != null);
      if (files.length === 0) return;
      e.preventDefault();
      files.forEach((file, i) => {
        const { x, y } = defaultDropPoint(i);
        insertImage.mutate({ file, x, y });
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [insertImage],
  );

  const handleFileInput = (fileList: FileList | null) => {
    const files = Array.from(fileList ?? []);
    files.forEach((file, i) => {
      const { x, y } = defaultDropPoint(i);
      insertImage.mutate({ file, x, y });
    });
  };

  // ── 드래그/리사이즈(WorkflowTimeline.tsx와 동일한 패턴: 로컬 미리보기 → pointerup에 커밋) ──
  const dragSession = useRef<{
    id: string;
    mode: "move" | "resize" | "rotate";
    startX: number;
    startY: number;
    orig: { x: number; y: number; width: number; height: number; rotation: number };
    // "rotate" 모드 전용 — 아이템 중심(뷰포트 좌표)과 드래그 시작 각도
    centerX: number;
    centerY: number;
    startAngle: number;
  } | null>(null);

  const beginDrag = (e: React.PointerEvent, item: MoodboardItem, mode: "move" | "resize") => {
    e.preventDefault();
    if (mode === "move") bringToFront(item);
    dragSession.current = {
      id: item.id,
      mode,
      startX: e.clientX,
      startY: e.clientY,
      orig: {
        x: item.x,
        y: item.y,
        width: item.width,
        height: item.height,
        rotation: item.rotation,
      },
      centerX: 0,
      centerY: 0,
      startAngle: 0,
    };
    setLivePos({
      id: item.id,
      x: item.x,
      y: item.y,
      width: item.width,
      height: item.height,
      rotation: item.rotation,
    });
  };

  /** 상단 중앙 회전 핸들 — 아이템 중심에서 포인터까지의 각도 변화만큼 rotation을 더한다. */
  const beginRotate = (e: React.PointerEvent, item: MoodboardItem) => {
    e.preventDefault();
    e.stopPropagation();
    bringToFront(item);
    const rect = boardRef.current?.getBoundingClientRect();
    const v = viewRef.current;
    const centerX = (rect?.left ?? 0) + v.x + (item.x + item.width / 2) * v.z;
    const centerY = (rect?.top ?? 0) + v.y + (item.y + item.height / 2) * v.z;
    const startAngle = (Math.atan2(e.clientY - centerY, e.clientX - centerX) * 180) / Math.PI;
    dragSession.current = {
      id: item.id,
      mode: "rotate",
      startX: e.clientX,
      startY: e.clientY,
      orig: {
        x: item.x,
        y: item.y,
        width: item.width,
        height: item.height,
        rotation: item.rotation,
      },
      centerX,
      centerY,
      startAngle,
    };
    setLivePos({
      id: item.id,
      x: item.x,
      y: item.y,
      width: item.width,
      height: item.height,
      rotation: item.rotation,
    });
  };

  useEffect(() => {
    const el = boardRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      // Miro식: 휠 = 커서 기준 확대/축소(핀치는 더 민감하게), Shift+휠 = 이동.
      if (e.shiftKey) {
        setView((v) => ({ ...v, x: v.x - (e.deltaX || e.deltaY), y: v.y }));
      } else {
        const k = e.ctrlKey || e.metaKey ? 0.01 : 0.0015;
        zoomAt(Math.exp(-e.deltaY * k), e.clientX - r.left, e.clientY - r.top);
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    function onPanMove(e: PointerEvent) {
      const p = panSession.current;
      if (!p) return;
      setView((v) => ({ ...v, x: p.vx + e.clientX - p.sx, y: p.vy + e.clientY - p.sy }));
    }
    function onPanUp() {
      panSession.current = null;
      setPanning(false);
    }
    window.addEventListener("pointermove", onPanMove);
    window.addEventListener("pointerup", onPanUp);
    return () => {
      window.removeEventListener("pointermove", onPanMove);
      window.removeEventListener("pointerup", onPanUp);
    };
  }, []);

  useEffect(() => {
    function onMove(e: PointerEvent) {
      const s = dragSession.current;
      if (!s) return;
      const rect = boardRef.current?.getBoundingClientRect();
      void rect;
      const z = viewRef.current.z;
      const dx = (e.clientX - s.startX) / z;
      const dy = (e.clientY - s.startY) / z;
      if (s.mode === "move") {
        setLivePos({
          id: s.id,
          x: s.orig.x + dx,
          y: s.orig.y + dy,
          width: s.orig.width,
          height: s.orig.height,
          rotation: s.orig.rotation,
        });
      } else if (s.mode === "resize") {
        setLivePos({
          id: s.id,
          x: s.orig.x,
          y: s.orig.y,
          width: Math.max(60, s.orig.width + dx),
          height: Math.max(60, s.orig.height + dy),
          rotation: s.orig.rotation,
        });
      } else {
        const currentAngle =
          (Math.atan2(e.clientY - s.centerY, e.clientX - s.centerX) * 180) / Math.PI;
        setLivePos({
          id: s.id,
          x: s.orig.x,
          y: s.orig.y,
          width: s.orig.width,
          height: s.orig.height,
          rotation: s.orig.rotation + (currentAngle - s.startAngle),
        });
      }
    }
    function onUp() {
      const s = dragSession.current;
      dragSession.current = null;
      if (!s) return;
      setLivePos((lp) => {
        if (lp && lp.id === s.id) {
          const patch = {
            x: lp.x,
            y: lp.y,
            width: lp.width,
            height: lp.height,
            rotation: lp.rotation,
          };
          // 실제로 움직/크기/각도가 바뀐 경우에만 되돌리기 항목을 남긴다 — 그냥 클릭만 해서
          // 드래그가 시작·종료된 경우(이동량 0)까지 스택에 쌓이면 ⌘Z가 아무 변화 없는 단계를
          // 건너뛰어야 해서 거슬린다.
          const changed =
            patch.x !== s.orig.x ||
            patch.y !== s.orig.y ||
            patch.width !== s.orig.width ||
            patch.height !== s.orig.height ||
            patch.rotation !== s.orig.rotation;
          if (changed) {
            pushUndo({ type: "update", id: lp.id, before: s.orig });
            update.mutate({ id: lp.id, patch });
          }
        }
        return null;
      });
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <SectionCard
      title={title}
      action={
        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              handleFileInput(e.target.files);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            className={buttonClass}
            onClick={() => fileInputRef.current?.click()}
          >
            <ImagePlus className="mr-1 inline h-3.5 w-3.5" />
            IMAGE
          </button>
          <button
            type="button"
            className={buttonClass}
            onClick={() => insertNote.mutate(defaultDropPoint())}
          >
            <StickyNote className="mr-1 inline h-3.5 w-3.5" />
            NOTE
          </button>
          {linkable && (
            <>
              <NoteToBoard
                boardId={boardId}
                className={buttonClass}
                add={(t) => addFromNote({ kind: "note", content: t })}
              >
                <NotebookText className="mr-1 inline h-3.5 w-3.5" />
                LINK NOTE
              </NoteToBoard>
              <NoteImagePicker
                boardId={boardId}
                add={(src) => addFromNote({ kind: "image", image_url: src })}
              />
            </>
          )}
        </div>
      }
    >
      <div
        ref={boardRef}
        tabIndex={0}
        onPaste={handlePaste}
        onKeyDown={handleBoardKeyDown}
        className={cn(
          "relative touch-none select-none overflow-hidden border border-dashed border-border bg-secondary/30 outline-none focus:border-foreground",
          panning ? "cursor-grabbing" : "cursor-grab",
        )}
        style={{
          height: BOARD_HEIGHT,
          backgroundImage: "radial-gradient(circle, rgba(0,0,0,0.12) 1px, transparent 1px)",
          backgroundSize: `${24 * view.z}px ${24 * view.z}px`,
          backgroundPosition: `${view.x}px ${view.y}px`,
        }}
        onPointerDown={(e) => {
          // 아이템이 아닌 빈 곳을 누르면 캔버스를 잡고 이동한다.
          if (e.target !== e.currentTarget && e.target !== worldRef.current) return;
          setActiveId(null);
          panSession.current = { sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
          setPanning(true);
        }}
      >
        {rows.length === 0 && (
          <p className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center font-mono text-xs uppercase text-muted-foreground">
            Click here, then paste an image (Ctrl+V) · or use the IMAGE / NOTE buttons
          </p>
        )}
        <div
          ref={worldRef}
          className="absolute left-0 top-0"
          style={{
            width: 1,
            height: 1,
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})`,
            transformOrigin: "0 0",
          }}
        >
          {rows.map((item) => {
            const pos = livePos && livePos.id === item.id ? livePos : item;
            return (
              <div
                key={item.id}
                className={cn(
                  "group absolute",
                  linkable && activeId === item.id && "outline outline-1 outline-foreground",
                )}
                style={{
                  left: pos.x,
                  top: pos.y,
                  width: pos.width,
                  height: pos.height,
                  transform: `rotate(${pos.rotation}deg)`,
                  zIndex: item.z_index,
                }}
                // 2026-10-14 사용자 요청: "도형 어디를 눌러도 맨앞으로 당겨지도록, 이미지처럼" —
                // 캡처 단계에서 먼저 실행되므로 헤더/텍스트영역의 stopPropagation과 무관하게
                // 카드 어디를 클릭하든(텍스트영역 포함) 항상 맨 앞으로 올라온다.
                onPointerDownCapture={() => {
                  setActiveId(item.id);
                  bringToFront(item);
                }}
              >
                {/* (A) 셰입 클리핑 사각지대 대책 — 잘리지 않는 전체 박스 투명 이동 레이어를
                  셰입 박스보다 먼저(= 아래에) 둔다. 셰입이 그려진 부분은 그 위의 실제 헤더/
                  텍스트가 클릭을 받고, clip-path로 잘려나간 모서리만 이 레이어가 받아 이동으로
                  처리한다(2026-10-14 사용자 리포트 대응, C안). 이미지는 셰입 클리핑이 없어 불필요. */}
                {item.kind === "note" && (
                  <div
                    className="absolute inset-0 cursor-move"
                    onPointerDown={(e) => beginDrag(e, item, "move")}
                  />
                )}
                <div
                  className={cn(
                    "absolute inset-0 overflow-hidden border border-border bg-background shadow-sm",
                    item.kind === "note" && shapeRadiusClass(item.shape),
                  )}
                  style={
                    item.kind === "note" && shapeClipPath(item.shape)
                      ? { clipPath: shapeClipPath(item.shape) }
                      : undefined
                  }
                >
                  {item.kind === "image" ? (
                    <BoardImage
                      src={item.image_url ?? ""}
                      alt=""
                      draggable={false}
                      className="h-full w-full cursor-move object-cover"
                      onPointerDown={(e) => beginDrag(e, item, "move")}
                    />
                  ) : (
                    <div className="flex h-full flex-col" style={noteBackgroundStyle(item)}>
                      <div
                        className={cn(
                          "shrink-0 cursor-move flex-wrap items-center justify-between gap-1 px-1 py-0.5",
                          colorPickerItemId === item.id ? "flex" : "hidden group-hover:flex",
                        )}
                        onPointerDown={(e) => beginDrag(e, item, "move")}
                      >
                        {/* 셰입(모양) 선택 — 2026-10-14 사용자 요청: "메모 카드 모양을 동그라미 등으로 바꿀 수 있게" */}
                        <div
                          className="flex items-center gap-1"
                          onPointerDown={(e) => e.stopPropagation()}
                        >
                          {NOTE_SHAPES.map((s) => (
                            <button
                              key={s.value}
                              type="button"
                              title={s.label}
                              onClick={() => {
                                // 정사각형은 이름값대로 실제 1:1 비율이어야 하므로 선택 즉시
                                // 현재 폭/높이 중 작은 쪽으로 맞춰 리사이즈한다.
                                if (s.forceSquare) {
                                  const side = Math.min(item.width, item.height);
                                  pushUndo({
                                    type: "update",
                                    id: item.id,
                                    before: {
                                      shape: item.shape ?? "rect",
                                      width: item.width,
                                      height: item.height,
                                    },
                                  });
                                  update.mutate({
                                    id: item.id,
                                    patch: { shape: s.value, width: side, height: side },
                                  });
                                } else {
                                  pushUndo({
                                    type: "update",
                                    id: item.id,
                                    before: { shape: item.shape ?? "rect" },
                                  });
                                  update.mutate({ id: item.id, patch: { shape: s.value } });
                                }
                              }}
                              className={cn(
                                "flex h-3.5 w-3.5 shrink-0 items-center justify-center border",
                                (item.shape ?? "rect") === s.value
                                  ? "border-foreground"
                                  : "border-black/20",
                              )}
                            >
                              <span
                                className={cn("block h-2 w-2 bg-foreground/70", s.radiusClass)}
                                style={s.clipPath ? { clipPath: s.clipPath } : undefined}
                              />
                            </button>
                          ))}
                        </div>
                        {/* 자유 컬러 피커 — 2026-10-13 사용자 요청: "메모 컬러도 자율적으로 수정" */}
                        <label
                          className="relative h-3.5 w-3.5 shrink-0 cursor-pointer rounded-full border border-black/30"
                          style={{ backgroundColor: item.color ?? "#fde68a" }}
                          title="Pick any colour"
                          onPointerDown={(e) => e.stopPropagation()}
                        >
                          <input
                            type="color"
                            value={item.color ?? "#fde68a"}
                            onChange={(e) => commitUpdate(item, { color: e.target.value })}
                            onFocus={() => setColorPickerItemId(item.id)}
                            onBlur={() =>
                              setColorPickerItemId((cur) => (cur === item.id ? null : cur))
                            }
                            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                          />
                        </label>
                        {/* 패턴(배경 꾸미기) — 단색/그라데이션/물결/지그재그 중 선택
                          (2026-10-15 사용자 요청: "메모도형 컬러 그라데이션이랑 패턴-물결패턴
                          지그재그패턴(두가지색상선택) 기능 추가"). 단색이 아닌 패턴을 고르면 2번째
                          색상 피커가 나타난다 — 아직 color2가 없으면 흰색을 기본값으로 채워준다. */}
                        <div
                          className="flex items-center gap-1"
                          onPointerDown={(e) => e.stopPropagation()}
                        >
                          {NOTE_PATTERNS.map((p) => (
                            <button
                              key={p.value}
                              type="button"
                              title={p.label}
                              onClick={() => {
                                pushUndo({
                                  type: "update",
                                  id: item.id,
                                  before: {
                                    pattern: item.pattern ?? "solid",
                                    color2: item.color2 ?? null,
                                  },
                                });
                                update.mutate({
                                  id: item.id,
                                  patch: {
                                    pattern: p.value,
                                    ...(p.value !== "solid" && !item.color2
                                      ? { color2: "#ffffff" }
                                      : {}),
                                  },
                                });
                              }}
                              className={cn(
                                "h-3.5 w-3.5 shrink-0 rounded-full border",
                                (item.pattern ?? "solid") === p.value
                                  ? "border-foreground"
                                  : "border-black/30",
                              )}
                              style={noteBackgroundStyle({
                                color: item.color,
                                color2: item.color2 ?? "#ffffff",
                                pattern: p.value,
                              })}
                            />
                          ))}
                          {(item.pattern ?? "solid") !== "solid" && item.color2 && (
                            <label
                              className="relative h-3.5 w-3.5 shrink-0 cursor-pointer rounded-full border border-black/30"
                              style={{ backgroundColor: item.color2 }}
                              title="Second colour"
                            >
                              <input
                                type="color"
                                value={item.color2}
                                onChange={(e) => commitUpdate(item, { color2: e.target.value })}
                                onFocus={() => setColorPickerItemId(item.id)}
                                onBlur={() =>
                                  setColorPickerItemId((cur) => (cur === item.id ? null : cur))
                                }
                                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                              />
                            </label>
                          )}
                        </div>
                      </div>
                      <textarea
                        // 2026-10-14 사용자 요청: "마찬가지로 '메모' 플레이스홀더도 커서(호버) 뜨면
                        // 뜨도록" — 헤더처럼 "메모…" 안내문구도 평소엔 숨기고 호버했을 때만 보이게
                        // 한다(실제로 입력된 내용은 호버 여부와 무관하게 항상 보임).
                        className="flex-1 resize-none border-0 bg-transparent p-2 text-xs font-mono text-foreground outline-none placeholder:opacity-0 group-hover:placeholder:opacity-100"
                        defaultValue={item.content ?? ""}
                        placeholder="Note…"
                        onPointerDown={(e) => e.stopPropagation()}
                        onBlur={(e) => {
                          if (e.target.value !== (item.content ?? "")) {
                            pushUndo({
                              type: "update",
                              id: item.id,
                              before: { content: item.content ?? "" },
                            });
                            update.mutate({ id: item.id, patch: { content: e.target.value } });
                          }
                        }}
                      />
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="absolute -top-2 -right-2 hidden h-5 w-5 items-center justify-center rounded-full border border-border bg-background text-muted-foreground group-hover:flex hover:text-destructive"
                  onClick={() => remove.mutate(item)}
                  title="Delete"
                >
                  <X className="h-3 w-3" />
                </button>
                {/* 회전(틸트) 핸들 — 상단 중앙, 드래그하면 아이템 중심 기준으로 회전 */}
                <div
                  className="absolute -top-2 left-1/2 hidden h-5 w-5 -translate-x-1/2 cursor-grab items-center justify-center rounded-full border border-border bg-background text-muted-foreground group-hover:flex active:cursor-grabbing"
                  onPointerDown={(e) => beginRotate(e, item)}
                  title="Rotate"
                >
                  <RotateCw className="h-3 w-3" />
                </div>
                {/* (B) 전용 이동 그립 — 셰입(삼각형 등) 클리핑과 무관하게 항상 확실히 눌리는
                  그랩 지점(2026-10-14 사용자 리포트 대응, C안). 메모 카드만 대상. */}
                {item.kind === "note" && (
                  <div
                    className="absolute -top-2 -left-2 hidden h-5 w-5 cursor-move items-center justify-center rounded-full border border-border bg-background text-muted-foreground group-hover:flex"
                    onPointerDown={(e) => beginDrag(e, item, "move")}
                    title="Move"
                  >
                    <Move className="h-3 w-3" />
                  </div>
                )}
                {/* 2026-10-14 사용자 요청: "무드보드에 이미지 배경지우는거 기능 추가할수있어?" —
                  이미지 카드 좌상단에 호버하면 나타나는 지우개 버튼. 처리 중엔 스피너로 바뀌고
                  다른 아이템의 버튼은 비활성화된다(동시에 하나씩만). */}
                {linkable && <ItemNotes boardId={boardId} item={item} />}
                {/* 노트의 비공개 이미지는 공개 저장소에 복사본을 만들지 않도록 배경 제거를 숨긴다. */}
                {item.kind === "image" && !isNoteImage(item.image_url) && (
                  <button
                    type="button"
                    className={cn(
                      "absolute -top-2 -left-2 flex h-5 w-5 items-center justify-center rounded-full border border-border bg-background text-muted-foreground hover:text-foreground",
                      removingBgId === item.id ? "flex" : "hidden group-hover:flex",
                      removingBgId && removingBgId !== item.id && "pointer-events-none opacity-40",
                    )}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => void handleRemoveBackground(item)}
                    disabled={Boolean(removingBgId)}
                    title="Remove background"
                  >
                    {removingBgId === item.id ? (
                      <span className="h-2.5 w-2.5 animate-spin rounded-full border-2 border-muted-foreground border-t-transparent" />
                    ) : (
                      <Eraser className="h-3 w-3" />
                    )}
                  </button>
                )}
                <div
                  className="absolute -right-1 -bottom-1 h-3 w-3 cursor-nwse-resize border border-border bg-background opacity-0 group-hover:opacity-100"
                  onPointerDown={(e) => beginDrag(e, item, "resize")}
                />
              </div>
            );
          })}
        </div>
        <div
          className="absolute bottom-2 right-2 z-[9999] flex items-center border border-border bg-background font-mono text-xs"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="px-2 py-1 hover:bg-muted"
            onClick={() => zoomCenter(1 / 1.25)}
            title="축소"
          >
            −
          </button>
          <button
            type="button"
            className="min-w-[3.5rem] border-x border-border px-2 py-1 hover:bg-muted"
            onClick={() => setView({ x: 0, y: 0, z: 1 })}
            title="100%로 되돌리기"
          >
            {Math.round(view.z * 100)}%
          </button>
          <button
            type="button"
            className="px-2 py-1 hover:bg-muted"
            onClick={() => zoomCenter(1.25)}
            title="확대"
          >
            +
          </button>
          <button
            type="button"
            className="border-l border-border px-2 py-1 hover:bg-muted"
            onClick={fitAll}
            title="모든 아이템이 보이게 맞춤"
          >
            맞춤
          </button>
        </div>
      </div>
      {error && <p className={cn("mt-2 font-mono text-xs uppercase text-destructive")}>{error}</p>}
    </SectionCard>
  );
}
