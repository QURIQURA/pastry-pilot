import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { currentUserId, designMoodboardsQuery } from "@/lib/boards/backend";
import { DesignMoodboardSection } from "@/components/boards/MoodboardCanvas";
import { DesignMindmap } from "@/components/boards/DesignMindmap";
import { DesignValueMatrix } from "@/components/boards/DesignValueMatrix";
import { pickBoard, sortBoards, updateBoard } from "@/lib/boards/workspace";
import type { BoardToolProps } from "@/components/thoughts/ThoughtLibrary";
import { buttonClass, inputClass, primaryButtonClass } from "@/components/boards/ui";
import { cn } from "@/lib/utils";

/**
 * 시그니처 디자인 무드보드(2026-11-08) — 오더 하위가 아닌 독립 보드. 컨셉별로 보드를 여러 개 만들고
 * 목록에서 고른다(제목 수정/삭제 가능). 각 보드의 기능은 오더 무드보드와 동일.
 */
export function DesignBoards({ kind: tab, boardId, nodeId, onSelectBoard }: BoardToolProps) {
  const queryClient = useQueryClient();
  const boards = useQuery(designMoodboardsQuery());
  // 종류(tab)와 선택한 보드는 주소(?tab=&board=)가 정한다 — 뒤로 가기와 Planner 딥링크가 같은 보드로 돌아온다.
  // 제목 앞 숫자 기준 자연 정렬(01, 02, … 10) — 숫자 없는 제목은 그 뒤에 가나다/알파벳 순.
  const all = boards.data ?? [];
  const ofKind = sortBoards(all.filter((b) => b.kind === tab));
  const rows = ofKind.filter((b) => !b.archived);
  const archived = ofKind.filter((b) => b.archived);
  const [titleDraft, setTitleDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  const [showArchived, setShowArchived] = useState(false);
  const selected = pickBoard(all, tab, boardId);
  useEffect(() => {
    setTitleDraft(selected?.title ?? "");
  }, [selected?.id, selected?.title]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["design_moodboards"] });

  const create = useMutation({
    mutationFn: async () => {
      const userId = await currentUserId();
      const { data, error: e } = await supabase
        .from("design_moodboards")
        .insert({
          user_id: userId,
          kind: tab,
          title: `${tab === "MIND" ? "Mindmap" : tab === "MATRIX" ? "Value Matrix" : "Board"} ${ofKind.length + 1}`,
        })
        .select("id")
        .single();
      if (e) throw e;
      return data.id;
    },
    onSuccess: async (id) => {
      await refresh();
      onSelectBoard(id);
    },
    onError: (e) => setError((e as Error).message),
  });

  const rename = useMutation({
    mutationFn: async ({ id, title }: { id: string; title: string }) => {
      const { error: e } = await supabase
        .from("design_moodboards")
        .update({ title, updated_at: new Date().toISOString() })
        .eq("id", id);
      if (e) throw e;
    },
    onSuccess: refresh,
    onError: (e) => setError((e as Error).message),
  });

  // 복제 — 마인드맵/밸류 매트릭스는 내용(JSON)을 그대로 복사한다. 연결된 플래너 작업 id는 참조만 복사된다.
  const duplicate = useMutation({
    mutationFn: async (src: NonNullable<typeof selected>) => {
      const userId = await currentUserId();
      const { data, error: e } = await supabase
        .from("design_moodboards")
        .insert({
          user_id: userId,
          kind: src.kind,
          title: `${src.title} (복사)`,
          mindmap: src.mindmap,
          matrix: src.matrix,
        })
        .select("id")
        .single();
      if (e) throw e;
      return data.id;
    },
    onSuccess: async (id) => {
      await refresh();
      onSelectBoard(id);
    },
    onError: (e) => setError((e as Error).message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error: e } = await supabase.from("design_moodboards").delete().eq("id", id);
      if (e) throw e;
    },
    onSuccess: async () => {
      onSelectBoard(null);
      await refresh();
    },
    onError: (e) => setError((e as Error).message),
  });

  const archive = useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) => updateBoard(id, { archived: on }),
    onSuccess: refresh,
    onError: (e) => setError((e as Error).message),
  });

  const commitTitle = () => {
    const title = titleDraft.trim();
    if (!selected) return;
    if (!title) return setTitleDraft(selected.title);
    if (title !== selected.title) rename.mutate({ id: selected.id, title });
  };

  return (
    <div className="space-y-3">
      {error && <p className="font-mono text-xs text-destructive">{error}</p>}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-[220px_1fr]">
        <div className="space-y-2">
          <button
            type="button"
            className={cn(primaryButtonClass, "w-full")}
            disabled={create.isPending}
            onClick={() => create.mutate()}
          >
            + NEW {tab === "MIND" ? "MINDMAP" : tab === "MATRIX" ? "VALUE MATRIX" : "BOARD"}
          </button>
          {rows.length === 0 && !boards.isLoading && (
            <p className="font-mono text-xs text-muted-foreground">
              아직 없습니다. 위 NEW 버튼으로 첫{" "}
              {tab === "MIND" ? "마인드맵" : tab === "MATRIX" ? "밸류 매트릭스" : "컨셉 보드"}를
              만드세요.
            </p>
          )}
          <ul className="space-y-1">
            {[...rows, ...archived.filter((b) => showArchived || b.id === selected?.id)].map(
              (b) => (
                <li key={b.id}>
                  <button
                    type="button"
                    onClick={() => onSelectBoard(b.id)}
                    className={cn(
                      "w-full border px-3 py-2 text-left font-mono text-xs uppercase",
                      b.id === selected?.id
                        ? "border-foreground bg-foreground text-background"
                        : "hover:bg-muted",
                    )}
                  >
                    {b.title}
                    {b.archived && " · archived"}
                  </button>
                </li>
              ),
            )}
          </ul>
          {archived.length > 0 && (
            <button
              type="button"
              className="font-mono text-[11px] text-muted-foreground hover:text-foreground"
              onClick={() => setShowArchived(!showArchived)}
            >
              {showArchived ? "보관한 보드 숨기기" : `보관한 보드 ${archived.length}개 보기`}
            </button>
          )}
        </div>

        {selected && (
          <div className="min-w-0 space-y-3">
            <div className="flex items-center gap-2">
              <input
                className={cn(inputClass, "flex-1")}
                value={titleDraft}
                placeholder="Board title"
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />
              {tab !== "MOOD" && (
                <button
                  type="button"
                  className={buttonClass}
                  disabled={duplicate.isPending}
                  onClick={() => duplicate.mutate(selected)}
                >
                  DUPLICATE
                </button>
              )}
              {selected.archived !== undefined && (
                <button
                  type="button"
                  className={buttonClass}
                  disabled={archive.isPending}
                  onClick={() => archive.mutate({ id: selected.id, on: !selected.archived })}
                >
                  {selected.archived ? "RESTORE" : "ARCHIVE"}
                </button>
              )}
              <button
                type="button"
                className={buttonClass}
                onClick={() => {
                  if (window.confirm(`"${selected.title}" 를 안의 모든 내용과 함께 삭제할까요?`))
                    remove.mutate(selected.id);
                }}
              >
                DELETE
              </button>
            </div>
            {tab === "MOOD" ? (
              <DesignMoodboardSection
                key={selected.id}
                boardId={selected.id}
                title={selected.title}
                focusItemId={selected.id === boardId ? (nodeId ?? undefined) : undefined}
              />
            ) : tab === "MIND" ? (
              <DesignMindmap
                key={selected.id}
                boardId={selected.id}
                focusNodeId={selected.id === boardId ? (nodeId ?? undefined) : undefined}
              />
            ) : (
              <DesignValueMatrix
                key={selected.id}
                boardId={selected.id}
                focusCardId={selected.id === boardId ? (nodeId ?? undefined) : undefined}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
