import type { Light } from "./arrange";

/** What a bot is on, as its face shows it. */
export type BotMood = "rests" | "listens" | "thinks" | "works" | "writes" | "asks" | "pleased" | "stopped" | "sleeps";

/** What of its work it is on. */
export type Doing = "thinks" | "works" | "writes";

/** One that nothing was heard of in this long is asleep. */
const SLEEPS_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

export const isLongQuiet = (at: number | undefined, now: number) => at !== undefined && now - at > SLEEPS_AFTER_MS;

type Known = {
  light: Light | undefined;
  doing: Doing | undefined;
  /** The person is writing to it. */
  told: boolean;
  /** Its machine can't be reached. */
  off: boolean;
  /** When something last happened in it. */
  at: number | undefined;
};

export function moodOf({ light, doing, told, off, at }: Known, now: number): BotMood {
  if (off) return "sleeps";
  if (light === "asks" || light === "stopped") return light;
  if (light === "working") return doing ?? "works";
  if (told) return "listens";
  if (light === "unread") return "pleased";
  return isLongQuiet(at, now) ? "sleeps" : "rests";
}

export const isBusy = (mood: BotMood) => mood === "thinks" || mood === "works" || mood === "writes";
