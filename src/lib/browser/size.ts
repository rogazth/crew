/** How large a page is held, in its own pixels. */
export type Size = { width: number; height: number };

/** The sizes a page is usually tried at. */
export const PRESETS = [
  { id: "phone", name: "Phone", width: 390, height: 844 },
  { id: "tablet", name: "Tablet", width: 820, height: 1180 },
  { id: "laptop", name: "Laptop", width: 1280, height: 800 },
] as const;
export type PresetId = (typeof PRESETS)[number]["id"];

export function presetSize(id: PresetId): Size {
  const { width, height } = PRESETS.find((preset) => preset.id === id)!;
  return { width, height };
}

/** The one with that very size. */
export const presetOf = ({ width, height }: Size): PresetId | null => PRESETS.find((preset) => preset.width === width && preset.height === height)?.id ?? null;

const LEAST = 200;
const MOST = 4000;
const within = (side: number) => Math.min(MOST, Math.max(LEAST, Math.round(side)));

/** A side as it was typed. What is not a number leaves the one there was. */
export const typedSide = (text: string, was: number): number => (/^\s*\d+\s*$/.test(text) ? within(Number(text)) : was);

/** What a page is dragged by. */
export type Edge = "right" | "bottom" | "corner";

/**
 * The size a page has once that edge went so far, in the window's pixels. The page is in the middle, so it grows on both sides and its right one goes
 * half as far; one drawn at a smaller `scale` grows faster than the pointer goes.
 */
export const draggedTo = ({ width, height }: Size, edge: Edge, by: { x: number; y: number }, scale: number): Size => ({
  width: edge === "bottom" ? width : within(width + (by.x * 2) / scale),
  height: edge === "right" ? height : within(height + by.y / scale),
});
