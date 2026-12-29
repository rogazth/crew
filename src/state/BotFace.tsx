import { lazy, Suspense, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentType } from "react";
import { writeFace, type Face } from "../lib/botFace";
import { isCalm, isDark, onLook } from "../lib/windowLook";
import type { BloubProps } from "./Bloub";
import { aimGaze, releaseGaze, unwatchGaze, watchGaze, type Scene } from "./bloubFilms";
import { useGestures, type Gesturing } from "./botGestures";
import { isBusy, moodOf, type BotMood } from "./botMood";
import { useChatMachine } from "./chatMachine";
import { useDoing } from "./doing";
import { ROOM } from "./drawnFace";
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
  /** It is by the newest thing its bot said: it shows what the bot is on only while that is work. */
  atWork?: boolean;
  /** Its eyes follow the pointer while resting or pleased. Only BotRow and BotCell pass this. */
  looks?: boolean;
};

/** A bot's face, awake while it works. */
export function BotFace({ sessionId, size, past = false, atWork = false, looks }: BotFaceProps) {
  const now = useMood(sessionId);
  const gesturing = useGestures((state) => state[sessionId]);
  const rests = past || (atWork && !isBusy(now));
  const mood = rests ? "rests" : now;
  return <Drawn session={sessionId} face={useFace(sessionId)} mood={mood} gesturing={rests ? undefined : gesturing} awake={isBusy(mood)} size={size} {...(looks ? { looks } : {})} />;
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
  return <Drawn session={sessionId} big face={useFace(sessionId)} mood={useMood(sessionId)} gesturing={gesturing} awake size={size} />;
}

type DrawnProps = {
  /**
   * Whose face. The next bot is drawn on a canvas of its own, so this one is never left on it. None while a face is being
   * made: what was drawn stays until the new picture is ready.
   */
  session?: string;
  /** Null while it is not known: its place is kept. */
  face: Face | null;
  mood: BotMood;
  gesturing?: Gesturing | undefined;
  awake: boolean;
  size: number;
  big?: boolean;
  looks?: boolean;
};

/** Looks-eligible acts: open-eyed stills that may follow the pointer. */
const LOOK_ACTS = new Set(["rests", "pleased"]);

function Drawn({ session, face, mood, gesturing, awake, size, big = false, looks = false }: DrawnProps) {
  const across = size * ROOM;
  const out = (size - across) / 2;
  const dark = useSyncExternalStore(onLook, isDark);
  const calm = useSyncExternalStore(onLook, isCalm);
  const lookable = looks && !!face && !awake && !calm && !gesturing && LOOK_ACTS.has(mood);

  const overlayRef = useRef<HTMLCanvasElement>(null);
  const spanRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    if (!lookable || !face) return;
    const scene: Scene = { face, act: mood as "rests" | "pleased", size: across, dark };
    const canvas = overlayRef.current!;
    watchGaze(canvas, scene);
    return () => unwatchGaze(canvas);
  }, [lookable, face, mood, across, dark]);

  const onPointerEnter = (e: React.PointerEvent) => {
    if (!lookable || !face || e.pointerType === "touch" || !spanRef.current || !overlayRef.current) return;
    const box = spanRef.current.getBoundingClientRect();
    const x = Math.max(-0.85, Math.min(0.85, ((e.clientX - box.left) / box.width - 0.5) * 1.7));
    const y = Math.max(-0.85, Math.min(0.85, ((e.clientY - box.top) / box.height - 0.5) * 1.7));
    aimGaze(overlayRef.current, x, y);
  };
  const onPointerMove = onPointerEnter;
  const onPointerLeave = (e: React.PointerEvent) => {
    if (e.pointerType === "touch" || !overlayRef.current) return;
    releaseGaze(overlayRef.current);
  };

  return (
    <span
      ref={spanRef}
      data-bot-face
      data-face={face ? writeFace(face) : undefined}
      data-big-face={big || undefined}
      className="relative block flex-none"
      style={{ width: size, height: size }}
      onPointerEnter={lookable ? onPointerEnter : undefined}
      onPointerMove={lookable ? onPointerMove : undefined}
      onPointerLeave={lookable ? onPointerLeave : undefined}
    >
      {face && (
        <span className="absolute block" style={{ width: across, height: across, left: out, top: out }}>
          <Suspense>
            <Bloub key={session} face={face} mood={mood} gesturing={gesturing} awake={awake} big={big} size={across} />
          </Suspense>
          {lookable && <canvas ref={overlayRef} aria-hidden className="pointer-events-none absolute inset-0 block size-full" />}
        </span>
      )}
    </span>
  );
}
