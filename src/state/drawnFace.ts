import { useEffect, useState, useSyncExternalStore } from "react";
import type { Face } from "../lib/botFace";
import { isDark, onLook } from "../lib/windowLook";

/** How much larger than its place a face is drawn: around it there is room for one that jumps or leans, and none of it is cut. */
export const ROOM = 1.4;

/** A face, and how large its picture is. */
export type Pictured = { face: Face; size: number };

type Films = typeof import("./bloubFilms");
let films: Films | null = null;
const load = () => import("./bloubFilms");

/**
 * The last face of which all that is made of it has a picture, or null before there is one: what shows many of them shows them all at once, and has
 * the ones from before until then. They are drawn from the moment it is asked.
 */
export function useDrawnFace(face: Face, madeOf: (face: Face) => Pictured[]): Face | null {
  const dark = useSyncExternalStore(onLook, isDark);
  const [drawn, setDrawn] = useState(() => (films?.areDrawn(scenesOf(madeOf(face), dark)) ? face : null));
  useEffect(() => {
    let leave: (() => void) | undefined;
    let gone = false;
    const done = () => setDrawn(face);
    load().then((read) => {
      films = read;
      if (!gone) leave = read.drawAll(scenesOf(madeOf(face), dark), done);
    }, done);
    return () => {
      gone = true;
      leave?.();
    };
  }, [face, dark, madeOf]);
  return drawn;
}

const scenesOf = (made: Pictured[], dark: boolean) => made.map(({ face, size }) => ({ face, act: "rests" as const, size: size * ROOM, dark }));
