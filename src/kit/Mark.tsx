import claude from "../assets/providers/claude.svg";
import codex from "../assets/providers/codex.svg";
import grok from "../assets/providers/grok.svg";
import opencode from "../assets/providers/opencode.svg";
import unknown from "../assets/providers/unknown.svg";

const MARKS: Record<string, string> = { claude, codex, opencode };
/** Drawn in one colour: they take the ink's, so they read in the dark too. */
const INKED: Record<string, string> = { grok };

/** A provider's own mark. In a list it is quiet until its row or tab is the open one (`vivid`). */
export function Mark({ provider, vivid = false }: { provider: string; vivid?: boolean }) {
  const look = `block size-[15px] transition-opacity duration-120 ${vivid ? "" : "opacity-60 grayscale"}`;
  const image = MARKS[provider];
  if (image) return <img src={image} alt="" draggable={false} className={look} />;
  return <i aria-hidden className={`${look} bg-t1`} style={{ mask: `url("${INKED[provider] ?? unknown}") center / contain no-repeat` }} />;
}
