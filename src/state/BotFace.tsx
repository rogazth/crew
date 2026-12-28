import { lazy, Suspense, useState, type ComponentType } from "react";
import { writeFace, type Face } from "../lib/botFace";
import type { BloubProps } from "./Bloub";
import { useGestures, type Gesturing } from "./botGestures";
import { isBusy, moodOf, type BotMood } from "./botMood";
import { useChatMachine } from "./chatMachine";
import { useDoing } from "./doing";
import { useFace } from "./faces";
import { useSessions } from "./sessions";
import { useWritingTo } from "./writingTo";

/** Its own file, with all that draws it, for whoever has one. */
const Bloub = lazy<ComponentType<BloubProps>>(() => import("./Bloub").catch(() => ({ default: () => null })));

function useMood(sessionId: string): BotMood {
  const off = useChatMachine(sessionId) !== null;
  const doing = useDoing((state) => state[sessionId]);
  const told = useWritingTo((state) => state.sessionId === sessionId);
  return useSessions((state) => moodOf({ light: state.lights[sessionId], doing, told, off, at: state.rows[sessionId]?.updatedAt }, Date.now()));
}

type BotFaceProps = {
  sessionId: string;
  size: number;
  /** It is by something of before, and shows nothing of what the bot is on now. */
  past?: boolean;
};

/** A bot's face, awake while it works. */
export function BotFace({ sessionId, size, past = false }: BotFaceProps) {
  const now = useMood(sessionId);
  const gesturing = useGestures((state) => state[sessionId]);
  const mood = past ? "rests" : now;
  return <Drawn face={useFace(sessionId)} mood={mood} gesturing={past ? undefined : gesturing} awake={isBusy(mood)} size={size} />;
}

/** The face a bot would have. */
export function SeedFace({ face, size }: { face: Face; size: number }) {
  return <Drawn face={face} mood="rests" awake={false} size={size} />;
}

/** It winks at whoever it shows to. */
const useGreeting = () => useState<Gesturing>(() => ({ gesture: "winks", rank: 0, id: 0, at: Date.now() }))[0];

/** The same, to be looked at: awake. */
export function BigFace({ face, size }: { face: Face; size: number }) {
  return <Drawn big face={face} mood="rests" gesturing={useGreeting()} awake size={size} />;
}

/** A bot's own, large and awake. */
export function OwnFace({ sessionId, size }: { sessionId: string; size: number }) {
  const greeting = useGreeting();
  const gesturing = useGestures((state) => state[sessionId]) ?? greeting;
  return <Drawn big face={useFace(sessionId)} mood={useMood(sessionId)} gesturing={gesturing} awake size={size} />;
}

type DrawnProps = { /** Null while it is not known: its place is kept. */ face: Face | null; mood: BotMood; gesturing?: Gesturing | undefined; awake: boolean; size: number; big?: boolean };

/** How much larger than its place it is drawn: around it there is room for one that jumps or leans, and none of it is cut. */
const ROOM = 1.4;

function Drawn({ face, mood, gesturing, awake, size, big = false }: DrawnProps) {
  const across = size * ROOM;
  const out = (size - across) / 2;
  return (
    <span data-bot-face data-face={face ? writeFace(face) : undefined} data-big-face={big || undefined} className="relative block flex-none" style={{ width: size, height: size }}>
      {face && (
        <span className="absolute block" style={{ width: across, height: across, left: out, top: out }}>
          <Suspense>
            <Bloub face={face} mood={mood} gesturing={gesturing} awake={awake} big={big} size={across} />
          </Suspense>
        </span>
      )}
    </span>
  );
}
