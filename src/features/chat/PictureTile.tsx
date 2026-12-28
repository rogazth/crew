import type { ReactNode } from "react";
import { useNear } from "../../kit/useNear";
import { carries } from "../../state/carry";
import { useSmall, type Source } from "../../state/thumbnails";
import type { Shown } from "../../state/viewer";
import { PressPicture } from "./PressPicture";

/** A picture small and cut to one size, that opens whole. Its box is there before it is, so nothing moves when it comes. `children`: what is there of one that can't be read. */
export function PictureTile({ sessionId, picture, strip = false, children }: { sessionId: string; picture: Shown & { source: Source }; strip?: boolean; children?: ReactNode }) {
  const [near, ref] = useNear();
  const small = useSmall(picture.source, near);
  if (small === null) return children ? <span ref={ref}>{children}</span> : null;
  return (
    <span ref={ref} className={strip ? "pic-tile pic-strip" : "pic-tile"} {...carries({ envId: picture.source.env, path: picture.source.path, name: picture.file, size: null, at: picture.source.at ?? null, folder: false })}>
      <PressPicture sessionId={sessionId} picture={picture} ground={small?.ground ?? null}>
        {small && <img src={small.url} alt="" draggable={false} />}
      </PressPicture>
    </span>
  );
}
