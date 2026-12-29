import type { Face } from "../../lib/botFace";
import { CHOICES, OPTIONS, type Choice } from "../../lib/faceChoices";
import type { Pictured } from "../../state/drawnFace";

/** How the options of a part are laid: how large each is drawn, the place it has, and how many go in a line. */
export type Fit = { size: number; wide: number; high: number; columns: number };
export type Fits = Record<Choice, Fit>;

const LARGE: Fit = { size: 104, wide: 132, high: 132, columns: 3 };

/** One part at a time, in a page of the dialog. */
export const PAGE: Fits = { shape: { size: 64, wide: 84, high: 88, columns: 5 }, color: { size: 40, wide: 60, high: 72, columns: 7 }, look: LARGE, coat: LARGE };

/** What there is to draw for them, on a face. */
const drawnIn = (fits: Fits) => (face: Face): Pictured[] =>
  CHOICES.flatMap(({ id }) => (id === "color" ? [] : OPTIONS[id].map(({ change }) => ({ face: { ...face, ...change }, size: fits[id].size }))));

export const inPage = drawnIn(PAGE);
