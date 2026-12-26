import { isWithin } from "./filePlace";
import { straight, unescaped } from "./pictures";

/** A file as someone wrote of it, and the line they meant. */
export type FileRef = { path: string; line?: number; column?: number };

/** `file.ts:12`, `file.ts:12:5`, `file.ts:12-20`, `file.ts#L12`, `file.ts#L12-L20`, `file.ts(12,5)`. */
const LINE = /(?::(\d+)(?::(\d+))?(?:-\d+(?::\d+)?)?|#L(\d+)(?:C(\d+))?(?:-L?\d+(?:C\d+)?)?|\((\d+)(?:,\s*(\d+))?\))$/;
const SCHEME = /^(?:crew:|tel:|[a-z][a-z\d+.-]*:(?!\d))/i;
/** Files that go by a whole name. */
const NAMED = /^(?:Makefile|Dockerfile|Justfile|Procfile|Gemfile|Rakefile|LICEN[CS]E|CHANGELOG|README|CODEOWNERS)$/;
const MOST = 1000;
const MOST_SPOTS = 8;

function parted(words: string): FileRef {
  const at = LINE.exec(words);
  if (!at) return { path: words };
  const [line, column] = [at[1] ?? at[3] ?? at[5], at[2] ?? at[4] ?? at[6]];
  return { path: words.slice(0, at.index), line: Number(line), ...(column && { column: Number(column) }) };
}

/** Where a link goes, when that may be a file: anything that is not an address nor a place in the same text. */
export function refOfLink(href: string): FileRef | null {
  const local = href.replace(/^file:\/\/(?:localhost)?(?=\/)/i, "");
  if (!local || local.length > MOST || local.startsWith("#") || SCHEME.test(local) || local.startsWith("//")) return null;
  const { path, ...at } = parted(local);
  return path && !path.endsWith("/") ? { path: unescaped(path.replace(/[?#].*$/, "")), ...at } : null;
}

/** What is said as code, when it reads as the name of a file. Whether it is one, only its machine knows. */
export function refOfCode(words: string): FileRef | null {
  const said = words.trim();
  if (!said || said.length > MOST || /[\n*<>|"`;]/.test(said) || SCHEME.test(said) || said.startsWith("-") || said.startsWith("//")) return null;
  const ref = parted(said);
  const { path } = ref;
  const whole = /^~?\//.test(path);
  if (!path || path.endsWith("/") || (!whole && /\s/.test(path))) return null;
  const name = path.slice(path.lastIndexOf("/") + 1);
  // A slash alone is not enough where any word could have one: "and/or", "application/json" are asked about, and are not there.
  return path.includes("/") || NAMED.test(name) || /^\.?[^.()]+(?:\.[\w-]+)*\.[a-z][\w-]{0,11}$/i.test(name) || /^\.[a-z][\w.-]+$/i.test(name) ? ref : null;
}

/**
 * Where a file that was written of may be, the likeliest first: from the folder the chat works in, then from each repository in it (`repos`, their
 * names), and then among the files the chat already touched, for one that is named by its end.
 */
export function spotsOf(path: string, { cwd, home, repos = [], touched = [] }: { cwd: string | null; home: string | null; repos?: readonly string[]; touched?: Iterable<string> }): string[] {
  if (path.startsWith("/")) return [straight(path)];
  if (path.startsWith("~/")) return home ? [straight(home + path.slice(1))] : [];
  if (!cwd) return [];
  const own = straight(`${cwd}/${path}`);
  const tail = `/${path.replace(/^(?:\.\/)+/, "")}`;
  const near = tail.includes("/../") ? [] : [...touched].map((one) => (one.startsWith("/") ? straight(one) : straight(`${cwd}/${one}`))).filter((one) => one.endsWith(tail) && one !== own);
  near.sort((a, b) => Number(isWithin(cwd, b)) - Number(isWithin(cwd, a)));
  return [...new Set([own, ...repos.map((repo) => straight(`${cwd}/${repo}/${path}`)), ...near])].slice(0, MOST_SPOTS);
}
