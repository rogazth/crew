import { useEffect, useSyncExternalStore } from "react";
import { create } from "zustand";
import { useShallow } from "zustand/shallow";
import { client } from "../lib/client";
import { envOfSession, getLinks, LOCAL, onConnected, remotesRead, subscribeLinks } from "../lib/client/registry";
import { parseFaces, readFace, withFace, writeFace, type Face } from "../lib/botFace";
import { isInFront, onFront } from "./front";
import { machineAnswers } from "./machineAnswers";
import { persist } from "./persist";

/*
 * A bot's face is the bot's: it is kept on the bot's machine, so that every window draws the same one. What this computer
 * kept for a bot of another machine, from before that was so, is drawn while its own machine has none.
 */

type Faces = {
  /** What each machine has of its bots' faces, by bot; missing until it was read. */
  kept: Record<string, Record<string, string>>;
  /** Given here, and on their way to their machines. */
  given: Record<string, Face>;
};

const useFaces = create<Faces>()(() => ({ kept: {}, given: {} }));

/** The face each bot had when its machine last said, for a window that opens before it says again, or while it is off. */
const useLast = create<Record<string, Face>>()(persist(() => ({}), { name: "crew:faces", version: 2 }));

/** By what the machines have, as far as it is known. */
const drawnBy = ({ kept }: Faces, id: string): Face => readFace(id, kept[envOfSession(id)]?.[id] ?? kept[LOCAL]?.[id]);

/** Once all that says it was read. */
const saidOf = (state: Faces, id: string): Face | null => (state.kept[LOCAL] && state.kept[envOfSession(id)] ? drawnBy(state, id) : null);

/** Whether its machine is not going to say for now. Before the address book is read, no machine is known. */
const isMute = (id: string): boolean => remotesRead() && machineAnswers(envOfSession(id)) === "no";

/** A bot's face, or null while it is not known: one that is drawn does not turn into another. */
export const faceNow = (id: string): Face | null => {
  const state = useFaces.getState();
  return state.given[id] ?? saidOf(state, id) ?? useLast.getState()[id] ?? (isMute(id) && state.kept[LOCAL] ? drawnBy(state, id) : null);
};

export function useFace(id: string): Face | null {
  const given = useFaces((state) => state.given[id]);
  const said = useFaces(useShallow((state) => saidOf(state, id)));
  const last = useLast((state) => state[id]);
  const mute = useSyncExternalStore(subscribeLinks, () => isMute(id));
  const guess = useFaces(useShallow((state) => (mute && state.kept[LOCAL] ? drawnBy(state, id) : null)));
  useEffect(() => void (said && noteLast(id, said)), [id, said]);
  return given ?? said ?? last ?? guess;
}

export function noteLast(id: string, face: Face) {
  const last = useLast.getState()[id];
  if (!last || writeFace(last) !== writeFace(face)) useLast.setState({ [id]: face });
}

/** Those of these bots. */
export const facesOf = (ids: readonly string[]): Face[] => ids.flatMap((id) => faceNow(id) ?? []);

const KEY = "bot:faces";

const take = (envId: string, raw: string | null) => useFaces.setState(({ kept }) => ({ kept: { ...kept, [envId]: parseFaces(raw) } }));

const turns = new Map<string, Promise<void>>();
/** One thing at a time with each machine's faces: what is read is never from before what was written here. */
function inTurn(envId: string, work: () => Promise<void>): Promise<void> {
  const done = (turns.get(envId) ?? Promise.resolve()).then(work);
  turns.set(envId, done.catch(() => {}));
  return done;
}

const askFaces = (envId: string) => client.request<string | null>("state_get", { key: KEY }, envId);

/** Those about to be read. */
const due = new Set<string>();

/** What can't be read now is read when the machine is back, or the person is. */
function read(envId: string) {
  if (due.has(envId) || machineAnswers(envId) !== "yes") return;
  due.add(envId);
  void inTurn(envId, async () => {
    due.delete(envId);
    take(envId, await askFaces(envId));
  }).catch(() => {});
}

/** Gives a bot a face of its own: at once here, and kept on its machine with the others there are by then. */
export function giveFace(id: string, face: Face) {
  useFaces.setState(({ given }) => ({ given: { ...given, [id]: face } }));
  const envId = envOfSession(id);
  void inTurn(envId, async () => {
    const value = withFace(await askFaces(envId), id, face);
    await client.request<void>("state_set", { key: KEY, value }, envId);
    take(envId, value);
  })
    .catch(() => {})
    .then(() => {
      // Not over one given since. Refused, it is back to the one it had.
      const { [id]: held, ...given } = useFaces.getState().given;
      if (held === face) useFaces.setState({ given });
    });
}

export function startFaces() {
  read(LOCAL);
  onConnected(read);
  // Nothing says that another window gave one: whoever comes back to this one finds it.
  onFront(() => {
    if (isInFront()) for (const { id } of getLinks()) read(id);
  });
  // A conversation split off a terminal comes with the face the terminal showed.
  client.on("session-created", (_, envId) => read(envId));
}
