import { LanguageSupport, StreamLanguage, type StreamParser } from "@codemirror/language";

type Load = () => Promise<LanguageSupport>;

const old = async (mode: Promise<StreamParser<unknown>>) => new LanguageSupport(StreamLanguage.define(await mode));
const script = (options: { jsx?: boolean; typescript?: boolean }): Load => () => import("@codemirror/lang-javascript").then(({ javascript }) => javascript(options));

/** Each comes in a piece of its own, the first time something is written in it. */
const LOADS = {
  c: () => import("@codemirror/lang-cpp").then(({ cpp }) => cpp()),
  css: () => import("@codemirror/lang-css").then(({ css }) => css()),
  csharp: () => old(import("@codemirror/legacy-modes/mode/clike").then(({ csharp }) => csharp)),
  dart: () => old(import("@codemirror/legacy-modes/mode/clike").then(({ dart }) => dart)),
  diff: () => old(import("@codemirror/legacy-modes/mode/diff").then(({ diff }) => diff)),
  dockerfile: () => old(import("@codemirror/legacy-modes/mode/dockerfile").then(({ dockerFile }) => dockerFile)),
  go: () => import("@codemirror/lang-go").then(({ go }) => go()),
  html: () => import("@codemirror/lang-html").then(({ html }) => html()),
  ini: () => old(import("@codemirror/legacy-modes/mode/properties").then(({ properties }) => properties)),
  java: () => import("@codemirror/lang-java").then(({ java }) => java()),
  javascript: script({ jsx: true }),
  json: () => import("@codemirror/lang-json").then(({ json }) => json()),
  kotlin: () => old(import("@codemirror/legacy-modes/mode/clike").then(({ kotlin }) => kotlin)),
  lua: () => old(import("@codemirror/legacy-modes/mode/lua").then(({ lua }) => lua)),
  markdown: () => import("@codemirror/lang-markdown").then(({ markdown, markdownLanguage }) => markdown({ base: markdownLanguage })),
  perl: () => old(import("@codemirror/legacy-modes/mode/perl").then(({ perl }) => perl)),
  php: () => import("@codemirror/lang-php").then(({ php }) => php()),
  powershell: () => old(import("@codemirror/legacy-modes/mode/powershell").then(({ powerShell }) => powerShell)),
  python: () => import("@codemirror/lang-python").then(({ python }) => python()),
  ruby: () => old(import("@codemirror/legacy-modes/mode/ruby").then(({ ruby }) => ruby)),
  rust: () => import("@codemirror/lang-rust").then(({ rust }) => rust()),
  shell: () => old(import("@codemirror/legacy-modes/mode/shell").then(({ shell }) => shell)),
  sql: () => import("@codemirror/lang-sql").then(({ sql }) => sql()),
  swift: () => old(import("@codemirror/legacy-modes/mode/swift").then(({ swift }) => swift)),
  toml: () => old(import("@codemirror/legacy-modes/mode/toml").then(({ toml }) => toml)),
  tsx: script({ jsx: true, typescript: true }),
  typescript: script({ typescript: true }),
  xml: () => import("@codemirror/lang-xml").then(({ xml }) => xml()),
  yaml: () => import("@codemirror/lang-yaml").then(({ yaml }) => yaml()),
} satisfies Record<string, Load>;

export type LanguageName = keyof typeof LOADS;

/** What people and files call each one, but for its own name. */
const CALLED: Partial<Record<LanguageName, string>> = {
  c: "h cc cpp cxx hh hpp hxx c++ ino m mm",
  css: "scss less pcss",
  csharp: "cs c#",
  diff: "patch",
  dockerfile: "containerfile",
  go: "golang",
  html: "htm vue svelte astro",
  ini: "cfg conf properties env editorconfig npmrc gitconfig",
  javascript: "js mjs cjs jsx",
  json: "json5 jsonc jsonl webmanifest",
  kotlin: "kt kts",
  markdown: "md mdx",
  perl: "pl pm",
  php: "phtml",
  powershell: "ps1 psm1",
  python: "py pyi pyw",
  ruby: "rb gemspec rakefile gemfile",
  rust: "rs",
  shell: "sh bash zsh fish ksh shellscript console bashrc zshrc profile",
  sql: "mysql pgsql postgres sqlite",
  toml: "lock",
  typescript: "ts mts cts",
  xml: "svg plist xsl xsd rss",
  yaml: "yml",
};

const NAMES = new Map<string, LanguageName>(
  (Object.keys(LOADS) as LanguageName[]).flatMap((name) => [name, ...(CALLED[name]?.split(" ") ?? [])].map((called): [string, LanguageName] => [called, name])),
);

/** By what a fence of Markdown says it is. */
export const languageCalled = (said: string): LanguageName | null => NAMES.get(said.trim().toLowerCase()) ?? null;

/** By a file's name. */
export function languageOf(path: string): LanguageName | null {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  if (/^(?:docker|container)file\b/.test(name)) return "dockerfile";
  if (/^\.env\b/.test(name)) return "ini";
  if (/^(?:package-lock|composer)\.lock$/.test(name)) return "json";
  return languageCalled(name.slice(name.lastIndexOf(".") + 1));
}

const loaded = new Map<LanguageName, Promise<LanguageSupport>>();
export function loadLanguage(name: LanguageName): Promise<LanguageSupport> {
  const going = loaded.get(name) ?? LOADS[name]();
  loaded.set(name, going);
  // Away from what serves it, it is asked for again the next time.
  going.catch(() => loaded.delete(name));
  return going;
}
