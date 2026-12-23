// An MCP server's name as its CLI has it, and as the user knows it.

/** Where a server comes from, when its name says: Claude marks the ones it has from claude.ai, and Crew its own connectors. */
export type ServerOrigin = "claude.ai" | "Crew";

const CLAUDE_AI = /^claude(?:\.ai\s+|_ai_)/;
/** What crewd ends a connector's server name in (`SERVER_SUFFIX`), so it never meets a server of the user's. */
const FROM_CREW = /(?<=.)_crew$/;

export const serverOrigin = (name: string): ServerOrigin | null =>
  CLAUDE_AI.test(name) ? "claude.ai" : FROM_CREW.test(name) ? "Crew" : null;

/** The name without the mark of where it comes from: `claude.ai Figma` is `Figma`, `figma_crew` is `figma`. */
export const bareServerName = (name: string): string => name.replace(CLAUDE_AI, "").replace(FROM_CREW, "");
