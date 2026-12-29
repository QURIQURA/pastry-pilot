import { GitFork, Grid2x2, Images, Pin } from "lucide-react";
import { boardKind, type BoardKind } from "@/lib/boards/workspace";
import type { DesignMoodboard } from "@/lib/boards/backend";

const ICONS = { MOOD: Images, MIND: GitFork, MATRIX: Grid2x2 } as const;
export function BoardIcon({ kind, size = 14 }: { kind: string; size?: number }) {
  const Icon = ICONS[kind as BoardKind] ?? Images;
  return <Icon size={size} className="shrink-0 text-muted-foreground" />;
}

export type OpenBoard = (kind: BoardKind, id: string, elementId?: string) => void;

/** Boards as list rows, next to notes, in All Items, Themes, Archive and Pinned. */
export function BoardList({
  boards,
  onOpen,
  action,
  compact,
}: {
  boards: DesignMoodboard[];
  onOpen: OpenBoard;
  action?: ((b: DesignMoodboard) => React.ReactNode) | undefined;
  compact?: boolean;
}) {
  return (
    <ul className={compact ? "" : "divide-y divide-border border-y border-border"}>
      {boards.map((b) => (
        <li key={b.id} className="group flex items-center gap-2">
          <button
            type="button"
            onClick={() => onOpen(b.kind as BoardKind, b.id)}
            className={`flex min-w-0 flex-1 items-center gap-2 text-left text-sm hover:bg-muted ${compact ? "px-2 py-1" : "py-1.5"}`}
          >
            <BoardIcon kind={b.kind} size={compact ? 12 : 14} />
            <span className="truncate">{b.title}</span>
            {!compact && b.pinned && <Pin size={11} className="shrink-0" />}
            {!compact && (
              <span className="ml-auto shrink-0 pr-1 text-[10px] text-muted-foreground">
                {b.in_progress ? "In progress · " : ""}
                {boardKind(b.kind).label}
              </span>
            )}
          </button>
          {action?.(b)}
        </li>
      ))}
    </ul>
  );
}
