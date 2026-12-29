import type { ImgHTMLAttributes } from "react";
import { useQuery } from "@tanstack/react-query";
import { boardImageSrc, isPrivateBoardImage } from "@/lib/boards/backend";
import { signThoughtImage } from "@/lib/thoughts/data";
import { IMAGE_SCHEME } from "@/lib/thoughts/links";

/** An image that belongs to a note. The board keeps a reference; the file stays in private storage. */
export const isNoteImage = (src: string | null) => !!src?.startsWith(IMAGE_SCHEME);

/** <img> for a stored board image. Private images are shown through a short-lived signed URL. */
export function BoardImage({
  src,
  ...rest
}: ImgHTMLAttributes<HTMLImageElement> & { src: string }) {
  const isPrivate = isNoteImage(src) || isPrivateBoardImage(src);
  const q = useQuery({
    queryKey: ["board-image", src],
    queryFn: () =>
      isNoteImage(src) ? signThoughtImage(src.slice(IMAGE_SCHEME.length)) : boardImageSrc(src),
    enabled: isPrivate,
    staleTime: 45 * 60 * 1000,
    refetchInterval: 45 * 60 * 1000,
  });
  return <img {...rest} src={isPrivate ? q.data : src} />;
}
