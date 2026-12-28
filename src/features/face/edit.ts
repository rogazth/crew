import type { ReactNode } from "react";
import type { Face } from "../../lib/botFace";

/** A bot's face as it is being made: every change is there at once. */
export type FaceEdit = {
  face: Face;
  /** The one it had before, which Reset goes back to. */
  was: Face;
  /** It drawn large and awake, that many pixels across. */
  big: (size: number) => ReactNode;
  onChange: (face: Face) => void;
};
