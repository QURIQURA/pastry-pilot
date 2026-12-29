import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export const inputClass =
  "w-full min-h-[28px] border border-input bg-background px-2 py-0.5 font-body text-[13px] text-foreground outline-none focus:border-foreground";

export const buttonClass =
  "label-caps inline-flex min-h-[28px] items-center justify-center gap-1 border border-input bg-background px-2.5 py-0.5 text-foreground transition-colors hover:bg-secondary disabled:opacity-40";

export const primaryButtonClass =
  "label-caps inline-flex min-h-[28px] items-center justify-center gap-1 border border-foreground bg-foreground px-2.5 py-0.5 text-background transition-colors hover:opacity-90 disabled:opacity-40";

export function SectionCard({
  title,
  action,
  subtitle,
  children,
  muted,
  bodyClassName,
}: {
  title: string;
  action?: ReactNode;
  /** 헤더 바로 아래, 스크롤되는 본문 밖에 항상 보이는 줄 — 예: 합계 표시(2026-09-23) */
  subtitle?: ReactNode;
  children?: ReactNode;
  muted?: boolean;
  /** 본문 영역에 추가할 클래스 — 예: 좁은 그리드 칸에서 내용이 길어지면 스크롤되도록 max-h + overflow-y-auto */
  bodyClassName?: string;
}) {
  return (
    <section className={cn("border border-border bg-card", muted && "border-dashed opacity-70")}>
      <header className="flex items-center justify-between gap-2 border-b border-border px-2.5 py-1">
        <h2 className="label-caps text-muted-foreground">{title}</h2>
        {action}
      </header>
      {subtitle && (
        <div className="border-b border-dashed border-border bg-muted/30 px-2.5 py-1 font-mono text-xs tabular-nums text-foreground">
          {subtitle}
        </div>
      )}
      <div className={cn("p-2.5", bodyClassName)}>{children}</div>
    </section>
  );
}
