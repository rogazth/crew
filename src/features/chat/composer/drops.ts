import { dropZone, type Load } from "../../../kit/drop";
import { attachBrought, attachThings, cantAttach } from "../../../state/attach";
import { useCarry } from "../../../state/carry";

const wordsFor = (count: number) => (count > 1 ? `Drop to attach ${count} files` : "Drop to attach");

/** All of a chat takes what is let go on it: it goes with the next message, and its composer has it. */
export function dropOnChat(chat: HTMLElement, sessionId: string): () => void {
  const things = (load: Load) => (load.is === "own" ? useCarry.getState().things : []);
  const last = () => [...chat.querySelectorAll(".write-file")].at(-1) ?? null;
  return dropZone(chat, {
    takes: (load) => {
      if (load.is === "outside") return { as: "all", says: wordsFor(load.count) };
      const held = things(load);
      const no = cantAttach(sessionId, held);
      if (no) return { as: "all", refuses: no, art: "folder" };
      return { as: "all", says: wordsFor(held.length), art: held.every(({ folder }) => folder) ? "folder" : { files: held.map(({ name }) => name) } };
    },
    drop: (load, _, brought, refuse) => {
      if (load.is === "own") attachThings(sessionId, things(load));
      else void attachBrought(sessionId, brought!, refuse);
      return last;
    },
  });
}
