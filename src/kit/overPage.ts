import { createContext, type ReactNode } from "react";

/** What is over a page and goes up with it, inside what scrolls: on a phone, the way back out of Settings. */
export const OverPage = createContext<ReactNode>(null);
