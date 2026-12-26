import { useNear } from "../../kit/useNear";
import { picturePath } from "../../lib/pictures";
import { useSmall } from "../../state/thumbnails";

type WrittenPictureProps = { href: string; words: string; envId: string; cwd: string; home: string | null };

/** A picture a page has, from beside it. One that can't be read is its words. */
export function WrittenPicture({ href, words, envId, cwd, home }: WrittenPictureProps) {
  const [near, ref] = useNear();
  const path = picturePath(href, { cwd, home });
  const small = useSmall({ env: envId, path: path ?? "" }, near && path !== null);
  if (path === null || small === null) return <span className="text-t3">{words || "Image"}</span>;
  return (
    <span ref={ref} className="inline-block min-h-10 max-w-full align-top">
      {small && <img src={small.url} alt={words} draggable={false} className="max-w-full rounded-r2" />}
    </span>
  );
}
