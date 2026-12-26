import type { CSSProperties, ReactNode } from "react";
import type { Ground } from "../../lib/ground";
import { viewPicture, type Shown } from "../../state/viewer";
import "./pictures.css";

type PressPictureProps = { sessionId: string; picture: Shown; ground: Ground; style?: CSSProperties; children: ReactNode };

/** A picture of the chat, to press. It opens the viewer, and leaves the keys where they were, for them to be there after. */
export function PressPicture({ sessionId, picture, ground, style, children }: PressPictureProps) {
  return (
    <button
      type="button"
      aria-label={`Open ${picture.name}`}
      title={picture.name}
      data-picture={picture.id}
      data-ground={ground ?? undefined}
      className="pic"
      style={style}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        // One inside a link is a picture first.
        event.preventDefault();
        event.stopPropagation();
        viewPicture({ picture, from: event.currentTarget, sessionId });
      }}
    >
      {children}
    </button>
  );
}
