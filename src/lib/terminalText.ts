import { fileOf } from "./paths";

/** Everything but these a shell would read again, so it travels in quotes. */
const BARE = /^[\w@%+=:,./-]+$/;
const quoted = (path: string): string => (BARE.test(path) ? path : `'${path.replaceAll("'", `'\\''`)}'`);

/** Files, as a line of a shell takes them. The space after lets another follow. */
export const pathsToType = (paths: readonly string[]): string => `${paths.map(quoted).join(" ")} `;

/** Without the characters that act instead of being read: only a line's end and the tab stay. */
export const pasteable = (text: string): string => text.replace(/[^\P{Cc}\t\r\n]/gu, "");

/**
 * Characters that show nothing, or turn the ones around them: what is read is then not what is pasted. Not those a word is written with, as
 * Persian, or an emoji.
 */
const HIDDEN = /[\u00ad\u061c\u115f\u1160\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\u3164\ufeff\ufff9-\ufffb]|(?<!\p{Extended_Pictographic}(?:\ufe0f|\p{Emoji_Modifier})?|(?!\p{ASCII})[\p{L}\p{M}])[\u200c\u200d]/gu;
export const withoutHidden = (text: string): string => text.replace(HIDDEN, "");

/** Whether a program would do something else with a path than read it: a name can hold any character, and an Enter in one runs what follows. */
export const canType = (path: string): boolean => !/\p{Cc}/u.test(path);

/** How many lines a text runs as, in a program that takes each one as it comes. The end of the last one makes no other. */
export const linesIn = (text: string): number => text.replace(/\r?\n$/, "").split(/\r\n|\r|\n/).length;

/** The text of an OSC 52 that writes the clipboard (`Pc;base64`). Null for anything else, one that asks to read it above all. */
export function clipboardWrite(data: string): string | null {
  const at = data.indexOf(";");
  const held = data.slice(at + 1);
  if (at < 0 || held === "" || held === "?") return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(held), (char) => char.charCodeAt(0)));
  } catch {
    return null;
  }
}

/** A character that shows nothing, or turns the ones around it: a tab's name with one would read as another. An emoji's own joiner stays. */
const UNSEEN = /[\p{Cc}\p{Zl}\p{Zp}\u00ad\u061c\u115f\u1160\u200b\u200c\u200e\u200f\u202a-\u202e\u2060-\u206f\u3164\ufeff\ufff9-\ufffb]|(?<!\p{Extended_Pictographic}\ufe0f?)\u200d/gu;
const LONGEST = 80;

/** What a program calls its window, as a tab can say it. */
export function cleanTitle(title: string): string {
  const line = title.replace(UNSEEN, " ").replace(/\s+/g, " ").trim();
  return [...line].length > LONGEST ? `${[...line].slice(0, LONGEST).join("").trimEnd()}…` : line;
}

/** A folder's own name; its home is `~`. */
export function folderName(path: string, home: string | null = null): string {
  const bare = path.replace(/(.)\/+$/, "$1");
  return bare === home || bare === "~" ? "~" : bare === "/" ? "/" : fileOf(bare);
}

/** The folder in what a shell calls its window while it waits: "me@mac: ~/Trips", "~/Trips". Null when it says something else. */
export const pathInTitle = (title: string): string | null => /^(?:[^\s@:]+@[^\s:]+:\s*)?([~/].*)$/.exec(title)?.[1] ?? null;

/** The folder an OSC 7 says the shell is in: a file: address. */
export function folderSaid(data: string): string | null {
  const url = URL.parse(data);
  if (url?.protocol !== "file:") return null;
  try {
    return decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
}

/** Words before a program that only say how to run it. */
const BEFORE = new Set(["sudo", "doas", "env", "exec", "command", "nohup", "time", "nice", "caffeinate", "builtin"]);

/** The program a line of a shell starts, by its name. Null when that can't be told from the line, as when it starts several. */
export function programIn(line: string): string | null {
  if (/[;&|]/.test(line)) return null;
  const words = line.trim().split(/\s+/);
  const word = words.find((one) => !BEFORE.has(one) && !/^\w+=/.test(one) && !one.startsWith("-"));
  const name = word && cleanTitle(fileOf(word));
  return name && /^[\w.+@-]+$/.test(name) ? name : null;
}

/** Whether that line may leave the shell in another folder. */
export const movesFolder = (line: string): boolean => /(?:^|[;&|]\s*)(?:cd|pushd|popd|z|zi|j|\.\.+)(?:\s|$|[;&|])/.test(line.trim());

/** Whether it only ends the shell: the code it ends with then is the last command's, not a failure of its own. */
export const onlyLeaves = (line: string): boolean => /^(?:exit|logout|bye)$/.test(line.trim());
