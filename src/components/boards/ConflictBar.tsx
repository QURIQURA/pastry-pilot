import { useEffect, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { BoardVersion } from "@/lib/boards/save";
import { buttonClass } from "./ui";

/** Shown when this board was changed in another window. Nothing is overwritten until the person picks. */
export function ConflictBar({
  onReload,
  onOverwrite,
}: {
  onReload: () => void;
  onOverwrite: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-2 border border-destructive px-3 py-2 font-mono text-xs"
    >
      <span className="min-w-0 flex-1">
        이 보드가 다른 창에서 바뀌어서 여기서 고친 내용은 아직 저장되지 않았어요.
      </span>
      <button
        type="button"
        className={buttonClass}
        onClick={() => {
          if (window.confirm("다른 창에서 저장한 내용을 불러올까요? 여기서 고친 내용은 사라져요."))
            onReload();
        }}
      >
        다른 창 내용 불러오기
      </button>
      <button
        type="button"
        className={buttonClass}
        onClick={() => {
          if (window.confirm("여기 내용으로 저장할까요? 다른 창에서 고친 내용은 사라져요."))
            onOverwrite();
        }}
      >
        여기 내용으로 저장
      </button>
    </div>
  );
}

/** Coming back to this window: load a newer copy, but only when nothing here is unsaved. */
export function useNewerBoard(
  boardId: string,
  version: BoardVersion,
  isClean: () => boolean,
  onReload: () => void,
) {
  const reload = useRef(onReload);
  reload.current = onReload;
  useEffect(() => {
    let alive = true;
    const check = async () => {
      if (document.visibilityState !== "visible" || version.current === null || !isClean()) return;
      const { data } = await supabase
        .from("design_moodboards")
        .select("content_version")
        .eq("id", boardId)
        .maybeSingle();
      if (alive && data && data.content_version > (version.current ?? 0) && isClean())
        reload.current();
    };
    const run = () => void check();
    window.addEventListener("focus", run);
    document.addEventListener("visibilitychange", run);
    return () => {
      alive = false;
      window.removeEventListener("focus", run);
      document.removeEventListener("visibilitychange", run);
    };
  }, [boardId, version, isClean]);
}
