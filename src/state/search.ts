import { create } from "zustand";
import { persist } from "./persist";
import { envOfSession, envsOf, getLinks, subscribeLinks } from "../lib/client/registry";
import { namedFiles } from "../lib/fileFind";
import { fileKey } from "../lib/filePlace";
import { LOOSE, sameMatching, type Matching } from "../lib/matching";
import { fileOf } from "../lib/paths";
import type { ProjectFile, SearchHit } from "../lib/protocol";
import { byChat, byFile, kindsIn, withMore, type Kind, type Section } from "../lib/searchRows";
import { findInFiles, readNames, useNames } from "./fileFinds";
import { fileRootOf, mainFolder, useFileRoot, type FileRoot } from "./fileRoots";
import { libraryNamed } from "./libraryNames";
import { machineAnswers } from "./machineAnswers";
import { machineName } from "./machines";
import { findMessages } from "./messageFinds";
import { untilListed, useSessions } from "./sessions";
import { openTab, searchTab, type TabSide } from "./tabs";
import { useWorkspaces } from "./workspaces";

/** A pause in typing, not a letter. */
const PAUSE_MS = 160;
/** How long what is found waits for the rest, to come in its place. What is later goes under it. */
const PATIENCE_MS = 700;
/** The most crewd gives at once, and how many times it is asked for one page: what a tool printed matches too, and is passed over. */
const PAGE = 500;
const ROUNDS = 4;
/** What one letter is in is everywhere. */
const LEAST = 2;
const NAMES = 8;
/** The chats that are offered to look only in one. */
const CHATS = 12;
const SAID = new Set<string>(["user", "assistant"]);

/** Where it looks: this workspace, all of them, or one chat, by its id. */
export type Scope = string;
export const HERE = "here";
export const ALL = "all";
const isChat = (scope: Scope) => scope !== HERE && scope !== ALL;

/** What was found for some words, as far as it came. */
export type Landed = {
  /** Another one for each search. */
  nth: number;
  words: string;
  matching: Matching;
  sections: readonly Section[];
  /** There is more of what was said. */
  more: boolean;
  /** What was typed can't be looked for in files. */
  problem: string | null;
  /** More lines have it than are here. */
  cut: boolean;
  /** Each kind shows a part of what it has: said once, by what was first there to show, so what comes later takes nothing away. */
  parted: boolean | null;
};

export type Look = {
  text: string;
  matching: Matching;
  kind: Kind;
  scope: Scope;
  /** What was found stays while the next is looked for. */
  landed: Landed | null;
  /** An answer is on its way. */
  busy: boolean;
  /** The machines that could not be asked, and those that failed. */
  off: readonly string[];
  failed: readonly string[];
  /** Those it was found in, to look only in one. */
  chats: readonly string[];
  /** The chats that show all that was found in them, and the row the keys were left on. */
  open: Readonly<Record<string, true>>;
  lit: string | null;
};
const BLANK: Look = { text: "", matching: LOOSE, kind: "all", scope: HERE, landed: null, busy: false, off: [], failed: [], chats: [], open: {}, lit: null };

type Looks = { looks: Record<string, Look> };
/** By workspace. Only what was typed last outlives the window. */
export const useSearch = create<Looks>()(
  persist((): Looks => ({ looks: {} }), {
    name: "crew:search",
    version: 1,
    partialize: ({ looks }) => ({ looks: Object.fromEntries(Object.entries(looks).flatMap(([id, { text, matching }]) => (text ? [[id, { ...BLANK, text, matching }]] : []))) }),
  }),
);
export const lookOf = ({ looks }: Looks, workspaceId: string): Look => looks[workspaceId] ?? BLANK;
const lookNow = (workspaceId: string) => lookOf(useSearch.getState(), workspaceId);
export const changeLook = (workspaceId: string, to: Partial<Look>) => useSearch.setState(({ looks }) => ({ looks: { ...looks, [workspaceId]: { ...(looks[workspaceId] ?? BLANK), ...to } } }));

/** How far down each was left. */
const downs = new Map<string, number>();
export const downOf = (workspaceId: string) => downs.get(workspaceId) ?? 0;
export const keepDown = (workspaceId: string, down: number) => void downs.set(workspaceId, down);

