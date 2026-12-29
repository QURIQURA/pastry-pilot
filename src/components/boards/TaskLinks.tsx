import { useCallback, useEffect, useState } from "react";
import { ExternalLink, Link2Off, Plus } from "lucide-react";
import {
  fetchPlannerTasks,
  searchPlannerTasks,
  setPlannerTaskDone,
  type PlannerTaskRef,
} from "@/lib/boards/planner";

const field =
  "w-full border border-border bg-background px-2 py-1 font-mono text-xs outline-none focus:border-foreground";

/**
 * Planner tasks linked to one note, board, node or card. The list holds ids only; title, due date and
 * done state are read from the Planner each time.
 */
export function TaskLinks({
  readOnly = false,
  ids,
  title = "",
  taskRequest = 0,
  onLink,
  onUnlink,
  create,
}: {
  /** Only list the tasks and their state (tasks linked further down, e.g. to the nodes of a board). */
  readOnly?: boolean;
  ids: string[];
  /** Suggested title for a new task. */
  title?: string;
  /** Opens the "new task" form when the number changes. */
  taskRequest?: number;
  onLink?: (id: string) => void;
  /** Removes links only; the Planner tasks stay. */
  onUnlink?: (ids: string[]) => void;
  create?: (v: {
    title: string;
    due_date: string | null;
  }) => Promise<{ task: PlannerTaskRef; duplicate: boolean }>;
}) {
  const idsKey = ids.join(",");
  const [tasks, setTasks] = useState<PlannerTaskRef[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"none" | "create" | "link">("none");
  const [newTitle, setNewTitle] = useState("");
  const [newDue, setNewDue] = useState("");
  const [q, setQ] = useState("");
  const [found, setFound] = useState<PlannerTaskRef[]>([]);

  const refresh = useCallback(async () => {
    if (!idsKey) {
      setTasks([]);
      return;
    }
    try {
      setTasks(await fetchPlannerTasks(idsKey.split(",")));
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [idsKey]);
  // 상태의 원천은 플래너 — 열 때·1분마다·창 복귀 시 다시 읽는다.
  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 60_000);
    const onVis = () => document.visibilityState === "visible" && void refresh();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [refresh]);
  useEffect(() => {
    if (taskRequest > 0) {
      setMode("create");
      setNewTitle(title);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskRequest]);

  const link = (id: string) => {
    if (!ids.includes(id)) onLink?.(id);
  };
  const doCreate = async () => {
    if (!newTitle.trim() || !create) return;
    if (!window.confirm(`플래너에 작업을 만들까요?\n\n"${newTitle.trim()}"`)) return;
    setBusy(true);
    try {
      const r = await create({ title: newTitle.trim(), due_date: newDue || null });
      link(r.task.id);
      if (r.duplicate) setErr("같은 작업이 이미 있어 새로 만들지 않고 기존 작업을 연결했어요.");
      else setErr(null);
      setMode("none");
      setNewTitle("");
      setNewDue("");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const doSearch = async () => {
    setBusy(true);
    try {
      setFound(await searchPlannerTasks(q));
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const toggle = async (t: PlannerTaskRef) => {
    setTasks((ts) => ts.map((x) => (x.id === t.id ? { ...x, completed: !t.completed } : x)));
    try {
      await setPlannerTaskDone(t.id, !t.completed);
      window.dispatchEvent(new Event("mm-tasks-changed"));
    } catch (e) {
      setErr((e as Error).message);
      void refresh();
    }
  };
  const missing = ids.filter((id) => !tasks.some((t) => t.id === id));

  return (
    <div className="space-y-2">
      {tasks.map((t) => (
        <div key={t.id} className="flex items-start gap-2 border border-border p-1.5">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={t.completed}
            onChange={() => void toggle(t)}
            aria-label="완료"
          />
          <div className="min-w-0 flex-1">
            <div
              className={`font-mono text-xs ${t.completed ? "text-muted-foreground line-through" : ""}`}
            >
              {t.title}
            </div>
            <div className="font-mono text-[10px] text-muted-foreground">
              {[t.project_name, t.due_date].filter(Boolean).join(" · ") || "프로젝트 없음"}
            </div>
          </div>
          {!readOnly && (
            <button
              type="button"
              title="연결 해제(플래너 작업은 지우지 않아요)"
              onClick={() => onUnlink?.([t.id])}
              className="p-1 text-muted-foreground hover:text-foreground"
            >
              <Link2Off className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      ))}
      {missing.length > 0 &&
        tasks.length + missing.length > 0 &&
        !err &&
        ids.length > tasks.length && (
          <div className="font-mono text-[10px] text-muted-foreground">
            플래너에서 찾을 수 없는 작업 {missing.length}개(삭제됨?){" "}
            {!readOnly && (
              <button type="button" className="underline" onClick={() => onUnlink?.(missing)}>
                연결 정리
              </button>
            )}
          </div>
        )}
      {ids.length === 0 && (
        <div className="font-mono text-[11px] text-muted-foreground">연결된 작업이 없어요.</div>
      )}
      {!readOnly && (
        <div className="flex gap-1">
          <button
            type="button"
            className="inline-flex items-center gap-1 border border-input px-2 py-1 font-mono text-[11px] hover:bg-secondary"
            onClick={() => {
              setMode(mode === "create" ? "none" : "create");
              setNewTitle(title);
            }}
          >
            <Plus className="h-3 w-3" /> 작업 만들기
          </button>
          <button
            type="button"
            className="inline-flex items-center gap-1 border border-input px-2 py-1 font-mono text-[11px] hover:bg-secondary"
            onClick={() => {
              setMode(mode === "link" ? "none" : "link");
              if (mode !== "link") void doSearch();
            }}
          >
            <ExternalLink className="h-3 w-3" /> 기존 작업 연결
          </button>
        </div>
      )}
      {mode === "create" && (
        <div className="space-y-1 border border-dashed border-border p-2">
          <input
            className={field}
            placeholder="작업 제목"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
          />
          <input
            className={field}
            type="date"
            value={newDue}
            onChange={(e) => setNewDue(e.target.value)}
          />
          <div className="flex gap-1">
            <button
              type="button"
              disabled={busy || !newTitle.trim()}
              className="border border-foreground bg-foreground px-2 py-1 font-mono text-[11px] text-background disabled:opacity-40"
              onClick={() => void doCreate()}
            >
              {busy ? "만드는 중…" : "플래너에 만들기"}
            </button>
            <button
              type="button"
              className="px-2 py-1 font-mono text-[11px]"
              onClick={() => setMode("none")}
            >
              취소
            </button>
          </div>
        </div>
      )}
      {mode === "link" && (
        <div className="space-y-1 border border-dashed border-border p-2">
          <div className="flex gap-1">
            <input
              className={field}
              placeholder="작업 제목 검색"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void doSearch()}
            />
            <button
              type="button"
              className="border border-input px-2 font-mono text-[11px]"
              onClick={() => void doSearch()}
            >
              검색
            </button>
          </div>
          <div className="max-h-40 space-y-1 overflow-y-auto">
            {found.map((t) => (
              <button
                key={t.id}
                type="button"
                disabled={ids.includes(t.id)}
                onClick={() => {
                  link(t.id);
                  setMode("none");
                }}
                className="block w-full border border-border px-2 py-1 text-left font-mono text-[11px] hover:bg-secondary disabled:opacity-40"
              >
                {t.completed ? "✓ " : ""}
                {t.title}
                <span className="block text-[10px] text-muted-foreground">
                  {[t.project_name, t.due_date].filter(Boolean).join(" · ")}
                </span>
              </button>
            ))}
            {found.length === 0 && !busy && (
              <div className="font-mono text-[11px] text-muted-foreground">결과 없음</div>
            )}
          </div>
        </div>
      )}
      {err && <div className="font-mono text-[11px] text-destructive">{err}</div>}
    </div>
  );
}
