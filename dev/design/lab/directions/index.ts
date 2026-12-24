import type { Direction } from "../types";

/* Each folder is one direction. The order here is the order in the lab. */
const found = import.meta.glob<{ default: Direction }>("./*/index.tsx", { eager: true });
const ORDER = ["sala", "imprenta", "vigia", "humo", "trama", "liquido", "esmerilado", "relieve", "instrumento", "objeto", "luz", "papel", "mosaico", "pixel"];
export const DIRECTIONS: Direction[] = Object.values(found)
  .map((m) => m.default)
  .sort((a, b) => (ORDER.indexOf(a.id) + 99 * +(ORDER.indexOf(a.id) < 0)) - (ORDER.indexOf(b.id) + 99 * +(ORDER.indexOf(b.id) < 0)));
export const directionOf = (id: string | undefined) => DIRECTIONS.find((d) => d.id === id);
