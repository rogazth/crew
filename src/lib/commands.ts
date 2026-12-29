import { firstLine } from "./plainText";

/** What a command does, of the few that anyone would call by a name. */
export type Known = "tests" | "install" | "build" | "commit" | "push";

const MANAGER = "(?:npm|pnpm|yarn|bun)";
const KNOWN: [Known, RegExp][] = [
  ["tests", new RegExp(`^(?:${MANAGER} (?:run )?test(?::\\S+)?|vitest|jest|playwright test|cargo test|(?:python3? -m )?pytest|go test)(?= |$)`)],
  ["install", new RegExp(`^(?:${MANAGER} (?:install|i|ci|add)|(?:python3? -m )?pip3? install|uv (?:add|sync)|cargo add|(?:brew|apt|apt-get) install)(?= |$)`)],
  ["build", new RegExp(`^(?:${MANAGER} (?:run )?build(?::\\S+)?|cargo build|vite build|go build)(?= |$)`)],
  ["commit", /^git (?:-C \S+ )?commit(?= |$)/],
  ["push", /^git (?:-C \S+ )?push(?= |$)/],
];

/** What goes before a command and is not it: variables, and what runs another. */
const BEFORE = /^(?:\w+=\S* |(?:sudo|time|npx|bunx|exec) (?:-\S+ )*|(?:pnpm|yarn) (?:exec|dlx) |timeout \S+ )+/;
/** What is written in it is not run: a message, a script. */
const WRITTEN = /<<-?\s*(['"]?)(\w+)\1[\s\S]*?(?:^\s*\2\s*$|$(?![\s\S]))|'[^']*'|"(?:\\.|[^"\\])*"/gm;

/** The commands of a line, one after another. */
const partsOf = (command: string) =>
  command
    .replace(WRITTEN, "_")
    .replace(/\\\n/g, " ")
    .split(/&&|\|\|?|;|\n/)
    .map((part) => part.trim().replace(/\s+/g, " ").replace(BEFORE, ""))
    .filter(Boolean);

/** What a command is known for. In a chain, the one known of it says it for all; two are neither. */
export function knownFor(command: string): Known | null {
  const known = new Set(partsOf(command).flatMap((part) => KNOWN.find(([, looks]) => looks.test(part))?.[0] ?? []));
  return known.size === 1 ? [...known][0]! : null;
}

/** The first line of a command that says something: where it runs goes without saying. */
export const gistOf = (command: string): string => firstLine(command.trim().replace(/^cd (?:"[^"]*"|'[^']*'|[^\s;&|]+)\s*(?:&&|;|\n)\s*(?=\S)/, ""));
