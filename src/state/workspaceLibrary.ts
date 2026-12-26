import { create } from "zustand";
import { client } from "../lib/client";
import { envsOf, subscribeLinks } from "../lib/client/registry";
import { kindOf, shelvesOf, sortsIn, sortOf, typesOf, type Sort } from "../lib/library";
import { isSample, SAMPLES } from "../lib/librarySamples";
import { hasWords } from "../lib/memory";
import type { LibraryPlace, LibrarySource, SessionStatusEvent, SessionUpdated, WorkspaceFile, WorkspaceLibrary } from "../lib/protocol";
import { reloader, type Reloader } from "../lib/reloader";
import { isUnknown } from "./botReader";
import { onDiskNews } from "./diskNews";
import { machineAnswers } from "./machineAnswers";
import { useSessions } from "./sessions";
import { showMessage } from "./transcripts";
import { openSession } from "./tabs";

/** A file of a workspace's library, and the machine it is on. `key` tells it from all others. */
export type Entry = WorkspaceFile & { key: string; envId: string };

/** What the person narrows it to, and where the keys are in it. */
export type Narrowed = { query: string; sort: Sort; from: string | null; at: string | null };
const WHOLE: Narrowed = { query: "", sort: "all", from: null, at: null };
export const useLibraryViews = create<Record<string, Narrowed>>()(() => ({}));
export const viewOf = (state: Record<string, Narrowed>, workspaceId: string): Narrowed => state[workspaceId] ?? WHOLE;

export type Held = {
  standing: "loading" | "list" | "failed" | "off" | "empty";
  /** No machine says what it has: what is shown is made up. */
  preview: boolean;
  entries: Record<string, Entry>;
  shelves: { when: string; keys: string[] }[];
  /** The kinds there are, when that parts them. */
  sorts: Sort[];
  sources: LibrarySource[];
  /** There are older ones to ask for. */
  more: boolean;
  /** The machines that do not answer, and those whose Crew is too old to say. */
  off: string[];
  untold: string[];
};

export const useWorkspaceLibrary = create<Record<string, Held>>()(() => ({}));

/** How many a page has, and how long after news it is read again: several things end together, and three chats may write at once. */
const PAGE = 90;
const SETTLE_MS = 500;
/** What is typed is asked for once it pauses. */
const TYPED_MS = 120;

type Machine = {
  envId: string;
  state: "loading" | "ready" | "failed" | "off" | "untold";
  files: Entry[];
  next: string | null;
  types: string[];
  sources: LibrarySource[];
  /** What its files were asked narrowed to. */
  asked: string;
  reader: Reloader | null;
  older: boolean;
};

const workspaces = new Map<string, Map<string, Machine>>();

const askOf = (workspaceId: string) => {
  const { query, sort, from } = viewOf(useLibraryViews.getState(), workspaceId);
  return { ...typesOf(sort), ...(query.trim() && { query: query.trim() }), ...(from && { from }) };
};

const entryOf = (envId: string, file: WorkspaceFile): Entry => ({ ...file, envId, key: `${envId} ${file.id}` });

const ask = async (workspaceId: string, envId: string, narrowed: object, before?: string) =>
  client.request<WorkspaceLibrary>("library_workspace", { workspaceId, limit: PAGE, ...narrowed, ...(before && { before }) }, envId);

/** A reader of a machine's first page. What was read further back stays under it. */
function readerOf(workspaceId: string, machine: Machine): Reloader {
  return reloader(
    async () => {
      const narrowed = askOf(workspaceId);
      const asked = JSON.stringify(narrowed);
      try {
        return { asked, answer: await ask(workspaceId, machine.envId, narrowed) };
      } catch (failure) {
        if (isUnknown(failure)) return { asked, answer: null };
        throw failure;
      }
    },
    {
      loaded: ({ asked, answer }) => {
        if (!answer) Object.assign(machine, { state: "untold", files: [], next: null, types: [], sources: [] });
        else {
          const head = answer.files.map((file) => entryOf(machine.envId, file));
          const there = new Set(head.map(({ key }) => key));
          const last = head.at(-1);
          // What was held goes under it only if the page reaches it: else more than a page came, and there are files between the two.
          const touches = machine.files.some((file) => there.has(file.key));
          const tail = asked === machine.asked && answer.next && last && touches ? machine.files.filter((file) => !there.has(file.key) && file.sentAt <= last.sentAt) : [];
          Object.assign(machine, { state: "ready", asked, files: [...head, ...tail], next: tail.length > 0 ? machine.next : answer.next, types: answer.types, sources: answer.sources });
        }
        commit(workspaceId);
      },
      failed: (everLoaded) => {
        if (everLoaded) return;
        machine.state = "failed";
        commit(workspaceId);
      },
    },
  );
}

