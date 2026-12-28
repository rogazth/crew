import type { Face, Hex } from "./botFace";

/**
 * The faces a bot may have while nobody made it one. Each pair of colour and coat was chosen for its shape, seen at
 * 22 px and large, on light and on dark: a seed picks one of them and never mixes its own. Adding, moving or taking one
 * away changes the face of bots there are.
 */
type Coat = "flat" | "plush" | "sticker";

/** How it looks at rest. What says something of how it goes (worry, sleep) is kept for when it does. */
const LOOKS = ["smile", "natural", "curious", "surprise"] as const;

const WHITE = "#ffffff";
const BLACK = "#000000";
/** A body and its eyes: white on what is deep, black on what is pale. */
const HUES = {
  coral: ["#ff6a5b", WHITE],
  tomato: ["#ef3e2a", WHITE],
  tangerine: ["#ff8417", WHITE],
  honey: ["#f5b01c", BLACK],
  lemon: ["#ffd84a", BLACK],
  lime: ["#a3d236", BLACK],
  leaf: ["#2aa952", WHITE],
  mint: ["#5fdcae", BLACK],
  teal: ["#12a594", WHITE],
  sky: ["#4cc3ff", BLACK],
  blue: ["#2f7bff", WHITE],
  navy: ["#3f4fd6", WHITE],
  lilac: ["#b69cff", BLACK],
  violet: ["#8250f5", WHITE],
  orchid: ["#cf5bee", WHITE],
  pink: ["#fb4f9c", WHITE],
  rose: ["#ffa3c0", BLACK],
  berry: ["#c92a6b", WHITE],
  cocoa: ["#97643c", WHITE],
  sand: ["#e6c49a", BLACK],
} as const satisfies Record<string, readonly [Hex, Hex]>;

type Hue = keyof typeof HUES;

const SET: readonly (readonly [Face["shape"], readonly `${Hue} ${Coat}`[]])[] = [
  ["circle", ["coral plush", "sky flat", "lilac plush", "lime sticker", "cocoa plush", "teal flat"]],
  ["triangle", ["tangerine plush", "mint flat", "violet plush", "rose sticker", "leaf plush", "berry flat"]],
  ["diamond", ["teal plush", "tomato flat", "lemon plush", "sky sticker", "orchid plush", "navy flat"]],
  ["squircle", ["blue plush", "honey flat", "rose plush", "mint sticker", "tomato plush", "violet flat"]],
  ["capsule", ["pink plush", "lime flat", "cocoa plush", "tangerine sticker", "sky plush", "navy flat"]],
  ["hexagon", ["honey plush", "violet flat", "mint plush", "coral sticker", "berry plush", "blue flat"]],
  ["pebble", ["sand plush", "leaf flat", "orchid plush", "honey sticker", "teal plush", "coral flat"]],
  ["cloud", ["sky plush", "rose flat", "mint plush", "lilac sticker", "blue plush", "tangerine flat"]],
  ["droplet", ["navy plush", "pink flat", "teal plush", "lemon sticker", "coral plush", "sky flat"]],
  ["ghost", ["lilac plush", "coral flat", "sky plush", "mint sticker", "pink plush", "teal flat"]],
  ["spark", ["lemon plush", "pink flat", "blue plush", "orchid sticker", "tomato plush", "leaf flat"]],
  ["pentagon", ["leaf plush", "tangerine flat", "navy plush", "rose sticker", "sand plush", "orchid flat"]],
  ["octopus", ["tomato plush", "lilac flat", "violet plush", "pink sticker", "honey plush", "mint flat"]],
  ["flower", ["pink plush", "lemon flat", "violet plush", "coral sticker", "tangerine plush", "blue flat"]],
];

/** Every one there is, a shape after another. */
export const BLOUB_SET: readonly Face[] = SET.flatMap(([shape, pairs]) =>
  pairs.flatMap((pair) => {
    const [hue, coat] = pair.split(" ") as [Hue, Coat];
    const [body, eyes] = HUES[hue];
    return LOOKS.map((look) => ({ shape, body, eyes, coat, look, view: "auto" }) as const);
  }),
);

/** The same seed is the same face, on every machine and after every update. */
export const bloubOf = (seed: string): Face => BLOUB_SET[hashOf(seed) % BLOUB_SET.length]!;

/** Whether two are told apart at a glance: neither the same shape nor the same colour. */
export const areApart = (one: Face, other: Face): boolean => one.shape !== other.shape && one.body !== other.body;

/** Whether two would be taken for one another. */
export const areAlike = (one: Face, other: Face): boolean => one.shape === other.shape && one.body === other.body;

/** FNV-1a, stirred at the end: seeds that differ in a letter land far apart. */
function hashOf(text: string): number {
  let hash = 0x811c9dc5;
  for (let at = 0; at < text.length; at += 1) hash = Math.imul(hash ^ text.charCodeAt(at), 0x01000193);
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
}
