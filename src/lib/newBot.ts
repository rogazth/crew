import { areAlike, BLOUB_SET } from "./bloubSet";
import type { Face } from "./botFace";

const oneOf = <T>(all: readonly T[]): T | undefined => all[Math.floor(Math.random() * all.length)];

/** The face a new bot comes with, which no other has while there is one left. `had`: those of the bots there are. */
export const dealFace = (had: readonly Face[]): Face => oneOf(BLOUB_SET.filter((face) => !had.some((one) => areAlike(face, one)))) ?? oneOf(BLOUB_SET)!;

const plain = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** Whether one of those has the name already: two that differ only in capitals would be taken for the same one. */
export const isTaken = (name: string, names: readonly string[]): boolean => plain(name) !== "" && names.some((other) => plain(other) === plain(name));
