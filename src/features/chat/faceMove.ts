import { takeArriving } from "../../state/arriving";
import { gesture } from "../../state/botGestures";
import { MOVE } from "./footMove";

/** The face of a bot that was just made goes from the dialog it was made in to its place in the chat, and the rest of the chat shows meanwhile. */
export function landFace(sessionId: string, chat: HTMLElement) {
  const from = takeArriving(sessionId);
  if (!from || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const face = chat.querySelector("[data-bot-face]");
  const to = face?.getBoundingClientRect();
  if (!face || !to?.width) return;
  gesture(sessionId, "made");
  const { left: x, top: y, width } = from;
  face.animate({ transform: [`translate(${x - to.left}px, ${y - to.top}px) scale(${width / to.width})`, "none"], transformOrigin: ["0 0", "0 0"] }, MOVE);
  const rest = face.closest(".talk") ? ".chat-foot, .talk-work" : ".chat-foot, .talk";
  for (const part of chat.querySelectorAll(rest)) part.animate({ opacity: [0, 1] }, MOVE);
}
