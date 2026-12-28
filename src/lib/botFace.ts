import { bloubOf } from "./bloubSet.ts";

export type Hex = `#${string}`;

/**
 * What each part of a face can be: all that the package has by name (`@meowsora/bloub-core`; botFace.test.ts holds them to
 * it). These names are kept in `bot:faces`, so none of them is taken away or changes its meaning.
 */
export const PARTS = {
  shape: ["circle", "triangle", "diamond", "squircle", "capsule", "hexagon", "pebble", "cloud", "droplet", "ghost", "spark", "pentagon", "octopus", "flower"],
  coat: ["flat", "plush", "sticker", "matrix"],
  /** Its expression at rest. What its bot is on may put another over it (state/bloubPlay.ts). */
  look: ["natural", "focus", "curious", "unsure", "smile", "surprise", "concern", "firm", "drowsy"],
  /** Where it looks at rest. By `auto` it is where its expression does. */
  view: ["auto", "center", "up", "side"],
} as const;

/** A bot's face, by its parts. Its two colours are any. */
export type Face = { [Part in keyof typeof PARTS]: (typeof PARTS)[Part][number] } & { body: Hex; eyes: Hex };

const NAMED = Object.keys(PARTS) as (keyof typeof PARTS)[];
const TINTS = ["body", "eyes"] as const;
const MARK = "bloub:";

/**
 * A face as it is kept: in one line, where there was a seed. A window up to 0.13.1 keeps of each bot its style and its seed
 * and nothing else, so what is written there is still whole after one of them gives another bot a face. The same face is
 * the same line.
 */
export const writeFace = (face: Face): string => MARK + [...NAMED, ...TINTS].map((part) => `${part}=${face[part]}`).join(",");

export const isSameFace = (one: Face, other: Face): boolean => writeFace(one) === writeFace(other);

/** A bot's face, by what is kept of it: its parts, a seed from before they were, or nothing, and then it is by its id. A part that can't be read is as by its id too. */
export function readFace(id: string, kept: string | undefined): Face {
  if (!kept?.startsWith(MARK)) return bloubOf(kept ?? id);
  const said = new Map(kept.slice(MARK.length).split(",").map((part) => part.split("=", 2) as [string, string | undefined]));
  const known = NAMED.flatMap((part) => ((PARTS[part] as readonly unknown[]).includes(said.get(part)) ? [[part, said.get(part)]] : []));
  const tints = TINTS.flatMap((part) => (/^#[\da-f]{6}$/i.test(said.get(part) ?? "") ? [[part, said.get(part)!.toLowerCase()]] : []));
  return { ...bloubOf(id), ...(Object.fromEntries([...known, ...tints]) as Partial<Face>) };
}

/** What `bot:faces` has of each bot, for `readFace`. The styles that windows up to 0.13.1 drew them in are no more. */
export function parseFaces(raw: string | null): Record<string, string> {
  return Object.fromEntries(Object.entries(heldIn(raw)).flatMap(([id, face]) => {
    const seed = (face as { seed?: unknown } | null)?.seed;
    return typeof seed === "string" && seed ? [[id, seed]] : [];
  }));
}

/** What is kept, with that bot's face in it. The others stay as they were written, also what this window does not know of them. */
export const withFace = (raw: string | null, id: string, face: Face): string => JSON.stringify({ ...heldIn(raw), [id]: { seed: writeFace(face) } });

function heldIn(raw: string | null): object {
  try {
    const held: unknown = JSON.parse(raw ?? "{}");
    if (held !== null && typeof held === "object" && !Array.isArray(held)) return held;
  } catch {
    // Nobody can read it.
  }
  return {};
}
