import { createContext, type ReactNode } from "react";

/** A picture as it was written: where it is, and what it shows. */
export type WrittenPicture = { href: string; words: string };

/** How Markdown draws pictures that are files, one or several written together. Nobody says it: they are their words. */
export const MarkdownPictures = createContext<((pictures: WrittenPicture[]) => ReactNode) | null>(null);