/** The next page of what is older, from the machines whose pages end the soonest. */
export function olderFiles(workspaceId: string) {
  const machines = [...(workspaces.get(workspaceId)?.values() ?? [])];
  const frontier = frontierOf(machines);
  for (const machine of machines) {
    const { next, asked, files } = machine;
    if (!next || machine.older || machine.state !== "ready" || (files.at(-1)?.sentAt ?? 0) < frontier) continue;
    machine.older = true;
    ask(workspaceId, machine.envId, JSON.parse(asked) as object, next).then(
      (answer) => {
        machine.older = false;
        // Narrowed to something else meanwhile.
        if (machine.asked !== asked || machine.next !== next) return;
        const there = new Set(machine.files.map(({ key }) => key));
        machine.files = [...machine.files, ...answer.files.map((file) => entryOf(machine.envId, file)).filter(({ key }) => !there.has(key))];
        machine.next = answer.next;
        commit(workspaceId);
      },
      () => void (machine.older = false),
    );
  }
}

/** The date under which a machine with more pages may have files that are not here yet. */
const frontierOf = (machines: readonly Machine[]) => Math.max(0, ...machines.flatMap(({ next, files }) => (next ? [files.at(-1)?.sentAt ?? 0] : [])));

const union = <T>(all: T[], key: (one: T) => string) => [...new Map(all.map((one) => [key(one), one])).values()];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function standingOf(machines: readonly Machine[], preview: boolean, any: boolean): Held["standing"] {
  if (preview || any) return "list";
  if (machines.some(({ state }) => state === "loading")) return "loading";
  if (machines.some(({ state }) => state === "failed")) return "failed";
  if (machines.length > 0 && machines.every(({ state }) => state === "off")) return "off";
  return "empty";
}

/** Says what the workspace's machines have now, keeping whatever is as it was. */
function commit(workspaceId: string) {
  const machines = [...(workspaces.get(workspaceId)?.values() ?? [])];
  const untold = machines.filter(({ state }) => state === "untold").map(({ envId }) => envId);
  // Made up only when none can say, so it is never beside real ones.
  const preview = untold.length > 0 && machines.every(({ state }) => state === "untold" || state === "off") && machines.every(({ files }) => files.length === 0);
  const frontier = frontierOf(machines);
  const files = preview ? sampled(workspaceId) : machines.flatMap((machine) => machine.files.filter((file) => file.sentAt >= frontier));
  const types = preview ? SAMPLES.map(({ name }) => name) : machines.flatMap((machine) => machine.types.map((type) => `.x.${type}`));
  const entries: Record<string, Entry> = {};
  const was = useWorkspaceLibrary.getState()[workspaceId];
  for (const file of files) {
    const held = was?.entries[file.key];
    entries[file.key] = held && same(held, file) ? held : file;
  }
  const shelves = shelvesOf(files).map(({ when, files: shelf }) => ({ when, keys: shelf.map(({ key }) => key) }));
  const sorts = sortsIn(types.map((name) => ({ name })));
  const sources = preview ? [] : union(machines.flatMap((machine) => machine.sources), ({ id }) => id);
  // Whether there is something at all, whatever it is narrowed to.
  const any = machines.some((machine) => machine.types.length > 0);
  const now: Held = {
    standing: standingOf(machines, preview, any),
    preview,
    entries,
    shelves: was && same(was.shelves, shelves) ? was.shelves : shelves,
    sorts: was && same(was.sorts, sorts) ? was.sorts : sorts,
    sources: was && same(was.sources, sources) ? was.sources : sources,
    more: machines.some(({ next }) => next !== null),
    off: machines.filter(({ state }) => state === "off").map(({ envId }) => envId),
    untold,
  };
  useWorkspaceLibrary.setState({ [workspaceId]: now });
}

