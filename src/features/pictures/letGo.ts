import type { Point, Size } from "./zoom";

/** For how long what is let go of would go on, in ms. */
const GOES_ON = 180;
/** How much of the window it has to cross. */
const ASIDE = 0.4;
const DOWN = 0.16;
/** Faster than this is thrown, in px a ms. */
const THROWN = 0.4;

export type Drag = {
  /** Which way it started: that is what it is until it ends. */
  way: "aside" | "down";
  /** How far it is from its place. */
  by: Point;
  /** How far it was when the finger took it, still coming in from the last one: 0 for one that was in its place. */
  from: number;
  /** How fast the finger left it, in px a ms. */
  speed: Point;
  stage: Size;
  before: boolean;
  after: boolean;
};

/** What a finger that lets go of a whole picture asks for: the next one, the one before, to close it, or nothing, and it goes back to its place. */
export function letGo({ way, by, from, speed, stage, before, after }: Drag): "next" | "before" | "close" | "back" {
  if (way === "down") return by.y + speed.y * GOES_ON > stage.height * DOWN && by.y > 0 ? "close" : "back";
  // Thrown, it goes to the one on that side however short the way. Of quick ones in a row each goes one further, wherever the last one had got to.
  if (Math.abs(speed.x) > THROWN && speed.x * (by.x - from) > 0) return speed.x < 0 ? (after ? "next" : "back") : before ? "before" : "back";
  const to = by.x + speed.x * GOES_ON;
  // Thrown the other way it only goes back: the one on that side is not what was coming.
  if (to < -stage.width * ASIDE && by.x < 0 && after) return "next";
  if (to > stage.width * ASIDE && by.x > 0 && before) return "before";
  return "back";
}
