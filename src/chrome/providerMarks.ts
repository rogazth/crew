import claude from "../assets/providers/claude.svg";
import codex from "../assets/providers/codex.svg";
import grok from "../assets/providers/grok.svg";
import opencode from "../assets/providers/opencode.svg";
import unknown from "../assets/providers/unknown.svg";
import type { ProviderId } from "../lib/providers";

const MARKS: Record<ProviderId, string> = { claude, codex, opencode, grok };

/**
 * A provider's logo, and whether it is drawn as a mask: a single-colour glyph
 * (grok) would pin to black as an image, as a mask it follows the theme's icon
 * colour. A provider Crew no longer has (an old session's) gets a plain
 * terminal glyph; no provider at all gets nothing.
 */
export function providerMark(provider: string): { src: string; mask: boolean } | null {
  if (!provider) return null;
  const src = MARKS[provider as ProviderId];
  if (!src) return { src: unknown, mask: true };
  return { src, mask: provider === "grok" };
}
