import { useState, type ReactNode } from "react";
import { ChevronRight, ExternalLink, Trash2, X } from "lucide-react";
import {
  getMeta,
  newItemId,
  PRIORITY_LABEL,
  STATUS_LABEL,
  type NodeMeta,
  type NodeStatus,
  type Priority,
} from "@/lib/boards/mindmap-node-meta";
import { createPlannerTask } from "@/lib/boards/planner";
import { TaskLinks } from "./TaskLinks";
import { LinkedNotes, useBoardNav, useElementNotes } from "./LinkedNotes";

/** 마인드맵 우측 노드 상세 패널(2026-11-13) — 캔버스 위에 겹쳐 열려서 캔버스 크기·뷰포트를 바꾸지 않는다. */
export interface RelNode {
  id: string;
  title: string;
  edgeId: string;
  label: string;
}
export interface PanelNode {
  id: string;
  type: string;
  title: string;
  color?: string;
  data: Record<string, unknown>;
}
interface Props {
  boardId: string;
  node: PanelNode;
  parents?: RelNode[];
  children?: RelNode[];
  others?: RelNode[];
  colors?: readonly string[];
  /** 연결 관계 구역(마인드맵 전용) — false면 숨김 */
  showRelations?: boolean;
  /** 기본 정보 맨 위에 끼울 추가 입력(예: 매트릭스의 분류 선택) */
  extra?: ReactNode;
  plannerPrefix?: "Mindmap" | "Value Matrix";
  onDuplicate?: () => void;
  headerTitle?: string;
  taskRequest: number; // 값이 바뀌면 "작업 만들기" 폼을 연다(우클릭 메뉴)
  onTitle: (t: string) => void;
  onColor?: (c: string) => void;
  onMeta: (patch: Partial<NodeMeta>) => void;
  onEdgeLabel: (edgeId: string, label: string) => void;
  onGoto: (id: string) => void;
  onDelete: () => void;
  onClose: () => void;
  onCollapse: () => void;
}

const field =
  "w-full border border-border bg-background px-2 py-1 font-mono text-xs outline-none focus:border-foreground";

function Section({
  title,
  badge,
  defaultOpen = true,
  children,
}: {
  title: string;
  badge?: string | undefined;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-border">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-1 px-3 py-2 text-left font-mono text-[11px] font-semibold uppercase tracking-wide hover:bg-secondary"
      >
        <ChevronRight className={`h-3 w-3 transition-transform ${open ? "rotate-90" : ""}`} />
        {title}
        {badge && <span className="ml-auto font-normal text-muted-foreground">{badge}</span>}
      </button>
      {open && <div className="space-y-2 px-3 pb-3">{children}</div>}
    </section>
  );
}

function Tags({ tags, onChange }: { tags: string[]; onChange: (t: string[]) => void }) {
  const [v, setV] = useState("");
  const add = () => {
    const t = v.trim();
    if (t && !tags.includes(t)) onChange([...tags, t]);
    setV("");
  };
  return (
    <div className="flex flex-wrap items-center gap-1">
      {tags.map((t) => (
        <span
          key={t}
          className="inline-flex items-center gap-1 border border-border bg-secondary px-1.5 py-0.5 font-mono text-[11px]"
        >
          {t}
          <button
            type="button"
            aria-label="태그 삭제"
            onClick={() => onChange(tags.filter((x) => x !== t))}
          >
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
      <input
        className="min-w-[6rem] flex-1 border border-dashed border-border bg-background px-1.5 py-0.5 font-mono text-[11px] outline-none"
        placeholder="+ 태그 (Enter)"
        value={v}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          }
        }}
        onBlur={add}
      />
    </div>
  );
}

function LinkedNotesSection(p: Props & { description?: string | undefined }) {
  const nav = useBoardNav();
  const count = useElementNotes(p.boardId).get(p.node.id) ?? 0;
  if (!nav) return null;
  return (
    <Section title="연결된 노트" badge={count ? String(count) : undefined}>
      <LinkedNotes
        boardId={p.boardId}
        elementId={p.node.id}
        title={p.node.title}
        body={p.description}
      />
    </Section>
  );
}

