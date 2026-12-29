import { mountAvatar, type MountedAvatar, type RenderStatus } from "@meowsora/bloub-core/player";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Face } from "../lib/botFace";
import { isCalm, isDark, onLook } from "../lib/windowLook";
import { isMoving, onMoving } from "../lib/windowMoves";
import { showFilm } from "./bloubFilms";
import { noLive, useLive } from "./bloubLive";
import { actionOf, playOf } from "./bloubPlay";
import { GESTURE_LENGTH, isFresh, type Gesture, type Gesturing } from "./botGestures";
import type { BotMood } from "./botMood";

export type BloubProps = {
  face: Face;
  mood: BotMood;
  /** What just happened to its bot, which it shows once. */
  gesturing: Gesturing | undefined;
  /** It moves. Otherwise it is a picture of what its bot is on. */
  awake: boolean;
  /** Large, to be looked at: it follows the pointer. */
  big: boolean;
  size: number;
};

/** A bot's face that shows what the bot is on. */
export default function Bloub({ face, mood, gesturing, awake, big, size }: BloubProps) {
  const dark = useSyncExternalStore(onLook, isDark);
  const calm = useSyncExternalStore(onLook, isCalm);
  // One that began before this face was here is not repeated for it.
  const [over, setOver] = useState(() => (gesturing && !isFresh(gesturing) ? gesturing.id : -1));
  const once = gesturing && gesturing.id > over && !calm ? gesturing : undefined;
  const live = useLive(!calm && (awake || once !== undefined), big);
  const [shown, setShown] = useState(false);
  if (shown && !live) setShown(false);
  const end = () => once && setOver(once.id);
  return (
    <>
      <Filmed face={face} mood={mood} once={live ? undefined : once} moves={awake && !calm && !live} dark={dark} size={size} hidden={shown} onEnd={end} />
      {live && <Live face={face} mood={mood} once={once} moves={awake} follows={big} dark={dark} size={size} onReady={() => setShown(true)} onEnd={end} />}
    </>
  );
}

type FaceProps = { face: Face; mood: BotMood; once: Gesturing | undefined; moves: boolean; dark: boolean; size: number; /** What it does once is over. */ onEnd: () => void };

/** It shows what was drawn before. */
function Filmed({ face, mood, once, moves, dark, size, hidden, onEnd }: FaceProps & { hidden: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const ended = useEffectEvent(onEnd);
  const act = once?.gesture ?? mood;
  const turn = once?.id;
  useLayoutEffect(
    () => showFilm(canvas.current!, { face, act, size, dark }, moves || turn !== undefined, turn === undefined ? undefined : () => ended()),
    [face, act, turn, size, dark, moves],
  );
  return <canvas ref={canvas} aria-hidden className="pointer-events-none block size-full" style={{ visibility: hidden ? "hidden" : undefined }} />;
}

/** It is drawn as it moves, over the picture that is there until it is. */
function Live({ face, mood, once, moves, follows, dark, size, onReady, onEnd }: FaceProps & { follows: boolean; onReady: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = useRef<MountedAvatar | null>(null);
  const [ready, setReady] = useState(false);
  const told = useEffectEvent(() => {
    setReady(true);
    onReady();
  });
  const ended = useEffectEvent(onEnd);
  const held = useSyncExternalStore(onMoving, isMoving);
  const gesture: Gesture | null = once?.gesture ?? null;

  useLayoutEffect(() => {
    const onRenderStatus = (status: RenderStatus) => {
      if (status === "ready") told();
      else if (status === "unavailable") noLive();
    };
    const options = { ...playOf(face, mood, gesture), size, theme: dark ? "dark" : "light", paused: held || !(moves || gesture), follow: follows, onRenderStatus } as const;
    if (player.current) player.current.update(options);
    else player.current = mountAvatar(canvas.current!, options);
  }, [face, mood, gesture, size, dark, moves, held, follows]);
  useLayoutEffect(
    () => () => {
      player.current?.destroy();
      player.current = null;
    },
    [],
  );

  // It is asked for once the window is still: a player that is held does not hear it. And it ends after it was all seen.
  const turn = once?.id;
  const asked = useRef<number>(undefined);
  useEffect(() => {
    if (turn === undefined || !gesture || !ready || held) return;
    if (asked.current !== turn) player.current?.play(actionOf(gesture));
    asked.current = turn;
    const timer = setTimeout(() => ended(), GESTURE_LENGTH[gesture] * 1000);
    return () => clearTimeout(timer);
  }, [turn, gesture, ready, held]);

  // Pointer events only on the big face so the library's idle state hears the pointer.
  return <canvas ref={canvas} aria-hidden data-shows={ready ? (gesture ?? mood) : undefined} className={`${follows ? "" : "pointer-events-none "}absolute inset-0 block`} />;
}
