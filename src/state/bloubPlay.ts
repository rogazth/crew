import { createEngine, defineColor, defineState, EXPRESSIONS, expressionAt, SHAPES, type CustomState, type StateOptions } from "@meowsora/bloub-core";
import type { AvatarOptions, MountedAvatar } from "@meowsora/bloub-core/player";
import type { Face } from "../lib/botFace";
import { GESTURE_LENGTH, type Gesture } from "./botGestures";
import type { BotMood } from "./botMood";

/** What a face does: what its bot is on, or what just happened to it. */
export type BloubAct = BotMood | Gesture;

type ActionName = Parameters<MountedAvatar["play"]>[0];

type Play = {
  /** Its look meanwhile. Without one, its own. */
  expression?: NonNullable<AvatarOptions["expression"]>;
  /** What the player does by itself. Without one, what is drawn here. */
  live?: NonNullable<AvatarOptions["state"]>;
  /** What the player calls it, of what is done once. */
  once?: ActionName;
  motion: Omit<StateOptions, "posterAt" | "name">;
};

const PLAYS: Record<BloubAct, Play> = {
  /** It breathes, and looks a little to one side and the other. */
  rests: {
    live: "idle",
    motion: {
      duration: 4.8,
      pose(_at, p) {
        const drift = p.bump(0.12, 0.2, 0.36, 0.46) - p.bump(0.6, 0.67, 0.82, 0.93);
        p.move({ x: 0.012 * drift, turn: drift, squash: -0.019 * p.wave(0, 2), ground: 1 });
        p.aim({ yaw: p.gaze.yaw + 4.5 * drift, pitch: p.gaze.pitch + 1.7 * p.wave(0, 2) });
        p.blink({ at: 2.45, duration: 0.2 });
      },
    },
  },
  /** It leans in to whoever writes to it, eyes wide. */
  listens: {
    live: "listen",
    expression: "natural",
    motion: {
      duration: 4.8,
      pose(_at, p) {
        const nearer = p.wave(0, 1);
        p.aim({ yaw: -4.5 - 3.5 * nearer, pitch: 1, roll: 1.5 }, 0.96);
        lift(p, 0.42 + 0.31 * nearer);
        p.move({ x: -0.043 - 0.037 * nearer, y: 0.009 * nearer, turn: -5.1 - 3.6 * nearer, scale: 1.054 + 0.032 * nearer, ground: 1 });
        p.blink({ at: 1.9, duration: 0.18 });
      },
    },
  },
  /** It looks up, to one side and then the other, and its head follows. */
  thinks: {
    live: "think",
    expression: "curious",
    motion: {
      duration: 4.8,
      pose(_at, p) {
        const gaze = p.bump(0.31, 0.4, 0.675, 0.8);
        const head = p.bump(0.325, 0.46, 0.69, 0.87);
        const breath = p.wave(0.05, 2);
        p.aim({ yaw: -21 + 40 * gaze, pitch: 24 + 3 * breath, roll: -3 + 6 * gaze }, 0.94);
        p.move({ x: -0.05 + 0.094 * head, y: -0.036 * breath, turn: -6.2 + 13.4 * head, squash: -0.012 * breath });
        p.blink({ at: 1.45, duration: 0.2 });
        p.blink({ at: 3.75, duration: 0.2 });
      },
    },
  },
  /** It reads two lines, leaning with each. */
  works: {
    live: "work",
    expression: "focus",
    motion: {
      duration: 3.2,
      pose(_at, p) {
        const line = 0.54 * p.bump(0.085, 0.165, 0.376, 0.444) + 0.46 * p.bump(0.241, 0.321, 0.376, 0.444) + 0.63 * p.bump(0.524, 0.594, 0.809, 0.886) + 0.29 * p.bump(0.684, 0.747, 0.809, 0.886);
        const drop = p.bump(0.38, 0.457, 0.783, 0.864);
        const scan = p.bump(0.109, 0.35, 0.36, 0.526) + p.bump(0.53, 0.756, 0.8, 0.967);
        p.aim({ yaw: -18 + 36 * line, pitch: -13 - 8 * drop, roll: 0 }, 0.96);
        p.move({ x: -0.032 + 0.075 * scan, y: 0.011 * drop, turn: -1.8 + 3.9 * scan, squash: 0.047 + 0.022 * drop, ground: 1 });
        p.blink({ at: 2.93, duration: 0.2 });
      },
    },
  },
  /** It nods along two phrases, with open eyes: any look would be taken for what it says. */
  writes: {
    live: "speak",
    expression: "natural",
    motion: {
      duration: 3.6,
      pose(_at, p) {
        const first = p.bump(0, 0.138, 0.188, 0.417);
        const second = p.bump(0.456, 0.612, 0.708, 0.963);
        p.aim({ yaw: 3 * first - 2 * second, pitch: 2 + 6 * first - 4 * second, roll: 0 }, 0.94);
        p.move({ x: 0.032 * first + 0.012 * second, y: -0.03 * first - 0.02 * second, turn: 2.4 * first + 0.8 * second, squash: -0.012 * first, scale: 1 + 0.024 * first + 0.018 * second, ground: 1 });
        p.blink({ at: 1.6, duration: 0.2 });
      },
    },
  },
  /** It looks up at whoever has to answer, head tilted, and bobs now and then in case it was not seen. */
  asks: {
    expression: "surprise",
    motion: {
      duration: 5,
      enter: 0.35,
      pose(_at, p) {
        const bob = p.bump(0.5, 0.55, 0.57, 0.63) + 0.6 * p.bump(0.64, 0.68, 0.7, 0.76);
        p.aim({ yaw: 9 + 2 * p.wave(), pitch: 17, roll: 4 });
        p.move({ x: 0.02, y: -0.05 * bob, turn: 7, squash: -0.02 * p.wave(0, 2), ground: 1 });
        p.blink({ at: 1.7, duration: 0.16 });
        p.blink({ at: 4.2, duration: 0.18 });
      },
    },
  },
  /** It sank, and looks down. It breathes, and nothing else. */
  stopped: {
    expression: "concern",
    motion: {
      duration: 4.8,
      enter: 0.5,
      pose(_at, p) {
        p.aim({ yaw: -7, pitch: -15 + p.wave(0, 2), roll: -2 });
        p.move({ x: -0.02, turn: -6, squash: 0.11 - 0.015 * p.wave(0, 2), ground: 1 });
        p.blink({ at: 2.9, duration: 0.3 });
      },
    },
  },
  /** It is content, and breathes. */
  pleased: {
    live: "idle",
    expression: "smile",
    motion: {
      duration: 4.8,
      pose(_at, p) {
        p.move({ turn: 1.5 * p.wave(), squash: -0.019 * p.wave(0, 2), ground: 1 });
      },
    },
  },
  /** It breathes with its eyes closed, leaning. */
  sleeps: {
    live: "sleep",
    expression: "drowsy",
    motion: {
      duration: 4.4,
      allowActions: false,
      pose(_at, p) {
        const breath = p.bump(0, 0.415, 0.415, 1);
        p.aim({ yaw: -4, pitch: -13 + 1.5 * breath, roll: 1 });
        p.close("both", 1);
        p.move({ x: -0.044, turn: -9.5 + 1.4 * p.wave(), squash: 0.142 - 0.059 * breath, ground: 1 });
      },
    },
  },
  /** It gathers itself, jumps once and lands with a small bounce. */
  hops: {
    once: "hop",
    expression: "smile",
    motion: {
      duration: GESTURE_LENGTH.hops,
      pose(at, p) {
        const air = Math.min(1, Math.max(0, (at - 0.232) / 0.468));
        const height = 4 * air * (1 - air);
        const land = p.bump(0.626, 0.769, 0.769, 0.903);
        p.aim({ yaw: p.gaze.yaw, pitch: p.gaze.pitch + 9 * p.bump(0.05, 0.25, 0.355, 0.716) - 3.5 * land });
        p.move({
          x: 0.041 * height,
          y: -0.218 * height,
          turn: 4.8 * height - 1.9 * land,
          squash: 0.119 * p.bump(0, 0.141, 0.146, 0.305) - 0.039 * p.bump(0.158, 0.322, 0.322, 0.452) + 0.101 * land,
          ground: 1 - height,
        });
      },
    },
  },
  /** Once, deep. */
  nods: {
    once: "nod",
    motion: {
      duration: GESTURE_LENGTH.nods,
      pose(_at, p) {
        const ready = p.bump(0, 0.105, 0.105, 0.21);
        const back = p.bump(0.611, 0.786, 0.786, 1);
        p.aim({ yaw: p.gaze.yaw, pitch: p.gaze.pitch + 4 * ready - 22 * p.bump(0.016, 0.32, 0.37, 0.74) + 3 * back });
        p.move({ squash: 0.114 * p.bump(0.083, 0.351, 0.412, 0.79) - 0.013 * ready - 0.019 * back, ground: 1 });
      },
    },
  },
  /** To one side and the other, each less than the one before. */
  shakes: {
    once: "shake",
    expression: "concern",
    motion: {
      duration: GESTURE_LENGTH.shakes,
      pose(_at, p) {
        const swing = p.bump(0, 0.154, 0.154, 0.3) - 0.87 * p.bump(0.195, 0.37, 0.37, 0.508) + 0.51 * p.bump(0.366, 0.553, 0.553, 0.715) - 0.26 * p.bump(0.563, 0.748, 0.748, 0.95);
        const hold = p.bump(0, 0.14, 0.77, 1);
        p.aim({ yaw: p.gaze.yaw * (1 - 0.72 * hold) + 19 * swing, pitch: p.gaze.pitch - 9 * hold });
        p.move({ x: 0.082 * swing, turn: 5.25 * swing, squash: 0.024 * hold, ground: 1 });
      },
    },
  },
  /** It starts back, eyes wide. */
  startles: {
    once: "startle",
    expression: "surprise",
    motion: {
      duration: GESTURE_LENGTH.startles,
      pose(_at, p) {
        const charge = p.bump(0, 0.077, 0.077, 0.163);
        const recoil = p.bump(0.048, 0.232, 0.406, 0.877);
        const alert = p.bump(0.012, 0.158, 0.507, 0.961);
        const settle = p.bump(0.64, 0.81, 0.81, 1);
        p.aim({ yaw: 8, pitch: 6, roll: 1 }, 0.63 * alert);
        lift(p, alert);
        p.move({
          x: -0.148 * recoil + 0.015 * settle,
          y: -0.153 * recoil + 0.014 * charge + 0.027 * settle,
          turn: -7.8 * recoil + 1.1 * settle,
          squash: 0.02 * charge - 0.049 * recoil + 0.024 * settle,
          scale: 1 - 0.077 * recoil,
          ground: 0,
        });
      },
    },
  },
  /** Twice, eyes shut. */
  laughs: {
    once: "laugh",
    expression: "smile",
    motion: {
      duration: GESTURE_LENGTH.laughs,
      pose(_at, p) {
        const grin = p.bump(0, 0.169, 0.636, 0.991);
        const first = p.bump(0.054, 0.222, 0.236, 0.379);
        const second = 0.67 * p.bump(0.339, 0.501, 0.523, 0.713);
        const beat = first + second;
        p.close("both", 0.92 * grin);
        p.aim({ yaw: 0, pitch: 9 + 5 * beat, roll: 0 }, grin);
        p.move({ turn: -3.8 * first + 3 * second, squash: 0.075 * beat - 0.032 * grin, ground: 1 });
      },
    },
  },
  /** It looks aside, to whom it gave something to do, and back. */
  glances: {
    once: "glance",
    expression: "curious",
    motion: {
      duration: GESTURE_LENGTH.glances,
      pose(_at, p) {
        const turn = p.bump(0.1, 0.318, 0.523, 0.963) - 0.073 * p.bump(0.75, 0.889, 0.889, 1);
        p.aim({ yaw: 29, pitch: p.gaze.pitch * 0.53 + 6, roll: 2 }, p.bump(0, 0.271, 0.498, 0.868));
        p.move({ x: 0.069 * turn, y: -0.017 * turn, turn: 3.5 * turn, squash: -0.015 * turn, ground: 1 });
      },
    },
  },
  /** It draws up as far as it goes, bends, and lets go. */
  stretches: {
    once: "stretch",
    expression: "drowsy",
    motion: {
      duration: GESTURE_LENGTH.stretches,
      pose(_at, p) {
        const coil = p.bump(0, 0.135, 0.135, 0.311);
        const bend = p.bump(0.307, 0.583, 0.616, 0.88);
        const sigh = p.bump(0.677, 0.814, 0.82, 1);
        const closed = p.bump(0.037, 0.213, 0.627, 0.825);
        p.close("both", closed);
        p.aim({ yaw: 0, pitch: 11, roll: 0 }, closed);
        p.move({ x: -0.084 * bend, turn: 2.3 * coil - 8.6 * bend + 1.8 * sigh, squash: 0.071 * coil - 0.124 * p.bump(0.148, 0.442, 0.572, 0.827) + 0.043 * sigh, ground: 1 });
      },
    },
  },
  /** With open eyes: one that is a curve already does not show that it shuts. */
  winks: {
    once: "wink",
    expression: "natural",
    motion: {
      duration: GESTURE_LENGTH.winks,
      pose(_at, p) {
        const shut = p.bump(0.063, 0.263, 0.45, 0.76);
        const tip = p.bump(0.008, 0.339, 0.466, 0.973);
        p.close("right", shut);
        p.move({ x: 0.018 * tip, y: -0.017 * tip, turn: 3.6 * tip - 0.52 * p.bump(0.7, 0.837, 0.837, 1), squash: 0.012 * shut, ground: 1 });
      },
    },
  },
  /** It ducks, and comes out to look. */
  peeks: {
    once: "peek",
    motion: {
      duration: GESTURE_LENGTH.peeks,
      pose(_at, p) {
        const hide = p.bump(0, 0.19, 0.25, 0.6);
        const emerge = p.bump(0.235, 0.501, 0.659, 0.98);
        const spin = p.bump(0.303, 0.551, 0.697, 1);
        p.close("right", p.bump(0.044, 0.154, 0.2, 0.297));
        p.close("left", p.bump(0.061, 0.171, 0.34, 0.477));
        p.aim({ yaw: 25, pitch: 16, roll: -3 }, p.bump(0.169, 0.335, 0.692, 0.916));
        p.move({ x: -0.065 * hide + 0.179 * emerge, y: 0.112 * hide - 0.053 * emerge, turn: -3 * hide + 9.4 * spin, squash: 0.102 * hide - 0.019 * emerge, scale: 1 - 0.05 * hide, ground: 0.49 });
      },
    },
  },
};

