import { defineSetting } from "./settingsEngine/define";
import type { Style, StyleDefinition } from "@dicebear/core";

type Definition = { default: unknown };

/**
 * DiceBear styles a bot's face can come from. All CC0, and every one can
 * move: a working bot's face comes alive. Each definition is its own chunk,
 * loaded on first use.
 */
export const BOT_AVATARS = [
  { id: "gaze", label: "Gaze", load: (): Promise<Definition> => import("@dicebear/styles/gaze.json") },
  { id: "pixelbot", label: "Pixelbot", load: (): Promise<Definition> => import("@dicebear/styles/pixelbot.json") },
  { id: "voxel-bot", label: "Voxel Bot", load: (): Promise<Definition> => import("@dicebear/styles/voxel-bot.json") },
  { id: "moods", label: "Moods", load: (): Promise<Definition> => import("@dicebear/styles/moods.json") },
] as const;

export type BotAvatarId = (typeof BOT_AVATARS)[number]["id"];

export const DEFAULT_BOT_AVATAR: BotAvatarId = "gaze";

export function parseBotAvatar(raw: string | null): BotAvatarId {
  return BOT_AVATARS.some((avatar) => avatar.id === raw)
    ? (raw as BotAvatarId)
    : DEFAULT_BOT_AVATAR;
}

/** A face picked for one bot: a style other than everyone's, a seed other than its id, or both. */
export type BotFace = { style?: BotAvatarId; seed?: string };
export type BotFaces = Record<string, BotFace>;

export function parseFaces(raw: string | null): BotFaces {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, { style?: unknown; seed?: unknown }>;
    const out: BotFaces = {};
    for (const [id, face] of Object.entries(parsed)) {
      const style = BOT_AVATARS.some((avatar) => avatar.id === face?.style) ? (face.style as BotAvatarId) : undefined;
      const seed = typeof face?.seed === "string" && face.seed ? face.seed : undefined;
      if (style || seed) out[id] = { ...(style ? { style } : {}), ...(seed ? { seed } : {}) };
    }
    return out;
  } catch {
    return {};
  }
}

/** Fresh seeds to choose a face from; each shuffle deals a new hand. */
export function dealSeeds(count: number): string[] {
  return Array.from({ length: count }, () => crypto.randomUUID().slice(0, 8));
}

/** What draws a style, loaded with the first one: whoever holds a style has it. */
let dicebear: typeof import("@dicebear/core") | null = null;

const styles = new Map<BotAvatarId, Promise<Style<StyleDefinition>>>();

/** One parsed style per id, shared by every avatar that draws from it. */
export function loadAvatarStyle(id: BotAvatarId): Promise<Style<StyleDefinition>> {
  let style = styles.get(id);
  if (!style) {
    const entry = BOT_AVATARS.find((avatar) => avatar.id === id)!;
    style = Promise.all([import("@dicebear/core"), entry.load()]).then(([core, module]) => {
      dicebear = core;
      return new core.Style(module.default as StyleDefinition);
    });
    // A failed chunk load shouldn't stick; the next render gets to try again.
    style.catch(() => styles.delete(id));
    styles.set(id, style);
  }
  return style;
}

/**
 * How each style sits in the chrome. Faces that are a figure on a square
 * (voxel bots, moods) drop the square and stand on the surface; styles whose
 * square is the face keep it, rounded like every other shape in the app.
 * Styles that leave a margin around the face crop in, as DiceBear's own Close
 * Up preset does, so the face fills the frame at chrome sizes.
 */
type Render = { backgroundColor?: string[]; borderRadius?: number; scale?: number };

const RENDER: Record<BotAvatarId, Render> = {
  gaze: { scale: 1.3 },
  "voxel-bot": { backgroundColor: ["#00000000"], scale: 1.2 },
  moods: { backgroundColor: ["#00000000"], scale: 1.3 },
  pixelbot: { borderRadius: 24, scale: 1.3 },
};

export function avatarRender(id: BotAvatarId): Render {
  return RENDER[id];
}

/** How much larger than its place a face is drawn so that none of it is cut, where one large enough to see it shows. One whose square is the face is all there. */
export const uncut = (id: BotAvatarId): number => (RENDER[id].borderRadius ? 1 : (RENDER[id].scale ?? 1));

const uris = new Map<string, string>();

/**
 * The same seed always draws the same face, so a rendered one is kept. An
 * animated face carries the style's own motion (a glance, a blink, a sway),
 * which holds still for anyone who asked for reduced motion. `whole`: nothing of it is cut (`uncut`).
 */
export function avatarUri(id: BotAvatarId, style: Style<StyleDefinition>, seed: string, animated = false, whole = false): string {
  const key = `${id}\n${seed}\n${animated}\n${whole}`;
  let uri = uris.get(key);
  if (!uri) {
    uri = new dicebear!.Avatar(style, { seed, ...RENDER[id], ...(whole && { scale: (RENDER[id].scale ?? 1) / uncut(id) }), animationVariant: [animated ? "fast" : "none"] }).toDataUri();
    uris.set(key, uri);
  }
  return uri;
}

/** The color each style's face is known by: the body, the glow or the face, not the ground it stands on. */
const KEY_COLOR: Record<BotAvatarId, string> = {
  gaze: "bodyColor",
  pixelbot: "glowColor",
  "voxel-bot": "glowColor",
  moods: "faceColor",
};

const keyColors = new Map<string, string | null>();

/** The face's own color, as `#rrggbb`, for text that names the bot; null when the style resolves none. */
export function avatarColor(id: BotAvatarId, style: Style<StyleDefinition>, seed: string): string | null {
  const key = `${id}\n${seed}`;
  let color = keyColors.get(key);
  if (color === undefined) {
    const options = new dicebear!.Avatar(style, { seed, ...RENDER[id] }).toJSON().options as Record<string, unknown>;
    const picked = options[KEY_COLOR[id]];
    const first = Array.isArray(picked) ? picked[0] : undefined;
    color = typeof first === "string" && /^#[0-9a-f]{6}/i.test(first) ? first.slice(0, 7) : null;
    keyColors.set(key, color);
  }
  return color;
}

/**
 * A bot's color as text on the chat's grey: its hue and some of its chroma, at a
 * lightness that reads (4.5:1) on the bubble in either theme. OKLCH lightness is
 * perceptual, so one value holds for every hue.
 */
export function inkOf(hex: string): string {
  const [, c, h] = oklch(hex);
  const chroma = Math.min(c, 0.15).toFixed(3);
  const hue = h.toFixed(1);
  return `light-dark(oklch(0.43 ${chroma} ${hue}), oklch(0.8 ${Math.min(c, 0.12).toFixed(3)} ${hue}))`;
}

/** `#rrggbb` as OKLCH (Björn Ottosson's matrices). */
export function oklch(hex: string): [number, number, number] {
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255)) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.hypot(A, B);
  const H = ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360;
  return [L, C, H];
}

export const botAvatarSetting = defineSetting<BotAvatarId>({
  key: "bot:avatar",
  scope: "global",
  fallback: DEFAULT_BOT_AVATAR,
  parse: parseBotAvatar,
  format: (value) => value,
});
