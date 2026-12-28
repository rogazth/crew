import { create } from "zustand";
import { client } from "../lib/client";
import { envsOf, subscribeLinks } from "../lib/client/registry";
import { followed, foldersIn, joined, type Folder } from "../lib/libraryFolders";
import { byOrder, kindOf, sortsIn, typesOf, type Order, type Sort } from "../lib/library";
import type { LibraryAsk, LibraryChanged, LibraryFolder, LibrarySource, WorkspaceFile, WorkspaceLibrary } from "../lib/libraryContract";
import type { LibraryPlace, SessionStatusEvent, SessionUpdated } from "../lib/protocol";
import { reloader, type Reloader } from "../lib/reloader";
import { isUnknown } from "./botReader";
import { onDiskNews } from "./diskNews";
import { useLibraryLook } from "./libraryLook";
import { machineAnswers } from "./machineAnswers";
import { useSessions } from "./sessions";
import { showMessage } from "./transcripts";
import { openSession } from "./tabs";

/** A file of a workspace's library, and the machine it is on. `key` tells it from all others. */
export type Entry = WorkspaceFile & { key: string; envId: string };

/** What is shown of a workspace's library: what is in no folder, a folder of the person's (`/Quotes/2026`), or the one of who files are from
 *  (its id). Each has its own files, and is narrowed on its own. */
export type Scope = string;
export const scopeOf = (workspaceId: string, folder: string | null = null): Scope => (folder === null ? workspaceId : `${workspaceId}\n${folder}`);
/** `own`: the path of the person's folder, when it is one. */
export function partsOf(scope: Scope): { workspaceId: string; folder: string | null; own: string | null } {
  const [workspaceId = "", folder = null] = scope.split("\n", 2);
  return { workspaceId, folder, own: folder?.startsWith("/") ? folder.slice(1) : null };
}

/** Whose folders show: the person's, or the ones that fill themselves by who made the files. */
export type FolderKind = "all" | "own" | "chats";
/** What the person narrows it to, and where the keys are in it. `all`: all its folders show. */
export type Narrowed = { query: string; sort: Sort; at: string | null; all: boolean; kind: FolderKind };
const WHOLE: Narrowed = { query: "", sort: "all", at: null, all: false, kind: "all" };
export const useLibraryViews = create<Record<Scope, Narrowed>>()(() => ({}));
export const viewOf = (state: Record<Scope, Narrowed>, scope: Scope): Narrowed => state[scope] ?? WHOLE;

export type Held = {
  standing: "loading" | "list" | "failed" | "off" | "empty";
  entries: Record<string, Entry>;
  /** Those that are shown, in their order. */
  keys: string[];
  /** The kinds there are, when that parts them. */
  sorts: Sort[];
  /** Who the workspace has files from, the last first. */
  sources: LibrarySource[];
  /** The person's folders, all of them. */
  folders: Folder[];
  /** The machines that know folders, and take files that are added, moved and deleted. */
  takes: string[];
  /** How many there are of what it is narrowed to; undefined when a machine does not say. */
  total: number | undefined;
  /** They can be put in another order. */
  orders: boolean;
  /** There are more to ask for. */
  more: boolean;
  /** The machines that do not answer. */
  off: string[];
};

export const useWorkspaceLibrary = create<Record<Scope, Held>>()(() => ({}));

/** How many a page has, and how long after news it is read again: several things end together, and three chats may write at once. */
const PAGE = 90;
const MOST = 200;
const SETTLE_MS = 500;
/** What is typed is asked for once it pauses. */
const TYPED_MS = 120;
/** Folders that were open and are kept as they were. */
const FOLDERS = 8;

type Machine = {
  envId: string;
  state: "loading" | "ready" | "failed" | "off";
  files: Entry[];
  next: string | null;
  types: string[];
  sources: LibrarySource[];
  /** Null: its Crew knows none. */
  folders: LibraryFolder[] | null;
  /** What its files were asked narrowed to, and the order they came in. */
  asked: string;
  order: Order;
  /** How many it has of them; undefined when its Crew does not say, and then it knows only one order. */
  total: number | undefined;
  reader: Reloader | null;
  older: boolean;
};

