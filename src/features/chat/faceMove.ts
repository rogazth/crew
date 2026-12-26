import { takeArriving } from "../../state/arriving";
import { MOVE } from "./footMove";

/** How long the page the bot was made in is still seen, as it goes. */
const GONE_MS = 120;

/** The face of a bot that was just made goes from the page it was made in to its place in the chat. Meanwhile the rest of that page goes, and the rest of the chat shows. */
export function landFace(sessionId: string, chat: HTMLElement) {
  const left = takeArriving(sessionId);
  if (!left || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const face = chat.querySelector("[data-bot-face]");
  const to = face?.getBoundingClientRect();
  if (!face || !to?.width) return;
  const { left: x, top: y, width } = left.face;
  face.animate({ transform: [`translate(${x - to.left}px, ${y - to.top}px) scale(${width / to.width})`, "none"], transformOrigin: ["0 0", "0 0"] }, MOVE);
  const rest = face.closest(".talk") ? ".chat-foot, .talk-work" : ".chat-foot, .talk";
  for (const part of chat.querySelectorAll(rest)) part.animate({ opacity: [0, 1] }, MOVE);
  document.body.append(left.page);
  left.page.animate({ opacity: [1, 0] }, { duration: GONE_MS, fill: "forwards" });
  setTimeout(() => left.page.remove(), GONE_MS);
}
