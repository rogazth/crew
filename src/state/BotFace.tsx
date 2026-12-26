import { useBigFace, useFace, useOwnFace, useSeedFace } from "./faces";
import { useSessions } from "./sessions";

/** A bot's face, awake while it works. */
export function BotFace({ sessionId, size }: { sessionId: string; size: number }) {
  const awake = useSessions((state) => state.lights[sessionId] === "working");
  return <Drawn face={useFace(sessionId, awake)} size={size} />;
}

/** The face a bot would have. */
export function SeedFace({ seed, size }: { seed: string; size: number }) {
  return <Drawn face={useSeedFace(seed)} size={size} />;
}

/** The same, to be looked at: awake, and with nothing of it cut, as small ones are to fill their place. */
export function BigFace({ seed, size }: { seed: string; size: number }) {
  return <Whole face={useBigFace(seed)} size={size} />;
}

/** A bot's own, large and whole: awake while it works, or is looked at. */
export function OwnFace({ sessionId, size, looked }: { sessionId: string; size: number; looked: boolean }) {
  const works = useSessions((state) => state.lights[sessionId] === "working");
  return <Whole face={useOwnFace(sessionId, works || looked)} size={size} />;
}

function Whole({ face: { drawn, by }, size }: { face: { drawn: string | null; by: number }; size: number }) {
  return (
    <span data-big-face className="block flex-none" style={{ width: size, height: size }}>
      {drawn && <img src={drawn} alt="" draggable={false} className="block max-w-none" style={{ width: size * by, height: size * by, margin: (size * (1 - by)) / 2 }} />}
    </span>
  );
}

/** Its place is kept until it has loaded. */
function Drawn({ face, size }: { face: string | null; size: number }) {
  if (!face) return <span className="block flex-none" style={{ width: size, height: size }} />;
  return <img src={face} width={size} height={size} alt="" draggable={false} data-bot-face className="block max-w-none flex-none" />;
}