const scopes = new Map<Scope, Map<string, Machine>>();

const askOf = (scope: Scope): Omit<LibraryAsk, "workspaceId"> => {
  const { query, sort } = viewOf(useLibraryViews.getState(), scope);
  const { folder, own } = partsOf(scope);
  const { order } = useLibraryLook.getState();
  const words = query.trim();
  // What is looked for is looked for everywhere. Else what is in a folder is only there.
  const where = own !== null ? { folder: own } : folder !== null ? { from: folder } : words ? {} : { folder: "" };
  return { ...typesOf(sort), ...(words && { query: words }), ...where, ...(order !== "last" && { order }) };
};

const entryOf = (envId: string, file: WorkspaceFile): Entry => ({ ...file, envId, key: `${envId} ${file.id}` });

const ask = async (scope: Scope, envId: string, narrowed: object, before?: string | null, limit = PAGE) =>
  client.request<WorkspaceLibrary>("library_workspace", { workspaceId: partsOf(scope).workspaceId, limit, ...narrowed, ...(before && { before }) }, envId);

/** The first page, and what was read past it when something may be new there: only by date does what is new come at the start. */
async function askAgain(scope: Scope, machine: Machine, narrowed: object & { order?: Order }, asked: string): Promise<WorkspaceLibrary> {
  const answer = await ask(scope, machine.envId, narrowed);
  if (!narrowed.order || machine.asked !== asked || answer.total === machine.total) return answer;
  while (answer.next && answer.files.length < machine.files.length) {
    const more = await ask(scope, machine.envId, narrowed, answer.next, MOST);
    answer.files.push(...more.files);
    answer.next = more.next;
  }
  return answer;
}

/** A reader of a machine's first page. What was read further on stays under it. */
function readerOf(scope: Scope, machine: Machine): Reloader {
  return reloader(
    async () => {
      const narrowed = askOf(scope);
      const asked = JSON.stringify(narrowed);
      const order = narrowed.order ?? "last";
      try {
        return { asked, order, answer: await askAgain(scope, machine, narrowed, asked) };
      } catch (failure) {
        if (isUnknown(failure)) return { asked, order, answer: null };
        throw failure;
      }
    },
    {
      loaded: ({ asked, order: wanted, answer }) => {
        // Its Crew is older and keeps none.
        if (!answer) Object.assign(machine, { state: "ready", asked, order: "last", files: [], next: null, types: [], sources: [], folders: null, total: 0 });
        // It knows no folders, and answers all it has: none of it is in this one.
        else if (!answer.folders && partsOf(scope).own !== null) Object.assign(machine, { state: "ready", asked, order: "last", files: [], next: null, types: [], sources: answer.sources, folders: null, total: 0 });
        else {
          const { total, types, sources, folders = null } = answer;
          const order = total === undefined ? "last" : wanted;
          const head = answer.files.map((file) => entryOf(machine.envId, file));
          const there = new Set(head.map(({ key }) => key));
          const last = head.at(-1);
          const goes = byOrder(order);
          // What was held goes under it only if the page reaches it: else more than a page came, and there are files between the two.
          const touches = machine.files.some((file) => there.has(file.key));
          const tail = asked === machine.asked && answer.next && last && touches ? machine.files.filter((file) => !there.has(file.key) && goes(last, file) < 0) : [];
          Object.assign(machine, { state: "ready", asked, order, files: [...head, ...tail], next: tail.length > 0 ? machine.next : answer.next, total, types, sources, folders });
        }
        commit(scope);
      },
      failed: (everLoaded) => {
        if (everLoaded) return;
        machine.state = "failed";
        commit(scope);
      },
    },
  );
}

