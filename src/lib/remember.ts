import type { AskView } from "./askView";
import { placeSaid } from "./paths";
import type { ApprovalRemember, RememberRule as Rule } from "./protocol";
import { seenInLine } from "./seen";
import { callTitle } from "./steps";

const listed = (words: readonly string[], last: "and" | "or") => (words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} ${last} ${words.at(-1)}`);
const and = (words: readonly string[]) => listed(words, "and");
const or = (words: readonly string[]) => listed(words, "or");
const quoted = (text: string) => `"${seenInLine(text)}"`;

/** What is done to a file or a folder: `edits in /src`. */
const DOES: Record<string, string> = { edit: "edits", multiedit: "edits", write: "edits", notebookedit: "edits", read: "reading", external_directory: "working" };
const RUNS = /^(?:bash|shell)$/;

/** More of one kind than this are told by their number, when the card has them. */
const NAMED_MOST = 2;

function ruleSaid({ tool, covers, value, cwd, rule }: Rule): string {
  const name = tool.toLowerCase();
  if (covers === "all" || value === undefined) {
    if (covers !== "all") return quoted(rule);
    if (name === "network") return "the network";
    if (RUNS.test(name)) return "every command";
    if (DOES[name] === "edits") return "edits";
    return `every use of ${seenInLine(callTitle(tool))}`;
  }
  const where = cwd ? ` in ${seenInLine(cwd)}` : "";
  if (covers === "command") return `the command ${quoted(value)}${where}`;
  if (covers === "prefix") return `commands that start with ${quoted(value)}${where}`;
  if (covers === "domain") return `pages of ${seenInLine(value)}`;
  const does = DOES[name] ?? seenInLine(callTitle(tool));
  if (covers === "folder") return `${does} in ${seenInLine(placeSaid(value))}`;
  if (covers === "file") return `${does} ${does === "edits" ? "to " : ""}${seenInLine(value)}`;
  // Of the provider's own, or one this window does not know.
  return RUNS.test(name) ? `commands like ${quoted(value)}${where}` : quoted(rule);
}

/**
 * What "Always" would allow from now on, as the provider will keep it. What the card shows already is not said twice; anything wider is said whole.
 * Without a rule, as from an older crewd, nobody knows how much it is, and it does not say that it is only this.
 */
export function alwaysText(remember: ApprovalRemember | undefined, { body, facts }: Pick<AskView, "body" | "facts">): string {
  if (!remember?.rules.length) return "Always allow";
  const shown = new Set([...body, ...facts.map(({ value }) => ({ text: value }))].flatMap(({ text }) => [text.trim(), ...text.split("\n")]));
  const isShown = (value: string | undefined) => value !== undefined && (shown.has(value.trim()) || shown.has(placeSaid(value)));
  const does = ({ tool }: Rule) => DOES[tool.toLowerCase()] ?? tool;
  const kinds: Rule[][] = [];
  for (const rule of remember.rules) {
    const alike = kinds.find(([first]) => first!.covers === rule.covers && does(first!) === does(rule));
    if (alike) alike.push(rule);
    else kinds.push([rule]);
  }
  const said = kinds.flatMap((rules) => {
    const first = rules[0]!;
    // The rest is in it.
    const whole = first.covers === "folder" && rules.find(({ value }) => value === "/");
    if (whole) return ruleSaid(whole);
    if (first.covers === "command" && rules.length === 1 && isShown(first.value)) return `this same command${first.cwd ? ` in ${seenInLine(first.cwd)}` : ""}`;
    if (first.covers === "prefix" && rules.length > 1 && rules.every(({ value, cwd }) => value !== undefined && !cwd)) return `commands that start with ${or(rules.map(({ value }) => quoted(value!)))}`;
    const where = first.covers === "folder" ? " in" : first.covers !== "file" ? undefined : does(first) === "edits" ? " to" : "";
    if (where === undefined || rules.length === 1 || rules.some(({ value }) => value === undefined)) return rules.map(ruleSaid);
    if (rules.length > NAMED_MOST && rules.every(({ value }) => isShown(value))) return `${does(first)}${where} these ${rules.length} ${first.covers}s`;
    return `${does(first)}${where} ${and(rules.map(({ value }) => seenInLine(value!)))}`;
  });
  // Kept after this chat, and for the others.
  const forGood = remember.until !== "project" ? "" : remember.rules.every(({ covers }) => covers === "all") ? " in this project" : ", saved for this project";
  return `Always allow ${and([...new Set(said)])}${forGood}`;
}
