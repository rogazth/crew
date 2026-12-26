import { Fragment, type CSSProperties } from "react";
import type { WrittenPicture } from "../../kit/markdownPictures";
import { useNear } from "../../kit/useNear";
import { envOfSession } from "../../lib/client/registry";
import { inLines } from "../../lib/pictures";
import { usePicturePath } from "../../state/chatPictures";
import { useSmall } from "../../state/thumbnails";
import { writtenPicture } from "../../state/viewer";
import { PressPicture } from "./PressPicture";

type Of = { sessionId: string; blockId: string; at: number | undefined };

/**
 * The pictures an agent wrote together, where it wrote them. Their lines and their height are there before they are, and neither changes when
 * they come: only how wide each one is.
 */
export function WrittenPictures({ pictures, ...of }: Of & { pictures: WrittenPicture[] }) {
  const [near, ref] = useNear();
  const lines = inLines(pictures);
  return (
    <span ref={ref} className="pics" data-across={Math.min(3, lines[0]!.length)}>
      {lines.map((line, at) => (
        <Fragment key={at}>
          {at > 0 && " "}
          <span className="pics-line">
            {line.map((picture, at) => (
              <Written key={at} {...of} {...picture} near={near} />
            ))}
          </span>
        </Fragment>
      ))}
    </span>
  );
}

/** One that can't be read is its words. */
function Written({ sessionId, blockId, at, href, words, near }: Of & WrittenPicture & { near: boolean }) {
  const path = usePicturePath(sessionId, href);
  const source = { env: envOfSession(sessionId), path: path ?? "", at };
  const small = useSmall(source, near && path !== null);
  if (path === null || small === null)
    return (
      <span className="pic-gone" title={path ?? href}>
        {words || "Image"}
      </span>
    );
  const shape = small && ({ "--ratio": small.width / small.height, "--own": small.width } as CSSProperties);
  return (
    <PressPicture sessionId={sessionId} picture={writtenPicture(blockId, words, source)} ground={small?.ground ?? null} {...(shape && { style: shape })}>
      {small && <img src={small.url} alt="" draggable={false} style={{ maxWidth: small.width, maxHeight: small.height }} />}
    </PressPicture>
  );
}