type Pose = Parameters<StateOptions["pose"]>[1];

/** Its eyes, that much taller. */
function lift(p: Pose, by: number) {
  const [left, right] = p.eyes;
  p.eye("left", { height: left.height * (1 + 0.2 * by), width: left.width * (1 + 0.06 * by) });
  p.eye("right", { height: right.height * (1 + 0.2 * by), width: right.width * (1 + 0.06 * by) });
}

const drawnAs = ({ shape, coat, look, view, body, eyes }: Face, act: BloubAct): AvatarOptions => ({ shape, material: coat, color: defineColor({ body, eyes }), expression: PLAYS[act].expression ?? look, view });

/** How a face that looks like that moves by itself, with the look of what it does once meanwhile. */
export const playOf = (face: Face, mood: BotMood, once: Gesture | null): AvatarOptions => ({ ...drawnAs(face, once && PLAYS[once].expression ? once : mood), state: PLAYS[mood].live ?? stillAt(mood, 0) });

export const actionOf = (gesture: Gesture): ActionName => PLAYS[gesture].once!;

/** The same at one moment of it, still. */
export const momentOf = (face: Face, act: BloubAct, at: number): AvatarOptions => ({ ...drawnAs(face, act), state: stillAt(act, at), paused: true });

export const lengthOf = (act: BloubAct): number => PLAYS[act].motion.duration;