export function MindmapDetailPanel(p: Props) {
  const meta = getMeta(p.node.data);
  const checklist = meta.checklist ?? [];
  const links = meta.links ?? [];
  const done = checklist.filter((c) => c.done).length;
  const isImage = p.node.type === "image";
  const [newItem, setNewItem] = useState("");

  const parents = p.parents ?? [];
  const kids = p.children ?? [];
  const others = p.others ?? [];
  const colors = p.colors ?? [];
  const rel = (title: string, list: RelNode[]) => (
    <div>
      <div className="mb-1 font-mono text-[10px] uppercase text-muted-foreground">{title}</div>
      {list.length === 0 ? (
        <div className="font-mono text-[11px] text-muted-foreground">없음</div>
      ) : (
        list.map((r) => (
          <div key={r.edgeId} className="mb-1 flex items-center gap-1">
            <button
              type="button"
              onClick={() => p.onGoto(r.id)}
              className="min-w-0 max-w-[45%] truncate border border-border px-1.5 py-0.5 text-left font-mono text-[11px] hover:bg-secondary"
              title={r.title}
            >
              {r.title || "(빈 노드)"}
            </button>
            <input
              className={`${field} !py-0.5`}
              placeholder="관계 글자"
              value={r.label}
              onChange={(e) => p.onEdgeLabel(r.edgeId, e.target.value)}
            />
          </div>
        ))
      )}
    </div>
  );

  return (
    <aside
      className="absolute inset-y-0 right-0 z-20 flex w-[340px] max-w-[92%] flex-col border-l border-border bg-card shadow-xl"
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header className="flex items-center gap-1 border-b border-border px-3 py-2">
        <span className="font-mono text-[11px] font-semibold uppercase">
          {p.headerTitle ?? "노드 상세"}
        </span>
        <span className="ml-auto" />
        <button
          type="button"
          title="패널 접기"
          className="p-1 hover:bg-secondary"
          onClick={p.onCollapse}
        >
          <ChevronRight className="h-4 w-4" />
        </button>
        <button
          type="button"
          title="닫기 (Esc)"
          className="p-1 hover:bg-secondary"
          onClick={p.onClose}
        >
          <X className="h-4 w-4" />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Section title="기본 정보">
          {p.extra}
          {!isImage && (
            <textarea
              className={`${field} resize-none text-sm font-semibold`}
              rows={2}
              placeholder="제목"
              value={p.node.title}
              onChange={(e) => p.onTitle(e.target.value)}
            />
          )}
          <textarea
            className={`${field} resize-y`}
            rows={3}
            placeholder="설명 — 이 노드가 무엇이고 왜 필요한지"
            value={meta.description ?? ""}
            onChange={(e) => p.onMeta({ description: e.target.value })}
          />
          <div className="grid grid-cols-2 gap-2">
            <label className="font-mono text-[10px] uppercase text-muted-foreground">
              우선순위
              <select
                className={field}
                value={meta.priority ?? ""}
                onChange={(e) => p.onMeta({ priority: e.target.value as Priority })}
              >
                <option value="">—</option>
                {Object.entries(PRIORITY_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label className="font-mono text-[10px] uppercase text-muted-foreground">
              상태
              <select
                className={field}
                value={meta.status ?? ""}
                onChange={(e) => p.onMeta({ status: e.target.value as NodeStatus })}
              >
                <option value="">—</option>
                {Object.entries(STATUS_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <Tags tags={meta.tags ?? []} onChange={(tags) => p.onMeta({ tags })} />
          {!isImage && p.onColor && colors.length > 0 && (
            <div className="flex items-center gap-1">
              {colors.map((c) => (
                <button
                  key={c}
                  type="button"
                  title="노드 색상"
                  onClick={() => p.onColor?.(c)}
                  className={`h-5 w-5 border ${p.node.color === c ? "border-foreground" : "border-black/30"}`}
                  style={{ background: c }}
                />
              ))}
            </div>
          )}
        </Section>

        <Section title="실행" badge={checklist.length ? `${done}/${checklist.length}` : undefined}>
          <div className="space-y-1">
            {checklist.map((c) => (
              <div key={c.id} className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={c.done}
                  onChange={() =>
                    p.onMeta({
                      checklist: checklist.map((x) =>
                        x.id === c.id ? { ...x, done: !x.done } : x,
                      ),
                    })
                  }
                />
                <input
                  className={`${field} !py-0.5 ${c.done ? "text-muted-foreground line-through" : ""}`}
                  value={c.text}
                  onChange={(e) =>
                    p.onMeta({
                      checklist: checklist.map((x) =>
                        x.id === c.id ? { ...x, text: e.target.value } : x,
                      ),
                    })
                  }
                />
                <input
                  type="date"
                  className="w-[7.2rem] border border-border bg-background px-1 py-0.5 font-mono text-[10px]"
                  value={c.due ?? ""}
                  onChange={(e) =>
                    p.onMeta({
                      checklist: checklist.map((x) =>
                        x.id === c.id ? { ...x, due: e.target.value } : x,
                      ),
                    })
                  }
                />
                <button
                  type="button"
                  aria-label="항목 삭제"
                  onClick={() => p.onMeta({ checklist: checklist.filter((x) => x.id !== c.id) })}
                >
                  <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                </button>
              </div>
            ))}
            <input
              className={`${field} border-dashed`}
              placeholder="+ 실행 항목 추가 (Enter)"
              value={newItem}
              onChange={(e) => setNewItem(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && newItem.trim()) {
                  p.onMeta({
                    checklist: [
                      ...checklist,
                      { id: newItemId(), text: newItem.trim(), done: false },
                    ],
                  });
                  setNewItem("");
                }
              }}
            />
          </div>
          <label className="block font-mono text-[10px] uppercase text-muted-foreground">
            마감일
            <input
              type="date"
              className={field}
              value={meta.due ?? ""}
              onChange={(e) => p.onMeta({ due: e.target.value })}
            />
          </label>
          <textarea
            className={`${field} resize-y`}
            rows={3}
            placeholder="메모"
            value={meta.notes ?? ""}
            onChange={(e) => p.onMeta({ notes: e.target.value })}
          />
          <div className="space-y-1">
            {links.map((l) => (
              <div key={l.id} className="flex items-center gap-1">
                <input
                  className={`${field} !w-24 !py-0.5`}
                  placeholder="이름"
                  value={l.label}
                  onChange={(e) =>
                    p.onMeta({
                      links: links.map((x) =>
                        x.id === l.id ? { ...x, label: e.target.value } : x,
                      ),
                    })
                  }
                />
                <input
                  className={`${field} !py-0.5`}
                  placeholder="https://"
                  value={l.url}
                  onChange={(e) =>
                    p.onMeta({
                      links: links.map((x) => (x.id === l.id ? { ...x, url: e.target.value } : x)),
                    })
                  }
                />
                {/^https?:\/\//i.test(l.url) && (
                  <a href={l.url} target="_blank" rel="noreferrer noopener" aria-label="열기">
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
                <button
                  type="button"
                  aria-label="링크 삭제"
                  onClick={() => p.onMeta({ links: links.filter((x) => x.id !== l.id) })}
                >
                  <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                </button>
              </div>
            ))}
            <button
              type="button"
              className="font-mono text-[11px] text-muted-foreground underline"
              onClick={() =>
                p.onMeta({ links: [...links, { id: newItemId(), label: "", url: "" }] })
              }
            >
              + 외부 링크
            </button>
          </div>
        </Section>

        {p.showRelations !== false && (
          <Section
            title="연결 관계"
            defaultOpen={false}
            badge={`${parents.length + kids.length + others.length}`}
          >
            {rel("부모", parents)}
            {rel("자식", kids)}
            {others.length > 0 && rel("기타 연결", others)}
          </Section>
        )}

        <LinkedNotesSection {...p} description={meta.description} />

        <Section
          title="연결된 작업"
          badge={(meta.taskIds?.length ?? 0) ? String(meta.taskIds?.length) : undefined}
        >
          <TaskLinks
            ids={meta.taskIds ?? []}
            title={p.node.title}
            taskRequest={p.taskRequest}
            onLink={(id) => p.onMeta({ taskIds: [...(meta.taskIds ?? []), id] })}
            onUnlink={(ids) =>
              p.onMeta({ taskIds: (meta.taskIds ?? []).filter((x) => !ids.includes(x)) })
            }
            create={(v) =>
              createPlannerTask({
                ...v,
                board_id: p.boardId,
                node_id: p.node.id,
                notes: meta.description || null,
                ...(p.plannerPrefix ? { prefix: p.plannerPrefix } : {}),
              })
            }
          />
        </Section>
      </div>
      <footer className="flex items-center gap-4 border-t border-border px-3 py-2">
        {p.onDuplicate && (
          <button
            type="button"
            onClick={p.onDuplicate}
            className="font-mono text-[11px] hover:underline"
          >
            복제
          </button>
        )}
        <button
          type="button"
          onClick={p.onDelete}
          className="inline-flex items-center gap-1 font-mono text-[11px] text-destructive hover:underline"
        >
          <Trash2 className="h-3 w-3" /> 삭제
        </button>
      </footer>
    </aside>
  );
}
