/**
 * Whether the window acts out what crewd cannot do yet, so that a design can be used before its backend is made. Only while it is
 * developed: a release has none of it, and offers only what is real. What is acted out lives in files named `*.pretend.ts`, asked for
 * behind this, and nothing on screen says so.
 */
export const PRETENDS: boolean = import.meta.env.DEV || import.meta.env.VITE_PRETEND === "1";
