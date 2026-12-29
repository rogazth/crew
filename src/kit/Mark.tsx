import claude from "../assets/providers/claude.svg";
import codex from "../assets/providers/codex.svg";
import grok from "../assets/providers/grok.svg";
import opencode from "../assets/providers/opencode.svg";
import unknown from "../assets/providers/unknown.svg";

const MARKS: Record<string, string> = { claude, codex, opencode };
/** Drawn in one colour: they take the ink's, so they read in the dark too. */
const INKED: Record<string, string> = { grok };

/** A provider's own mark, in its colours. `ink`: what one with no colours is drawn in, where it goes with something of that colour. */
export function Mark({ provider, size = 15, ink = "var(--t1)" }: { provider: string; size?: number; ink?: string }) {
  const image = MARKS[provider];
  if (image) return <img src={image} alt="" draggable={false} className="block" style={{ width: size, height: size }} />;
  return <i aria-hidden className="block" style={{ width: size, height: size, background: ink, mask: `url("${INKED[provider] ?? unknown}") center / contain no-repeat` }} />;
}