/** The next page, from the machines whose pages end the soonest. */
export function olderFiles(scope: Scope) {
  const machines = [...(scopes.get(scope)?.values() ?? [])];
  const goes = byOrder(orderOf(machines));
  const end = endOf(machines);
  for (const machine of machines) {
    const { next, asked, files } = machine;
    const last = files.at(-1);
    if (!next || machine.older || machine.state !== "ready" || (end && last && goes(end, last) < 0)) continue;
    machine.older = true;
    ask(scope, machine.envId, JSON.parse(asked) as object, next).then(
      (answer) => {
        machine.older = false;
        // Narrowed to something else meanwhile.
        if (machine.asked !== asked || machine.next !== next) return;
        const there = new Set(machine.files.map(({ key }) => key));
        machine.files = [...machine.files, ...answer.files.map((file) => entryOf(machine.envId, file)).filter(({ key }) => !there.has(key))];
        machine.next = answer.next;
        commit(scope);
      },
      () => void (machine.older = false),
    );
  }
}

/** It said what it has, though it may be off now. */
const answered = ({ state, files }: Machine) => state === "ready" || files.length > 0;

/** The order all of them came in. While one is still in another, they are by date. */
function orderOf(machines: readonly Machine[]): Order {
  const [first = "last", ...rest] = machines.filter(answered).map(({ order }) => order);
  return rest.every((order) => order === first) ? first : "last";
}

/** The file past which a machine with more pages may have some that are not here yet. */
function endOf(machines: readonly Machine[]): Entry | undefined {
  const lasts = machines.flatMap(({ next, files }) => (next ? files.slice(-1) : []));
  return lasts.toSorted(byOrder(orderOf(machines)))[0];
}

/** The files of several machines, which come each in the same order, up to where all are known. */
function inOrder(machines: readonly Machine[]): Entry[] {
  const having = machines.filter(({ files }) => files.length > 0);
  if (having.length < 2) return having[0]?.files ?? [];
  const goes = byOrder(orderOf(machines));
  const end = endOf(machines);
  const files = having.flatMap((machine) => machine.files).toSorted(goes);
  return end ? files.filter((file) => goes(file, end) <= 0) : files;
}

/** Who there are files from on all of them: the person has some on each. */
function sourcesOf(machines: readonly Machine[]): LibrarySource[] {
  const all = new Map<string, LibrarySource>();
  for (const source of machines.flatMap(({ sources }) => sources)) {
    const { files, lastAt } = all.get(source.id) ?? {};
    all.set(source.id, {
      ...source,
      ...(source.files !== undefined && { files: source.files + (files ?? 0) }),
      ...(source.lastAt !== undefined && { lastAt: Math.max(source.lastAt, lastAt ?? 0) }),
    });
  }
  return [...all.values()].toSorted((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0));
}

const keepSame = <T>(was: T | undefined, now: T): T => (was !== undefined && same(was, now) ? was : now);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function standingOf(machines: readonly Machine[], any: boolean): Held["standing"] {
  if (any) return "list";
  if (machines.some(({ state }) => state === "loading")) return "loading";
  if (machines.some(({ state }) => state === "failed")) return "failed";
  if (machines.length > 0 && machines.every(({ state }) => state === "off")) return "off";
  return "empty";
}

