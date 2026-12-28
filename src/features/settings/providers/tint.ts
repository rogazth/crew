import { inkOf } from "../../../lib/plans";

/** The mark of these has a colour, and a little of it is under it. */
const COLOURED = ["claude", "codex"];

/** What is under a picture. The rest are drawn in ink, on ink’s own. */
export const tintOf = (provider: string) => (COLOURED.includes(provider) ? `color-mix(in srgb, ${inkOf(provider)} 15%, var(--card))` : "color-mix(in srgb, var(--t1) 6%, var(--card))");
