import { create } from "zustand";
import { client } from "../lib/client";
import type { Carried } from "../lib/carry";
import { failureText } from "../lib/failure";
import { freeName, kindOf } from "../lib/library";
import { folderKey } from "../lib/libraryFolders";
import { PRETENDS } from "../lib/pretend";
import type { LibraryAdded } from "../lib/libraryContract";
import { fileSource, pathSource, uploadTo } from "../lib/upload";
import { machineFor } from "./libraryFiling";
import { machineName } from "./machines";
import { reloadWorkspaceLibrary, scopeOf, useWorkspaceLibrary } from "./workspaceLibrary";

/** A file on its way into a workspace's library. `folder`: the person's it goes in; empty, in none. */
export type Coming = {
  id: string;
  workspaceId: string;
  envId: string;
  folder: string;
  name: string;
  size: number;
  sent: number;
  /** Why it did not get there. */
  problem: string | null;
  /** What it is among the files, once it is there: it gives way to that one. */
  key: string | null;
  /** A picture, shown from here while it travels. */
  picture: string | null;
};

/** Until they are among the files, or the person lets go of them: leaving the page stops none. */
export const useComing = create<{ list: readonly Coming[] }>()(() => ({ list: [] }));

/** Together they would only be slower each. */
const AT_ONCE = 2;
/** One that is there may be hidden by what is looked for. */
const THERE_MS = 4000;

const froms = new Map<string, File | Carried>();
const stops = new Map<string, AbortController>();
const waiting: string[] = [];
let going = 0;

const change = (id: string, to: Partial<Coming>) => useComing.setState(({ list }) => ({ list: list.map((one) => (one.id === id ? { ...one, ...to } : one)) }));

/** Whether they are of that folder of that workspace. */
export const isComingTo = (one: Coming, workspaceId: string, folder: string): boolean => one.workspaceId === workspaceId && folderKey(one.folder) === folderKey(folder);

/** Adds files to the library, from this computer or from any machine of Crew's. */
export function addToLibrary(workspaceId: string, folder: string, files: readonly (File | Carried)[]) {
  const envId = machineFor(workspaceId, folder);
  // Two of one name would not be told apart. One as large is likely the same one, which its machine keeps once.
  const scope = scopeOf(workspaceId, folder ? `/${folder}` : null);
  const there = [...Object.values(useWorkspaceLibrary.getState()[scope]?.entries ?? {}), ...useComing.getState().list.filter((one) => isComingTo(one, workspaceId, folder))].map(({ name, size }) => ({ name: folderKey(name), size }));
  const list = files.map((from): Coming => {
    const size = from.size ?? 0;
    const name = freeName((one) => there.some((held) => held.name === folderKey(one) && held.size !== size), from.name);
    there.push({ name: folderKey(name), size });
    const id = crypto.randomUUID();
    froms.set(id, from);
    waiting.push(id);
    const picture = from instanceof File && kindOf(from.name) === "picture" ? URL.createObjectURL(from) : null;
    return { id, workspaceId, envId, folder, name, size, sent: 0, problem: null, key: null, picture };
  });
  useComing.setState((state) => ({ list: [...state.list, ...list] }));
  next();
}

export function tryAgain(id: string) {
  change(id, { problem: null, sent: 0 });
  waiting.push(id);
  next();
}

/** Stops it, or lets go of one that did not get there. */
export function letGo(id: string) {
  stops.get(id)?.abort();
  froms.delete(id);
  const { list } = useComing.getState();
  const picture = list.find((one) => one.id === id)?.picture;
  if (picture) URL.revokeObjectURL(picture);
  useComing.setState({ list: list.filter((one) => one.id !== id) });
}

function next() {
  while (going < AT_ONCE && waiting.length > 0) {
    const id = waiting.shift()!;
    const one = useComing.getState().list.find((held) => held.id === id);
    if (one) void send(one);
  }
}

function arrived(id: string, workspaceId: string, key: string, size: number) {
  change(id, { size, sent: size, key });
  reloadWorkspaceLibrary(workspaceId);
  // Once it is among them it is one of them, wherever it goes next.
  const listed = () => Object.values(useWorkspaceLibrary.getState()).some(({ entries }) => key in entries);
  const done = () => {
    clearTimeout(timer);
    unhear();
    letGo(id);
  };
  const timer = setTimeout(done, THERE_MS);
  const unhear = useWorkspaceLibrary.subscribe(() => listed() && done());
}

async function send({ id, workspaceId, envId, folder, name }: Coming) {
  const from = froms.get(id)!;
  const stop = new AbortController();
  stops.set(id, stop);
  going++;
  try {
    if (PRETENDS) {
      const { keep } = await import("./pretendLibrary.pretend");
      const kept = await keep(workspaceId, envId, folder, name, from);
      if (kept) return arrived(id, workspaceId, `${envId} ${kept.id}`, kept.size);
    }
    const source = from instanceof File ? fileSource(from) : await pathSource(from.path, from.envId);
    change(id, { size: source.size });
    const finish = (upload: string) => client.request<LibraryAdded>("library_add", { workspaceId, id: upload, size: source.size, name, ...(folder && { folder }) }, envId);
    const added = await uploadTo(source, envId, finish, (sent) => change(id, { sent }), stop.signal);
    arrived(id, workspaceId, `${envId} ${added.id}`, source.size);
  } catch (failure) {
    if (!stop.signal.aborted) change(id, { problem: failure instanceof Error && failure.name === "EnvDown" ? `${machineName(envId)} is off` : failureText(failure) });
  } finally {
    stops.delete(id);
    going--;
    next();
  }
}
