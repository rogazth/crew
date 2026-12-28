import { HUES, type Hue } from "./bloubSet";
import { PARTS, type Face } from "./botFace";

/** What is chosen of a face, in the order it is offered. */
export const CHOICES = [
  { id: "shape", label: "Shape" },
  { id: "color", label: "Color" },
  { id: "look", label: "Expression" },
  { id: "coat", label: "Finish" },
] as const;

export type Choice = (typeof CHOICES)[number]["id"];

/** One of a part: what it is called, and what of the face it changes. */
export type Option = { name: string; change: Partial<Face> };

const COLORS: readonly Hue[] = [
  ...(["tomato", "coral", "tangerine", "honey", "lemon", "lime", "leaf"] as const),
  ...(["mint", "teal", "sky", "blue", "navy", "violet", "lilac"] as const),
  ...(["orchid", "pink", "rose", "berry", "cocoa", "sand", "slate"] as const),
];

const named = (name: string) => name[0]!.toUpperCase() + name.slice(1);

/** Worry, focus and sleep are not among the expressions: a bot has them when that is how it goes. */
export const OPTIONS: Record<Choice, readonly Option[]> = {
  shape: PARTS.shape.map((shape) => ({ name: named(shape), change: { shape } })),
  color: COLORS.map((hue) => ({ name: named(hue), change: { body: HUES[hue][0], eyes: HUES[hue][1] } })),
  look: (["natural", "smile", "curious", "surprise", "unsure", "firm"] as const).map((look) => ({ name: named(look), change: { look } })),
  coat: (["flat", "plush", "sticker"] as const).map((coat) => ({ name: named(coat), change: { coat } })),
};

/** Whether a face has it. */
export const has = (face: Face, { change }: Option): boolean => Object.entries(change).every(([part, is]) => face[part as keyof Face] === is);
