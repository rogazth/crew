import { createContext, type ReactNode } from "react";
import type { FileRef } from "../lib/fileRefs";

/** How a file that is written of is drawn: its words, by who knows whose it is and whether it is there. Nobody says it: they are only words. */
export const MarkdownFiles = createContext<((file: FileRef, words: ReactNode) => ReactNode) | null>(null);
