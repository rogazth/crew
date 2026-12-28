import type { Face } from "../../lib/botFace";
import { CHOICES, OPTIONS, type Choice } from "../../lib/faceChoices";
import type { Pictured } from "../../state/drawnFace";

/** How the options of a part are laid: how large each is drawn, the place it has, and how many go in a line. */
export type Fit = { size: number; wide: number; high: number; columns: number };
export type Fits = Record<Choice, Fit>;

const SMALL: Fit = { size: 28, wide: 40, high: 40, columns: 7 };
const THUMB: Fit = { size: 32, wide: 44, high: 44, columns: 7 };
const LARGE: Fit = { size: 104, wide: 132, high: 132, columns: 3 };

/** All at once, in a card. */
export const CARD: Fits = { shape: SMALL, color: { size: 20, wide: 40, high: 32, columns: 7 }, look: SMALL, coat: SMALL };
/** The same in a drawer, with a thumb's room for each. */
export const DRAWER: Fits = { shape: THUMB, color: { ...THUMB, size: 28 }, look: THUMB, coat: THUMB };
/** One part at a time, in a page of the dialog. */
export const PAGE: Fits = { shape: { size: 64, wide: 84, high: 88, columns: 5 }, color: { size: 40, wide: 60, high: 72, columns: 7 }, look: LARGE, coat: LARGE };

/** What there is to draw for them, on a face. */
const drawnIn = (fits: Fits) => (face: Face): Pictured[] =>
  CHOICES.flatMap(({ id }) => (id === "color" ? [] : OPTIONS[id].map(({ change }) => ({ face: { ...face, ...change }, size: fits[id].size }))));

export const inCard = drawnIn(CARD);
export const inDrawer = drawnIn(DRAWER);
export const inPage = drawnIn(PAGE);