type Found = { of: "messages"; envId: string; hits: SearchHit[] } | { of: "files"; envId: string; /** Of the library, and not of the folder. */ sent?: true; named: ProjectFile[]; said: Parameters<typeof byFile>[2] };
/** One search, from when it is asked until another takes its place. */
type Run = {
  nth: number;
  workspaceId: string;
  words: string;
  scope: Scope;
  matching: Matching;
  /** How many answers are missing. */
  waiting: number;
  /** What came before there was enough to show. */
  held: Found[];
  landed: boolean;
  patient: boolean;
  pages: number;
  /** How far each machine's messages were read, and whether there are more. */
  read: Map<string, { offset: number; more: boolean; busy?: boolean }>;
  reading: boolean;
  /** What to ask a machine that is off, if it comes back. */
  missed: Map<string, (() => void)[]>;
  problem: string | null;
  cut: boolean;
};
let searches = 0;
const runs = new Map<string, Run>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const isLive = (run: Run) => runs.get(run.workspaceId) === run;

const letters = (words: string) => words.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
/** Whether what is typed is still too short to look for it in what was said. */
export const isShort = (text: string) => letters(text) < LEAST && text.trim().length < LEAST;

/** Looks for something else, once the typing pauses. */
export function lookFor(workspaceId: string, to: Partial<Pick<Look, "text" | "matching" | "scope">>, now = false) {
  changeLook(workspaceId, to);
  clearTimeout(timers.get(workspaceId));
  const { text } = lookNow(workspaceId);
  if (!text.trim()) {
    runs.delete(workspaceId);
    return changeLook(workspaceId, { landed: null, busy: false, off: [], failed: [], chats: [] });
  }
  changeLook(workspaceId, { busy: true });
  if (now) return begin(workspaceId);
  timers.set(workspaceId, setTimeout(() => begin(workspaceId), PAUSE_MS));
}

/**
 * How words are matched now: as asked only where the switches are, on Files. On All they are not in sight, and what was
 * turned on does not act there unseen.
 */
const matchingOf = ({ kind, matching }: Look): Matching => (kind === "files" ? matching : LOOSE);

/** Narrows it to a kind, looking again when the words are then matched another way. */
export function pickKind(workspaceId: string, kind: Kind) {
  const before = matchingOf(lookNow(workspaceId));
  changeLook(workspaceId, { kind, lit: null });
  if (!sameMatching(before, matchingOf(lookNow(workspaceId)))) lookFor(workspaceId, {}, true);
}

/** Whether what is shown was found for what is typed. */
export const isSettled = (look: Look) => look.landed !== null && look.landed.words === look.text.trim() && sameMatching(look.landed.matching, matchingOf(look));

/** Its page is on screen: what was typed before the window opened is looked for again. */
export function resumeSearch(workspaceId: string) {
  const { text, landed, busy } = lookNow(workspaceId);
  if (text.trim() && !landed && !busy) lookFor(workspaceId, {}, true);
}
export const searchAgain = (workspaceId: string) => lookFor(workspaceId, {}, true);

/** The chats of a scope that a person can go to on a machine, once it has said them: a subagent is in the chat that started it. */
async function chatsOn(envId: string, scope: Scope, workspaceId: string): Promise<string[]> {
  if (isChat(scope)) return [scope];
  const spaces = scope === ALL ? useWorkspaces.getState().list.map(({ id }) => id) : [workspaceId];
  await untilListed(spaces, envId);
  const { lists } = useSessions.getState();
  return spaces.flatMap((id) => [...(lists[id]?.bots ?? []), ...(lists[id]?.sessions ?? [])]).filter((id) => envOfSession(id) === envId);
}

function begin(workspaceId: string) {
  const { text, scope } = lookNow(workspaceId);
  const matching = matchingOf(lookNow(workspaceId));
  const run: Run = { nth: ++searches, workspaceId, words: text.trim(), scope, matching, waiting: 0, held: [], landed: false, patient: true, pages: 0, read: new Map(), reading: false, missed: new Map(), problem: null, cut: false };
  runs.set(workspaceId, run);
  changeLook(workspaceId, { off: [], failed: [] });
  const long = !isShort(run.words);
  const envs = isChat(scope) ? [envOfSession(scope)] : scope === ALL ? getLinks().map(({ id }) => id) : envsOf(workspaceId);
  if (long && letters(run.words) > 0) for (const envId of envs) ask(run, envId, async () => ({ of: "messages", envId, hits: await readPage(run, envId) }));
  const root = fileRootOf(workspaceId);
  if (!isChat(scope)) {
    if (root.path) ask(run, root.envId, () => findFiles(run, root, long));
    if (long) for (const envId of envsOf(workspaceId)) if (machineAnswers(envId) === "yes") ask(run, envId, async () => ({ of: "files", envId, sent: true, named: await libraryNamed(workspaceId, envId, run.words, NAMES), said: [] }));
  }
  // Nobody to ask, or nothing to ask them yet.
  if (run.waiting === 0) land(run);
  setTimeout(() => {
    run.patient = false;
    if (isLive(run) && !run.landed && run.held.length > 0) land(run);
  }, PATIENCE_MS);
}

