/*
 * What the window has before the rest of Crew does. Only while it is developed: a release has none of it, and offers only what is real. It
 * lives in files named `*.pretend.ts`, asked for behind one of these two, and nothing on screen says so. In doubt it is acted out.
 */

/** Pages, menus and ways to look that only change what is seen, tried until they are made for real. The page of the person's phone
 *  (scripts/phone-publish.mjs) has them too, over their real chats: so their files are the ones src/lib/designs.ts names, which make up nothing. */
export const DESIGNS: boolean = import.meta.env.DEV || import.meta.env.VITE_PRETEND === "1" || import.meta.env.VITE_PRETEND === "designs";

/** Data that is made up, and what is answered here in the place of crewd because it cannot do it yet. Never over what is the person's: the phone has none. */
export const PRETENDS: boolean = import.meta.env.DEV || import.meta.env.VITE_PRETEND === "1";
