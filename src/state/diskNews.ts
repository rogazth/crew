import { envOfSession, onConnected } from "../lib/client/registry";
import { isInFront, onFront } from "./front";
import { useSessions } from "./sessions";

/** Several things that end together are one piece of news. */
const TOGETHER = 60;

/** Hears when what is on a machine's disk may be other than what was read of it: the person is back in the window, an agent there ended its turn, or the machine is back. The answer ends it. */
export function onDiskNews(envId: string, hear: () => void): () => void {
  let waiting: ReturnType<typeof setTimeout> | undefined;
  const soon = () => {
    clearTimeout(waiting);
    waiting = setTimeout(hear, TOGETHER);
  };
  const stops = [
    onFront(() => {
      if (isInFront()) soon();
    }),
    onConnected((env) => {
      if (env === envId) soon();
    }),
    useSessions.subscribe((now, before) => {
      if (now.lights === before.lights) return;
      for (const id of Object.keys(before.lights)) if (before.lights[id] === "working" && now.lights[id] !== "working" && envOfSession(id) === envId) return soon();
    }),
  ];
  return () => {
    clearTimeout(waiting);
    for (const stop of stops) stop();
  };
}