/** Asks a machine for a part of it, now or when it is back. */
function ask(run: Run, envId: string, find: () => Promise<Found>) {
  const start = () => {
    run.waiting += 1;
    void find().then(
      (found) => arrive(run, found),
      () => {
        if (isLive(run)) changeLook(run.workspaceId, { failed: [...new Set([...lookNow(run.workspaceId).failed, envId])] });
        arrive(run, null);
      },
    );
  };
  if (machineAnswers(envId) === "yes") return start();
  run.missed.set(envId, [...(run.missed.get(envId) ?? []), start]);
  changeLook(run.workspaceId, { off: [...run.missed.keys()] });
}

/** What was said, from where it was read to: until some of it is there to show, or there is no more. */
async function readPage(run: Run, envId: string): Promise<SearchHit[]> {
  const chats = await chatsOn(envId, run.scope, run.workspaceId);
  // With none named, crewd looks in all it has.
  if (chats.length === 0) return [];
  const read = run.read.get(envId) ?? { offset: 0, more: true };
  run.read.set(envId, read);
  read.busy = true;
  try {
    return await readOn(run, envId, chats, read);
  } finally {
    read.busy = false;
  }
}

async function readOn(run: Run, envId: string, chats: string[], read: { offset: number; more: boolean }): Promise<SearchHit[]> {
  for (let round = 0; round < ROUNDS && read.more && isLive(run); round++) {
    const hits = await findMessages(`search ${run.workspaceId}`, envId, { query: run.words, sessionIds: chats, limit: PAGE, offset: read.offset, sort: "newest" });
    if (!hits) return [];
    read.offset += hits.length;
    read.more = hits.length === PAGE;
    const said = hits.filter(({ role }) => SAID.has(role));
    if (said.length > 0) return said;
  }
  return [];
}

/** The files with that name, and those that say it. */
async function findFiles(run: Run, root: FileRoot, inside: boolean): Promise<Found> {
  const key = fileKey(root);
  const reading = readNames(root);
  // Known from before, they are read again only for the next time.
  if (!useNames.getState()[key]) await reading;
  // Put aside while they were read: asking now would take the place of the search that is wanted.
  if (!isLive(run)) return { of: "files", envId: root.envId, named: [], said: [] };
  const named = namedFiles(run.words, useNames.getState()[key] ?? [], NAMES).map(({ file }) => file);
  if (!inside) return { of: "files", envId: root.envId, named, said: [] };
  const looking = findInFiles(root, run.words, run.matching, `search ${run.workspaceId}`);
  const found = await Promise.race([looking, new Promise<"late">((done) => setTimeout(() => done("late"), PATIENCE_MS / 2))]);
  const take = (found: Awaited<typeof looking>) => {
    if (!found || !isLive(run)) return [];
    run.problem = found.problem;
    run.cut = found.result?.truncated ?? false;
    return found.result?.files ?? [];
  };
  if (found !== "late") return { of: "files", envId: root.envId, named, said: take(found) };
  // A folder that takes long: its names are there meanwhile.
  run.waiting += 1;
  void looking.then((found) => arrive(run, { of: "files", envId: root.envId, named: [], said: take(found) }));
  return { of: "files", envId: root.envId, named, said: [] };
}

function arrive(run: Run, found: Found | null) {
  run.waiting -= 1;
  if (!isLive(run)) return;
  if (found) run.held.push(found);
  if (run.waiting === 0 || !run.patient || run.landed) land(run);
}

/** Shows what came: all that is there in its order the first time, and under it from then on. */
function land(run: Run) {
  const { workspaceId, held, words, matching } = run;
  const look = lookNow(workspaceId);
  run.held = [];
  let sections: readonly Section[] = run.landed ? look.landed!.sections : [];
  for (const section of sectionsOf(run, held)) sections = withMore(sections, section);
  const more = [...run.read.values()].some((read) => read.more);
  const chats = isChat(run.scope) ? look.chats : [...new Set(sections.flatMap((section) => (section.of === "messages" ? section.groups.map(({ chat }) => chat) : [])))].slice(0, CHATS);
  const fresh = !run.landed;
  if (fresh) keepDown(workspaceId, 0);
  run.landed = true;
  const parted = (fresh ? null : look.landed!.parted) ?? (sections.length > 0 ? kindsIn(sections).length > 1 : null);
  changeLook(workspaceId, { landed: { nth: run.nth, words, matching, sections, more, problem: run.problem, cut: run.cut, parted }, chats, busy: run.waiting > 0, ...(fresh && { lit: null, open: {} }) });
}

