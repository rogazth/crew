import { useFace, useSeedFace, type Face } from "./faces";
import { useSessions } from "./sessions";

/** A bot's face, awake while it works. */
export function BotFace({ sessionId, size }: { sessionId: string; size: number }) {
  const works = useSessions((state) => state.lights[sessionId] === "working");
  return <Drawn face={useFace(sessionId, works)} size={size} />;
}

/** The face a bot would have. */
export function SeedFace({ seed, size }: { seed: string; size: number }) {
  return <Drawn face={useSeedFace(seed, false)} size={size} />;
}

/** The same, to be looked at: awake. */
export function BigFace({ seed, size }: { seed: string; size: number }) {
  return <Drawn big face={useSeedFace(seed, true)} size={size} />;
}

/** A bot's own, large: awake while it works, or is looked at. */
export function OwnFace({ sessionId, size, looked }: { sessionId: string; size: number; looked: boolean }) {
  const works = useSessions((state) => state.lights[sessionId] === "working");
  return <Drawn big face={useFace(sessionId, works || looked)} size={size} />;
}

/** The picture is larger than its place, on every side alike, so that a wide face that leans is not cut. Its place is kept until it has loaded. */
function Drawn({ face: { drawn, by }, size, big = false }: { face: Face; size: number; big?: boolean }) {
  const [across, out] = [size * by, (size * (1 - by)) / 2];
  return (
    <span data-bot-face data-big-face={big || undefined} className="relative block flex-none" style={{ width: size, height: size }}>
      {drawn && <img src={drawn} alt="" draggable={false} className="absolute" style={{ width: across, height: across, maxWidth: "none", left: out, top: out }} />}
    </span>
  );
}