/** The length of a picture's side, by the package: a circle's radius is 1. */
const SIDE = 3.05;

/** Draws one on a plain canvas, where there is no WebGL: its shape, its colours and its look, without the coat. */
export function drawPlain(paper: CanvasRenderingContext2D, { shape, look, view, body, eyes }: Face, act: BloubAct, at: number, size: number) {
  const { width } = paper.canvas;
  const expression = PLAYS[act].expression ?? look;
  const resting = EXPRESSIONS.find(({ id }) => id === expression)!;
  const engine = createEngine({ state: stillAt(act, at), shape: SHAPES.find(({ id }) => id === shape)!, face: expressionAt(resting, view, size) });
  const { transform, body: outline, eyes: drawn } = engine.sample(at);
  const unit = width / SIDE;
  const cos = Math.cos(transform.roll) * unit;
  const sin = Math.sin(transform.roll) * unit;
  paper.save();
  paper.clearRect(0, 0, width, width);
  paper.setTransform(cos * transform.scaleX, sin * transform.scaleX, -sin * transform.scaleY, cos * transform.scaleY, width / 2 + transform.x * unit, width / 2 + transform.y * unit);
  const turn = (2 * Math.PI) / outline.radii.length;
  fill(paper, body, outline.radii.map((radius, at) => ({ x: radius * Math.cos(at * turn), y: radius * Math.sin(at * turn) })));
  for (const { points } of drawn) fill(paper, eyes, points);
  paper.restore();
}

