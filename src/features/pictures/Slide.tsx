import type { CSSProperties } from "react";
import { Icon } from "../../kit/Icon";
import { Spinner } from "../../kit/Signal";
import { useFulls } from "../../state/fullPictures";
import { keyOf, useThumbnails } from "../../state/thumbnails";
import type { Shown } from "../../state/viewer";
import { pictureMenu } from "./keep";

type SlideProps = {
  picture: Shown;
  /** Where it waits to come in with a finger. Null: it is the one that is looked at. */
  side: "before" | "after" | null;
  /** What the hands take of the one that is looked at, once there is something to draw. */
  onHold: (hold: HTMLDivElement | null) => void;
  onProblem: (problem: string) => void;
};

/** One of the pictures the viewer goes through: small until all of it is here. */
export function Slide({ picture, side, onHold, onProblem }: SlideProps) {
  const small = useThumbnails((state) => ("source" in picture ? state[keyOf(picture.source)] : undefined));
  const full = useFulls((state) => state[picture.id]);
  const drawn = full ?? small;
  return (
    <div data-side={side ?? undefined} aria-hidden={side !== null || undefined}>
      {drawn ? (
        <div
          ref={side === null ? onHold : null}
          className={side === null ? "viewer-hold" : "viewer-beside"}
          data-ground={small?.ground ?? undefined}
          data-width={drawn.width}
          style={{ "--w": drawn.width, "--ratio": drawn.width / drawn.height } as CSSProperties}
          onContextMenu={(event) => {
            if (!full) return;
            event.preventDefault();
            void pictureMenu(full, picture.file, { x: event.clientX, y: event.clientY }).then((failed) => failed && onProblem("The picture could not be copied."));
          }}
        >
          <img src={drawn.url} alt={picture.name} draggable={false} />
        </div>
      ) : full === null ? (
        <p className="viewer-none">
          <Icon name="image" size={20} className="text-t3" />
          This picture can’t be read.
        </p>
      ) : (
        <span className="viewer-late">
          <Spinner />
        </span>
      )}
    </div>
  );
}
