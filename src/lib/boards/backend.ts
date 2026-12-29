import { supabase } from "@/integrations/supabase/client";

/**
 * PILOT's data access for the board tools. Per-app file: WANN has its own version with the same
 * exports (see docs/CONNECTED_WORKSPACE.md, "공유 파일").
 */
export {
  currentUserId,
  designMoodboardItemsQuery,
  designMoodboardsQuery,
  type DesignMoodboard,
  type DesignMoodboardItem,
} from "@/lib/queries";

/** PILOT board images keep their existing public bucket and addresses. */
const BUCKET = "order-moodboards";

export async function uploadBoardImage(path: string, body: Blob, contentType?: string) {
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(path, body, contentType ? { contentType } : undefined);
  if (error) throw error;
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

export const isPrivateBoardImage = (_src: string) => false;

/** Address the browser can load right now. */
export async function boardImageSrc(src: string): Promise<string> {
  return src;
}
