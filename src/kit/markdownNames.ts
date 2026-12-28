import { createContext, type ReactNode } from "react";

/** How Markdown draws a bot or a session that is named in it, by its id. Nobody says it: they are only words. */
export const MarkdownNames = createContext<((id: string, name: string) => ReactNode) | null>(null);
