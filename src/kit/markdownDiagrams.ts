import { createContext } from "react";

/** Shows a diagram large, by who can: it is given as a picture that stands by itself, and what was pressed. */
export const MarkdownDiagrams = createContext<((picture: Blob, from: HTMLElement) => void) | null>(null);
