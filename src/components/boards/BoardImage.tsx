import type { ImgHTMLAttributes } from "react";
import { useQuery } from "@tanstack/react-query";
import { boardImageSrc, isPrivateBoardImage } from "@/lib/boards/backend";

/** <img> for a stored board image. Private images are shown through a short-lived signed URL. */
export function BoardImage({
  src,
  ...rest
}: ImgHTMLAttributes<HTMLImageElement> & { src: string }) {
  const isPrivate = isPrivateBoardImage(src);
  const q = useQuery({
    queryKey: ["board-image", src],
    queryFn: () => boardImageSrc(src),
    enabled: isPrivate,
    staleTime: 45 * 60 * 1000,
    refetchInterval: 45 * 60 * 1000,
  });
  return <img {...rest} src={isPrivate ? q.data : src} />;
}