function sampled(workspaceId: string): Entry[] {
  const { query, sort } = viewOf(useLibraryViews.getState(), workspaceId);
  return SAMPLES.filter(({ name }) => (sort === "all" || sortOf(name) === sort) && hasWords(name, query)).map((sample) => ({
    ...sample,
    key: `sample ${sample.id}`,
    envId: "",
    from: "",
    sessionId: null,
    missing: false,
  }));
}

/** A machine that is back is asked again, and one that left stops being. */
function follow(workspaceId: string) {
  const machines = workspaces.get(workspaceId) ?? new Map<string, Machine>();
  workspaces.set(workspaceId, machines);
  const envs = envsOf(workspaceId);
  for (const [envId, machine] of machines) {
    if (envs.includes(envId)) continue;
    machine.reader?.stop();
    machines.delete(envId);
  }
  for (const envId of envs) {
    const machine = machines.get(envId) ?? { envId, state: "loading", files: [], next: null, types: [], sources: [], asked: "{}", reader: null, older: false };
    machines.set(envId, machine);
    const now = machineAnswers(envId);
    if (now === "yes") {
      if (machine.reader) continue;
      if (machine.state === "off") machine.state = machine.files.length > 0 ? "ready" : "loading";
      machine.reader = readerOf(workspaceId, machine);
      machine.reader.load();
    } else {
      machine.reader?.stop();
      machine.reader = null;
      if (now === "no") machine.state = "off";
    }
  }
  commit(workspaceId);
}

export function reloadLibrary(workspaceId: string) {
  for (const machine of workspaces.get(workspaceId)?.values() ?? []) machine.reader?.load();
}

/** Keeps a workspace's library current while it is on screen: a new file comes by itself. The answer ends it. */
export function watchWorkspaceLibrary(workspaceId: string): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Not put off by what comes after: a chat that writes on and on would keep it waiting.
  const soon = () => {
    timer ??= setTimeout(() => {
      timer = undefined;
      reloadLibrary(workspaceId);
    }, SETTLE_MS);
  };
  follow(workspaceId);
  reloadLibrary(workspaceId);
  const stops = [
    subscribeLinks(() => follow(workspaceId)),
    client.on("session-updated", (payload) => (payload as SessionUpdated).session.workspaceId === workspaceId && soon()),
    client.on("session-status", (payload) => useSessions.getState().rows[(payload as SessionStatusEvent).sessionId]?.workspaceId === workspaceId && soon()),
    ...envsOf(workspaceId).map((envId) => onDiskNews(envId, soon)),
  ];
  return () => {
    clearTimeout(timer);
    for (const stop of stops) stop();
    for (const machine of workspaces.get(workspaceId)?.values() ?? []) {
      machine.reader?.stop();
      machine.reader = null;
    }
  };
}

let typed: ReturnType<typeof setTimeout> | undefined;

/** Narrows it to something else: what is shown stays until the answer comes. */
export function narrowLibrary(workspaceId: string, to: Partial<Narrowed>) {
  useLibraryViews.setState((state) => ({ [workspaceId]: { ...viewOf(state, workspaceId), ...to } }));
  if (to.query === undefined && to.sort === undefined && to.from === undefined) return;
  if (useWorkspaceLibrary.getState()[workspaceId]?.preview) return commit(workspaceId);
  clearTimeout(typed);
  typed = setTimeout(() => reloadLibrary(workspaceId), to.query === undefined ? 0 : TYPED_MS);
}

/** Goes to the chat a file came in, at its message when that can be told. */
export async function goToFile(workspaceId: string, { id, envId, sessionId }: Pick<Entry, "id" | "envId" | "sessionId">) {
  if (!sessionId) return;
  openSession(workspaceId, sessionId);
  const { pos } = await client.request<LibraryPlace>("library_place", { id }, envId).catch(() => ({ pos: null }));
  if (pos !== null) showMessage(sessionId, pos);
}

export const isPictureEntry = (file: Entry): boolean => kindOf(file.name) === "picture" && !isSample(file) && !file.missing;
