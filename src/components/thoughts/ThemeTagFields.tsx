import { useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { createTheme, ensureTag, useRefreshThoughts, type ThoughtIndex } from "@/lib/thoughts/data";

/** Label + field pairs for Themes and Tags, used for notes, boards and sources (two-column grid). */
export function ThemeTagFields({
  index,
  themeIds,
  tagIds = [],
  onTheme,
  onTag,
}: {
  index: ThoughtIndex;
  themeIds: string[];
  tagIds?: string[];
  onTheme: (id: string, on: boolean) => Promise<unknown>;
  onTag?: ((id: string, on: boolean) => Promise<unknown>) | undefined;
}) {
  const refresh = useRefreshThoughts();
  const [tagInput, setTagInput] = useState("");
  const [themeQ, setThemeQ] = useState("");

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
    await refresh();
  };

  const themePath = (id: string) => {
    const parts: string[] = [];
    let cur = index.themeById.get(id);
    let guard = 0;
    while (cur && guard++ < 10) {
      parts.unshift(cur.name);
      cur = cur.parent_id ? index.themeById.get(cur.parent_id) : undefined;
    }
    return parts.join(" / ");
  };

  const sortedThemes = useMemo(
    () =>
      index.themes
        .map((t) => ({ t, path: themePath(t.id) }))
        .sort((a, b) => a.path.localeCompare(b.path)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [index.themes],
  );
  const filteredThemes = sortedThemes.filter(
    ({ path }) => !themeQ.trim() || path.toLowerCase().includes(themeQ.trim().toLowerCase()),
  );

  const addTag = async () => {
    const name = tagInput.trim().replace(/^#/, "");
    if (!name) return;
    setTagInput("");
    await run(async () => {
      const tag = await ensureTag(name, index.tags);
      await onTag?.(tag.id, true);
    });
  };

  return (
    <>
      <span className="label-caps text-muted-foreground pt-1">Themes</span>
      <div className="flex flex-wrap gap-1 items-center">
        {themeIds.map((id) => (
          <span
            key={id}
            className="flex items-center gap-1 border border-border px-2 py-0.5 text-xs"
          >
            {themePath(id)}
            <button
              type="button"
              onClick={() => void run(() => onTheme(id, false))}
              aria-label="Remove theme"
              className="text-muted-foreground hover:text-foreground"
            >
              <X size={11} />
            </button>
          </span>
        ))}
        <Popover onOpenChange={(o) => !o && setThemeQ("")}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="flex items-center gap-1 border border-dashed border-border px-2 py-0.5 text-xs text-muted-foreground hover:text-foreground"
            >
              <Plus size={11} /> Theme
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-72 p-0 rounded-none" align="start">
            <input
              autoFocus
              value={themeQ}
              onChange={(e) => setThemeQ(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.nativeEvent.isComposing &&
                  themeQ.trim() &&
                  !sortedThemes.some(
                    ({ t }) => t.name.toLowerCase() === themeQ.trim().toLowerCase(),
                  )
                ) {
                  e.preventDefault();
                  const name = themeQ.trim();
                  setThemeQ("");
                  void run(async () => {
                    const t = await createTheme({ name });
                    await onTheme(t.id, true);
                  });
                }
              }}
              placeholder="Search or create theme…"
              className="w-full border-b border-border bg-transparent px-3 py-2 text-sm outline-none"
            />
            <div className="max-h-64 overflow-y-auto py-1">
              {filteredThemes.map(({ t, path }) => (
                <label
                  key={t.id}
                  className="flex items-center gap-2 px-3 py-1.5 text-sm hover:bg-muted cursor-pointer"
                >
                  <input
                    type="checkbox"
                    className="accent-foreground"
                    checked={themeIds.includes(t.id)}
                    onChange={() => void run(() => onTheme(t.id, !themeIds.includes(t.id)))}
                  />
                  <span className="truncate">{path}</span>
                </label>
              ))}
              {themeQ.trim() &&
                !sortedThemes.some(
                  ({ t }) => t.name.toLowerCase() === themeQ.trim().toLowerCase(),
                ) && (
                  <button
                    type="button"
                    className="block w-full px-3 py-1.5 text-left text-sm text-muted-foreground hover:bg-muted"
                    onClick={() => {
                      const name = themeQ.trim();
                      setThemeQ("");
                      void run(async () => {
                        const t = await createTheme({ name });
                        await onTheme(t.id, true);
                      });
                    }}
                  >
                    + Create theme “<span className="text-foreground">{themeQ.trim()}</span>”
                  </button>
                )}
              {!filteredThemes.length && !themeQ.trim() && (
                <p className="px-3 py-2 text-xs text-muted-foreground">
                  No themes yet. Type a name to create one.
                </p>
              )}
            </div>
          </PopoverContent>
        </Popover>
      </div>

      {onTag && (
        <>
          <span className="label-caps text-muted-foreground pt-1">Tags</span>
          <div className="flex flex-wrap gap-1 items-center">
            {tagIds.map((id) => (
              <span key={id} className="flex items-center gap-1 px-1.5 py-0.5 text-xs bg-muted">
                #{index.tagById.get(id)?.name}
                <button
                  type="button"
                  onClick={() => void run(() => onTag(id, false))}
                  aria-label="Remove tag"
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X size={11} />
                </button>
              </span>
            ))}
            <input
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === ",") && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void addTag();
                }
              }}
              onBlur={() => void addTag()}
              list="thought-tag-options"
              placeholder="+ tag"
              className="w-24 bg-transparent px-1 py-0.5 text-xs outline-none border-b border-transparent focus:border-border"
            />
            <datalist id="thought-tag-options">
              {index.tags.map((t) => (
                <option key={t.id} value={t.name} />
              ))}
            </datalist>
          </div>
        </>
      )}
    </>
  );
}
