import type { Ink, Span } from "../lib/outputText";

const INKS: Record<Ink, string> = { plain: "", strong: "text-t1", dim: "text-t3", bad: "text-bad", info: "text-info" };

/** How a stretch of an output is drawn; nothing when it is as the rest. */
export const inkOf = ({ ink, bold }: Span): string => `${INKS[ink]}${bold ? " font-medium" : ""}`.trim();