/** Says what the workspace's machines have now, keeping whatever is as it was. */
function commit(scope: Scope) {
  const machines = [...(scopes.get(scope)?.values() ?? [])];
  const files = inOrder(machines);
  const types = machines.flatMap((machine) => machine.types.map((type) => `.x.${type}`));
  const entries: Record<string, Entry> = {};
  const was = useWorkspaceLibrary.getState()[scope];
  for (const file of files) {
    const held = was?.entries[file.key];
    entries[file.key] = held && same(held, file) ? held : file;
  }
  const keys = files.map(({ key }) => key);
  const sorts = sortsIn(types.map((name) => ({ name })));
  const sources = sourcesOf(machines);
  const folders = joined(machines.flatMap(({ envId, folders }) => (folders ? [{ envId, folders }] : [])));
  const { folder, own } = partsOf(scope);
  // Whether there is something at all, whatever it is narrowed to. In no folder there may be nothing, with all of it put away.
  const any = machines.some((machine) => machine.types.length > 0 || (folder === null && machine.sources.length > 0)) || (folder === null ? folders.length > 0 : own !== null && foldersIn(folders, own).length > 0);
  const known = machines.filter(answered);
  const now: Held = {
    standing: standingOf(machines, any),
    entries,
    keys: was && same(was.keys, keys) ? was.keys : keys,
    sorts: was && same(was.sorts, sorts) ? was.sorts : sorts,
    sources: was && same(was.sources, sources) ? was.sources : sources,
    folders: was && same(was.folders, folders) ? was.folders : folders,
    takes: keepSame(was?.takes, machines.flatMap(({ envId, folders }) => (folders ? [envId] : []))),
    total: known.reduce<number | undefined>((all, { total }) => (all === undefined || total === undefined ? undefined : all + total), 0),
    orders: known.every(({ total }) => total !== undefined),
    more: machines.some(({ next }) => next !== null),
    off: machines.filter(({ state }) => state === "off").map(({ envId }) => envId),
  };
  useWorkspaceLibrary.setState({ [scope]: now });
}

/** A machine that is back is asked again, and one that left stops being. */
function follow(scope: Scope) {
  const machines = scopes.get(scope) ?? new Map<string, Machine>();
  scopes.set(scope, machines);
  const envs = envsOf(partsOf(scope).workspaceId);
  for (const [envId, machine] of machines) {
    if (envs.includes(envId)) continue;
    machine.reader?.stop();
    machines.delete(envId);
  }
  for (const envId of envs) {
    const machine = machines.get(envId) ?? { envId, state: "loading", files: [], next: null, types: [], sources: [], folders: null, asked: "{}", order: "last", total: undefined, reader: null, older: false };
    machines.set(envId, machine);
    const now = machineAnswers(envId);
    if (now === "yes") {
      if (machine.reader) continue;
      if (machine.state === "off") machine.state = machine.files.length > 0 ? "ready" : "loading";
      machine.reader = readerOf(scope, machine);
      machine.reader.load();
    } else {
      machine.reader?.stop();
      machine.reader = null;
      if (now === "no") machine.state = "off";
    }
  }
  commit(scope);
}

export function reloadLibrary(scope: Scope) {
  for (const machine of scopes.get(scope)?.values() ?? []) machine.reader?.load();
}

/** The same, of all that shows of a workspace's: something was done to its files here. */
export function reloadWorkspaceLibrary(workspaceId: string) {
  for (const scope of scopes.keys()) if (partsOf(scope).workspaceId === workspaceId) reloadLibrary(scope);
}

/** What is known of a workspace's folders, by whichever page of it was read last. */
export const libraryOf = (workspaceId: string): Held | undefined => {
  const held = useWorkspaceLibrary.getState();
  return held[workspaceId] ?? Object.entries(held).find(([scope]) => partsOf(scope).workspaceId === workspaceId)?.[1];
};

/** What was done here to the folders of a workspace is seen at once, and not when its machines say it. `on`: those it was done on. */
export function changeFolders(workspaceId: string, on: readonly string[], to: (folders: readonly LibraryFolder[]) => LibraryFolder[]) {
  for (const [scope, machines] of scopes) {
    if (partsOf(scope).workspaceId !== workspaceId) continue;
    for (const machine of machines.values()) if (machine.folders && on.includes(machine.envId)) machine.folders = to(machine.folders);
    commit(scope);
  }
}