function sectionsOf(run: Run, held: readonly Found[]): Section[] {
  const page = String(++run.pages);
  const { rows } = useSessions.getState();
  const said = held.flatMap((one) => (one.of === "messages" ? [one] : []));
  const files = held.flatMap((one) => (one.of === "files" ? [one] : []));
  const folder = otherFolder(run.workspaceId);
  const there = new Set<string>();
  const groups = files
    // The project's own first, and then what is only in the library.
    .toSorted((a, b) => Number(a.sent ?? false) - Number(b.sent ?? false))
    .flatMap((one, at) => byFile(one.envId, one.named, one.said, `${page}.${at}`))
    .filter((file) => !there.has(fileKey(file)) && there.add(fileKey(file)));
  return [
    { key: `messages ${page}`, of: "messages", title: "Messages", late: `Messages on ${said.map(({ envId }) => machineName(envId)).join(", ")}`, groups: byChat(said.flatMap(({ hits }) => hits), (id) => rows[id] !== undefined, page) },
    { key: `files ${page}`, of: "files", title: folder ? `Files in ${folder}` : "Files", late: "In files", groups },
  ];
}

/** Reads on, for what is after the last message. */
export function moreMessages(workspaceId: string) {
  const run = runs.get(workspaceId);
  if (!run?.landed || run.reading) return;
  const envs = [...run.read].flatMap(([envId, { more, busy }]) => (more && !busy && machineAnswers(envId) === "yes" ? [envId] : []));
  if (envs.length === 0) return;
  run.reading = true;
  void Promise.all(envs.map((envId) => readPage(run, envId).catch(() => (run.read.set(envId, { offset: 0, more: false }), [])))).then((pages) => {
    run.reading = false;
    if (!isLive(run)) return;
    run.held.push(...pages.map((hits, at): Found => ({ of: "messages", envId: envs[at]!, hits })));
    landMore(run);
  });
}

/** Older messages go under the last ones. With files in sight under those, they go after them, so none moves. */
function landMore(run: Run) {
  const { landed, kind } = lookNow(run.workspaceId);
  if (!landed) return;
  const [older] = sectionsOf(run, run.held.splice(0));
  const last = kind === "messages" ? landed.sections.findLastIndex(({ of }) => of === "messages") : -1;
  const sections = last < 0 ? withMore(landed.sections, older!) : landed.sections.map((section, at) => (at === last ? ({ ...section, groups: [...section.groups, ...older!.groups] } as Section) : section));
  changeLook(run.workspaceId, { landed: { ...landed, sections, more: [...run.read.values()].some(({ more }) => more) } });
}

/** A machine that is back is asked what it was not. */
subscribeLinks(() => {
  for (const run of runs.values()) {
    for (const [envId, starts] of run.missed) {
      if (machineAnswers(envId) !== "yes") continue;
      run.missed.delete(envId);
      changeLook(run.workspaceId, { off: [...run.missed.keys()], busy: true });
      starts.forEach((start) => start());
    }
  }
});

/** The folder files are looked in when it is not the workspace's own: the worktree of the chat in front. */
function otherFolder(workspaceId: string): string | null {
  const { envId, path } = fileRootOf(workspaceId);
  return path && path !== mainFolder(workspaceId, envId) ? fileOf(path) : null;
}

/** The workspace whose search was asked for, until it shows; and the ones that show, for when they are asked for again. */
let asked: string | null = null;
const shown = new Map<string, () => void>();

/** Opens a workspace's search, or goes to it, with the keys in its field. `words`: what to look for, already typed somewhere else. */
export function openSearch(workspaceId: string, { side, words }: { side?: TabSide | undefined; words?: string } = {}) {
  asked = workspaceId;
  if (words?.trim() && words.trim() !== lookNow(workspaceId).text.trim()) {
    changeLook(workspaceId, { kind: "all", scope: HERE });
    lookFor(workspaceId, { text: words }, true);
  }
  openTab(workspaceId, searchTab(), side);
  shown.get(workspaceId)?.();
}

export const wasSearchAsked = (workspaceId: string) => asked === workspaceId;

/** While it shows, `focus` is called each time it is asked for. The answer ends it. */
export function whileSearchShows(workspaceId: string, focus: () => void): () => void {
  asked = null;
  const hear = () => {
    asked = null;
    focus();
  };
  shown.set(workspaceId, hear);
  return () => {
    if (shown.get(workspaceId) === hear) shown.delete(workspaceId);
  };
}

/** Whether there is another workspace to look in. */
export const useSeveralWorkspaces = () => useWorkspaces(({ list }) => list.length > 1);

/** Whether the workspace has a folder whose files can be looked in. */
export function useHasFiles(workspaceId: string): boolean {
  return useFileRoot(workspaceId).path !== "";
}
