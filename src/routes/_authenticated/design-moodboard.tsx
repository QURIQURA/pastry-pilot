import { createFileRoute } from "@tanstack/react-router";
import { DesignBoards } from "@/components/boards/DesignBoards";
import {
  ThoughtLibrary,
  type LibrarySearch,
  type LibraryView,
} from "@/components/thoughts/ThoughtLibrary";
import { Toaster } from "@/components/ui/sonner";

const VIEWS: LibraryView[] = ["inbox", "all", "themes", "graph", "sources", "archive"];
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

/**
 * DESIGN BOARD = Thought Library(상위 환경) + Moodboard / Mindmap / Value Matrix(작업 도구).
 * 명세: docs/CONNECTED_WORKSPACE.md
 */
export const Route = createFileRoute("/_authenticated/design-moodboard")({
  head: () => ({
    meta: [
      { title: "PILOT — Design Board" },
      { name: "description", content: "Thought library and design boards" },
      { property: "og:title", content: "PILOT — Design Board" },
      { property: "og:description", content: "Thought library and design boards" },
    ],
  }),
  // 2026-11-13: Planner에 연결된 Mindmap/Value Matrix TASK에서 "원본으로 이동" 딥링크용 —
  // ?board=&node=&tab= 으로 들어오면 그 보드·탭을 열고 해당 노드/카드로 바로 이동한다.
  validateSearch: (s: Record<string, unknown>): LibrarySearch => ({
    view: VIEWS.includes(s["view"] as LibraryView) ? (s["view"] as LibraryView) : undefined,
    note: str(s["note"]),
    theme: str(s["theme"]),
    source: str(s["source"]),
    focus: str(s["focus"]),
    board: str(s["board"]),
    node: str(s["node"]),
    tab: s["tab"] === "MIND" || s["tab"] === "MATRIX" || s["tab"] === "MOOD" ? s["tab"] : undefined,
  }),
  component: DesignBoardPage,
});

function DesignBoardPage() {
  const search = Route.useSearch();
  return (
    <>
      <ThoughtLibrary search={search} renderBoards={(p) => <DesignBoards key={p.kind} {...p} />} />
      <Toaster />
    </>
  );
}