/** A folder has another path: what was read of it, and of those inside it, is theirs there, so its page does not start over. */
export function folderMoved(workspaceId: string, from: string, to: string) {
  for (const [scope, machines] of [...scopes]) {
    const { workspaceId: of, own } = partsOf(scope);
    if (of !== workspaceId || own === null) continue;
    const now = scopeOf(workspaceId, `/${followed(own, from, to)}`);
    if (now === scope) continue;
    for (const machine of machines.values()) {
      machine.reader?.stop();
      machine.reader = null;
    }
    scopes.delete(scope);
    scopes.set(now, machines);
    const move = <T>(state: Record<Scope, T>) => Object.fromEntries(Object.entries(state).map(([key, held]) => [key === scope ? now : key, held]));
    useWorkspaceLibrary.setState(move, true);
    useLibraryViews.setState(move, true);
    commit(now);
  }
}

/** What is put in another order is asked for in it. */
useLibraryLook.subscribe((now, before) => {
  if (now.order === before.order) return;
  for (const scope of scopes.keys()) {
    reloadLibrary(scope);
  }
});

/** Lets go of the folders that were open the longest ago. */
function letGo(kept: Scope) {
  const folders = [...scopes].filter(([scope, machines]) => scope !== kept && partsOf(scope).folder !== null && [...machines.values()].every(({ reader }) => reader === null));
  const gone = folders.slice(0, Math.max(0, folders.length - FOLDERS)).map(([scope]) => scope);
  if (gone.length === 0) return;
  for (const scope of gone) scopes.delete(scope);
  const without = <T>(state: Record<Scope, T>) => Object.fromEntries(Object.entries(state).filter(([scope]) => !gone.includes(scope)));
  useWorkspaceLibrary.setState(without, true);
  useLibraryViews.setState(without, true);
}

/** Keeps what is shown of a workspace's library current while it is on screen: a new file comes by itself. The answer ends it. */
export function watchWorkspaceLibrary(scope: Scope): () => void {
  const { workspaceId } = partsOf(scope);
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Not put off by what comes after: a chat that writes on and on would keep it waiting.
  const soon = () => {
    timer ??= setTimeout(() => {
      timer = undefined;
      reloadLibrary(scope);
    }, SETTLE_MS);
  };
  // Those already being read are read again; the rest are read as they are followed, once.
  reloadLibrary(scope);
  follow(scope);
  letGo(scope);
  const stops = [
    subscribeLinks(() => follow(scope)),
    client.on("session-updated", (payload) => (payload as SessionUpdated).session.workspaceId === workspaceId && soon()),
    client.on("session-status", (payload) => useSessions.getState().rows[(payload as SessionStatusEvent).sessionId]?.workspaceId === workspaceId && soon()),
    client.on("library-changed", (payload) => (payload as LibraryChanged).workspaceId === workspaceId && soon()),
    ...envsOf(workspaceId).map((envId) => onDiskNews(envId, soon)),
  ];
  return () => {
    clearTimeout(timer);
    for (const stop of stops) stop();
    for (const machine of scopes.get(scope)?.values() ?? []) {
      machine.reader?.stop();
      machine.reader = null;
    }
  };
}

let typed: ReturnType<typeof setTimeout> | undefined;

/** Narrows it to something else: what is shown stays until the answer comes. */
export function narrowLibrary(scope: Scope, to: Partial<Narrowed>) {
  useLibraryViews.setState((state) => ({ [scope]: { ...viewOf(state, scope), ...to } }));
  if (to.query === undefined && to.sort === undefined) return;
  clearTimeout(typed);
  typed = setTimeout(() => reloadLibrary(scope), to.query === undefined ? 0 : TYPED_MS);
}

/** A folder is opened whole, however it was left. */
export const openWhole = (scope: Scope) => useLibraryViews.setState({ [scope]: WHOLE });

/** Goes to the chat a file came in, at its message when that can be told. */
export async function goToFile(workspaceId: string, { id, envId, sessionId }: Pick<Entry, "id" | "envId" | "sessionId">) {
  if (!sessionId) return;
  openSession(workspaceId, sessionId);
  const { pos } = await client.request<LibraryPlace>("library_place", { id }, envId).catch(() => ({ pos: null }));
  if (pos !== null) showMessage(sessionId, pos);
}

export const isPictureEntry = (file: Entry): boolean => kindOf(file.name) === "picture" && !file.missing;