function fill(paper: CanvasRenderingContext2D, color: string, points: readonly { x: number; y: number }[]) {
  paper.beginPath();
  for (const { x, y } of points) paper.lineTo(x, y);
  paper.fillStyle = color;
  paper.fill();
}

const stills = new Map<string, CustomState>();

function stillAt(act: BloubAct, at: number): CustomState {
  const key = `${act} ${at}`;
  let still = stills.get(key);
  if (!still) stills.set(key, (still = defineState({ ...PLAYS[act].motion, name: act, posterAt: at })));
  return still;
}

/** The still of an act at time 0 with the gaze aimed at (yaw, pitch) in degrees. */
export function lookMomentOf(face: Face, act: BloubAct, yaw: number, pitch: number): AvatarOptions {
  return { ...drawnAs(face, act), state: lookStateAt(act, yaw, pitch), paused: true };
}

const lookStates = new Map<string, CustomState>();

function lookStateAt(act: BloubAct, yaw: number, pitch: number): CustomState {
  const key = `${act} ${yaw} ${pitch}`;
  let s = lookStates.get(key);
  if (!s) {
    const motion = PLAYS[act].motion;
    lookStates.set(key, (s = defineState({ ...motion, name: `${act}:look`, posterAt: 0, pose(progress, p) { motion.pose(progress, p); p.aim({ yaw: p.gaze.yaw + yaw, pitch: p.gaze.pitch + pitch }); } })));
  }
  return s;
}
