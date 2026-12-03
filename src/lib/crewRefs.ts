/**
 * `[@Name](crew:<id>)`: one way to name a bot, a session or a worktree, for the user and the agent alike.
 * It is a markdown link to the id, so an agent that reads the transcript has the id, and the UI draws a chip
 * with the target's current name, so a rename breaks nothing. A worktree's id is its path; one with spaces or
 * brackets goes in angle brackets, `[@main](<crew:/my repo>)`. Anywhere that is not a chat (a notification,
 * a preview, a title, the clipboard) shows `@Name`: `plainMentions`.
 */
export type CrewRef = { name: string; id: string };

export type CrewPiece = { kind: "text"; text: string } | { kind: "ref"; name: string; id: string; raw: string };

// The name takes escaped `\]` and `\\`; the id is a plain run, or anything but `>` inside angle brackets.
const LINK = /\[@((?:\\.|[^\]\\\n])+)\]\((?:<crew:([^>\n]+)>|crew:([^\s()<>]+))\)/g;

const escapeName = (name: string) => name.replace(/[\\[\]]/g, "\\$&");
const unescapeName = (name: string) => name.replace(/\\(.)/g, "$1");

/** The link that names `id` to whoever reads it. */
export function crewLink(name: string, id: string): string {
  const target = /[\s()<>]/.test(id) ? `<crew:${id}>` : `crew:${id}`;
  return `[@${escapeName(name)}](${target})`;
}

/** Text cut into its plain runs and its `[@Name](crew:id)` links, in order. */
export function splitCrewLinks(text: string): CrewPiece[] {
  const pieces: CrewPiece[] = [];
  let last = 0;
  for (const match of text.matchAll(LINK)) {
    const index = match.index ?? 0;
    if (index > last) pieces.push({ kind: "text", text: text.slice(last, index) });
    pieces.push({ kind: "ref", name: unescapeName(match[1]!), id: (match[2] ?? match[3])!, raw: match[0] });
    last = index + match[0].length;
  }
  if (last < text.length) pieces.push({ kind: "text", text: text.slice(last) });
  return pieces;
}

/** The text with each link as the `@Name` it shows. */
export function plainMentions(text: string): string {
  return text.includes("](") ? text.replace(LINK, (_all, name: string) => `@${unescapeName(name)}`) : text;
}

/** The id in a markdown link's target when it is a Crew one (`crew:<id>`), else null. */
export function crewIdOf(url: string | undefined): string | null {
  return url?.startsWith("crew:") && url.length > 5 ? url.slice(5) : null;
}
