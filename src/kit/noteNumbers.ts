import { createContext } from "react";

/** The number each note of a text goes by, and those that are there to be read. */
export const NoteNumbers = createContext<{ numbers: ReadonlyMap<string, number>; there: ReadonlySet<string> } | null>(null);
