import { readFace } from "../../lib/botFace";
import { OwnFace } from "../../state/BotFace";
import { useChatMachine } from "../../state/chatMachine";
import { useFace } from "../../state/faces";
import { changeFace, type Profile } from "../../state/profiles";
import type { FaceEdit } from "../face/edit";

/** The face of the bot these settings are of, and whether it can have another now: it is kept on its machine. */
export function useFaceEdit({ sessionId, was }: Profile): { edit: FaceEdit; locked: boolean } {
  const known = useFace(sessionId);
  const off = useChatMachine(sessionId) !== null;
  const face = known ?? readFace(sessionId, undefined);
  return { edit: { face, was: was ?? face, big: (size) => <OwnFace sessionId={sessionId} size={size} />, onChange: changeFace }, locked: off || !known };
}
