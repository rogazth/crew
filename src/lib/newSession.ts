import { providerOf, type Choice } from "./models";
import { defineSetting } from "./settingsEngine/define";
import type { Autonomy, Session, Worktree } from "./types";

/** What a session is called until crewd names it by what is said in it. crewd knows an unnamed one by this. */
export const UNNAMED = "New session";

const RESTS = new Set<string>(["starting", "idle", "exited"]);

/** Whether nothing was said in a session, by what its machine lists of it. An older crewd does not list the last message, nor how far an old session got: of its own that is no proof. */
export const saysNothing = ({ kind, status, cursor, lastMessage }: Session): boolean => kind === "terminal" && RESTS.has(status) && !cursor && !lastMessage;

/** Whether a session is as it was made: nothing can have been said in it, whatever its crewd lists. */
export const isUntouched = ({ createdAt, updatedAt }: Session): boolean => createdAt === updatedAt;

/** What was picked to answer: all of a choice but the permissions, which are never carried from one session to the next. */
export type Pick = Omit<Choice, "autonomy">;

export const pickOf = ({ provider, model, effort, serviceTier }: Choice): Pick => ({ provider, model, effort, serviceTier });
export const samePick = (a: Choice, b: Choice): boolean => JSON.stringify(pickOf(a)) === JSON.stringify(pickOf(b));

/** As the window before this one keeps a pick. It also starts new sessions with its `access`; this one does not read it, and leaves it as it was. */
type Kept = Pick & { access: Autonomy };

const text = (value: unknown): string => (typeof value === "string" ? value : "");

function keptIn(value: unknown): Kept | null {
  if (typeof value !== "object" || value === null) return null;
  const { provider, model, effort, serviceTier, access } = value as Record<string, unknown>;
  if (typeof provider !== "string" || !providerOf(provider)) return null;
  return { provider, model: text(model), effort: text(effort), serviceTier: text(serviceTier), access: access === "full" ? "full" : "auto" };
}

function parsed(raw: string | null): unknown {
  try {
    return JSON.parse(raw ?? "null");
  } catch {
    return null;
  }
}

/** The agent a new session starts with while none was picked in one. */
export const preferredAgent = defineSetting<Kept | null>({
  key: "providers:default",
  scope: "global",
  fallback: null,
  parse: (raw) => keptIn(parsed(raw)),
  format: (value) => value && JSON.stringify(value),
});

type Picks = Readonly<Record<string, Kept>>;

/** The last pick of each provider. */
export const lastPicks = defineSetting<Picks>({
  key: "providers:last",
  scope: "global",
  fallback: {},
  parse: (raw) => Object.fromEntries(Object.values(parsed(raw) ?? {}).flatMap((value) => keptIn(value) ?? []).map((kept) => [kept.provider, kept])),
  format: (value) => JSON.stringify(value),
});

/** Which of those was the last one: the window before this one does not say. */
export const lastPicked = defineSetting<string | null>({ key: "providers:last-picked", scope: "global", fallback: null, parse: (raw) => raw, format: (value) => value });

/** The permissions the person wants in every session, once they said. */
export const everyAccess = defineSetting<Autonomy | null>({
  key: "sessions:access",
  scope: "global",
  fallback: null,
  parse: (raw) => (raw?.trim() ? (raw.trim() === "full" ? "full" : "auto") : null),
  format: (value) => value,
});

export const withPick = (picks: Picks, pick: Pick): Picks => ({ ...picks, [pick.provider]: { ...pick, access: picks[pick.provider]?.access ?? "auto" } });

type Known = {
  picks: Picks;
  last: string | null;
  preferred: Kept | null;
  /** The providers a machine has; null while it has not said. */
  installed: readonly string[] | null;
};

/** What a new session starts with on a machine: the last pick, else the preferred agent, and where their provider is not there, one that is. Null when none is. */
export function firstPick({ picks, last, preferred, installed }: Known): Pick | null {
  const plain = (provider: string): Pick => ({ provider, model: providerOf(provider)?.model ?? "", effort: "", serviceTier: "" });
  const wanted = (last !== null && picks[last]) || preferred || plain("claude");
  const provider = !installed || installed.includes(wanted.provider) ? wanted.provider : installed[0];
  if (provider === undefined) return null;
  const { model, effort, serviceTier } = provider === wanted.provider ? wanted : (picks[provider] ?? plain(provider));
  return { provider, model, effort, serviceTier };
}

/** A folder a session can work in besides the workspace's own, by its branch. */
export type Tree = {
  path: string;
  name: string;
  /** The files with changes that nobody committed. */
  dirty: number;
  /** A tool keeps it from being removed. */
  locked: boolean;
};

export const folderName = (path: string): string => path.split("/").filter(Boolean).at(-1) ?? path;

/** The worktrees in what git lists of a folder. Null when it is no repository: then it lists that folder alone, on no branch. */
export function treesIn(listed: readonly Worktree[]): Tree[] | null {
  if (listed.length < 2 && !listed[0]?.branch) return null;
  return listed.filter(({ main }) => !main).map(({ path, branch, dirty, locked }) => ({ path, name: branch ?? folderName(path), dirty, locked: locked !== null }));
}

/** What goes with a worktree when it is removed, in a line. Git keeps its branch. */
export function lostWith({ dirty, locked }: Tree, chats: number): string {
  const count = (many: number, one: string) => `${many} ${one}${many === 1 ? "" : "s"}`;
  const lost = [...(dirty > 0 ? [count(dirty, "unsaved change")] : []), ...(chats > 0 ? [count(chats, "chat")] : [])];
  return [...(locked ? ["Another tool locked it."] : []), lost.length > 0 ? `${lost.join(" and ")} in it will be deleted. Its branch stays.` : "Its branch stays."].join(" ");
}

/** What is typed for a branch, as one: git takes no spaces in it. */
export const branchIn = (typed: string): string => typed.trim().replace(/\s+/g, "-");
