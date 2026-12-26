/** The colour of something by what is left of it, from 0 to 1: the ink it is on while there is enough, then amber, then red. */
export const lowInk = (left: number): string => (left <= 0.1 ? "var(--bad)" : left <= 0.25 ? "var(--warn)" : "currentColor");
