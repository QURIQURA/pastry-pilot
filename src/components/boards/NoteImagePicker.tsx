import { useState } from "react";
import { Images } from "lucide-react";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverAnchor } from "@/components/ui/popover";
import { NotePicker } from "@/components/thoughts/bits";
import { fetchNote, useThoughtIndex, type ThoughtNote } from "@/lib/thoughts/data";
import { IMAGE_SCHEME, displayTitle, noteImagePaths } from "@/lib/thoughts/links";
import { addLink, useRefreshWorkspace, useWorkspace } from "@/lib/boards/workspace";
import { BoardImage } from "./BoardImage";
import { buttonClass } from "./ui";

/** Put an image of a note on this Moodboard. The file is not copied: the item points to it. */
export function NoteImagePicker({
  boardId,
  add,
}: {
  boardId: string;
  add: (src: string) => Promise<string>;
}) {
  const { index } = useThoughtIndex();
  const { ready } = useWorkspace();
  const refresh = useRefreshWorkspace();
  const [picked, setPicked] = useState<{ note: ThoughtNote; paths: string[] | null } | null>(null);
  if (!index || !ready) return null;
  const pick = async (note: ThoughtNote) => {
    setPicked({ note, paths: null });
    try {
      setPicked({ note, paths: noteImagePaths((await fetchNote(note.id))?.content ?? "") });
    } catch (e) {
      setPicked(null);
      toast.error((e as Error).message);
    }
  };
  const place = async (src: string) => {
    if (!picked) return;
    try {
      const id = await add(src);
      await addLink({ note_id: picked.note.id, board_id: boardId, element_id: id });
      await refresh();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  return (
    <Popover open={!!picked} onOpenChange={(o) => !o && setPicked(null)}>
      <PopoverAnchor asChild>
        <span>
          <NotePicker
            notes={index.notes.filter((n) => !n.archived)}
            allowCreate={false}
            placeholder="Use images from which note?"
            onPick={(n) => void pick(n)}
            trigger={
              <button type="button" className={buttonClass}>
                <Images className="mr-1 inline h-3.5 w-3.5" />
                NOTE IMAGE
              </button>
            }
          />
        </span>
      </PopoverAnchor>
      <PopoverContent className="w-72 rounded-none p-3" align="end">
        <p className="mb-2 truncate text-xs">{picked && displayTitle(picked.note)}</p>
        {!picked?.paths ? (
          <p className="text-xs text-muted-foreground">Loading</p>
        ) : picked.paths.length === 0 ? (
          <p className="text-xs text-muted-foreground">이 노트에는 이미지가 없어요.</p>
        ) : (
          <div className="grid max-h-64 grid-cols-3 gap-1 overflow-y-auto">
            {picked.paths.map((p) => (
              <button
                key={p}
                type="button"
                className="aspect-square border border-border hover:border-foreground"
                onClick={() => void place(IMAGE_SCHEME + p)}
                aria-label="보드에 추가"
              >
                <BoardImage src={IMAGE_SCHEME + p} alt="" className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
