import { create } from "zustand";
import { envsOf, onConnected, subscribeLinks } from "../lib/client/registry";
import { reloader, type Reloader } from "../lib/reloader";
import { machineAnswers } from "./machineAnswers";

type Kept = { id: string; envId: string };

/** What a machine has of a workspace's list. `off`: it does not answer now, and what it had stays. */
export type MachineList = { envId: string; state: "loading" | "ready" | "failed" | "off"; ids: string[] };

type Lists<Row> = {
  /** A card draws from its own entry, so one that changes draws alone. */
  rows: Record<string, Row>;
  /** By workspace, in the order its machines come; missing until it is looked at. */
  lists: Record<string, MachineList[]>;
};

type Change<Row> = { put: Row } | { drop: string };

type Source<Row> = {
  workspaceId: string;
  list: MachineList;
  /** None while the machine is off. */
  reader: Reloader | null;
  /** What was said since the list was asked for: the answer may be from before, so it goes on top. Null when none is on its way. */
  since: Change<Row>[] | null;
  /** Nothing was missed since its last answer. */
  current: boolean;
};

/**
 * The things of one kind a workspace has, read from each machine it is on and kept current: its routines, its services.
 * `told`: crewd says each change of one, so a list that is here is not asked for again when it is looked at.
 */
export function machineLists<Row extends Kept>(read: (workspaceId: string, envId: string) => Promise<Row[]>, { told = false } = {}) {
  const use = create<Lists<Row>>()(() => ({ rows: {}, lists: {} }));
  const sources = new Map<string, Source<Row>>();
  const keyOf = (workspaceId: string, envId: string) => `${envId}\0${workspaceId}`;

  /** Says what the workspace's machines have now, keeping whatever is as it was. */
  function commit(workspaceId: string, changes: readonly Change<Row>[] = []) {
    use.setState((held) => {
      const rows = changes.length > 0 ? { ...held.rows } : held.rows;
      let changed = false;
      for (const change of changes) {
        if ("drop" in change) {
          changed = delete rows[change.drop] || changed;
        } else if (JSON.stringify(rows[change.put.id]) !== JSON.stringify(change.put)) {
          rows[change.put.id] = change.put;
          changed = true;
        }
      }
      const now = envsOf(workspaceId).flatMap((envId) => sources.get(keyOf(workspaceId, envId))?.list ?? []);
      const was = held.lists[workspaceId];
      const same = was?.length === now.length && was.every((list, at) => list === now[at]);
      if (!changed && same) return held;
      return { ...(changed && { rows }), ...(!same && { lists: { ...held.lists, [workspaceId]: now } }) };
    });
  }

  function put(source: Source<Row>, change: Partial<MachineList>) {
    const { list } = source;
    const ids = change.ids?.join() === list.ids.join() ? list.ids : (change.ids ?? list.ids);
    const state = change.state ?? list.state;
    if (ids !== list.ids || state !== list.state) source.list = { ...list, ids, state };
  }

  function land(source: Source<Row>, answer: readonly Row[]) {
    const rows = new Map(answer.map((row) => [row.id, row]));
    for (const change of source.since ?? []) {
      if ("drop" in change) rows.delete(change.drop);
      else rows.set(change.put.id, change.put);
    }
    source.since = null;
    source.current = true;
    const gone = source.list.ids.filter((id) => !rows.has(id));
    put(source, { state: "ready", ids: [...rows.keys()] });
    commit(source.workspaceId, [...gone.map((id) => ({ drop: id })), ...[...rows.values()].map((row) => ({ put: row }))]);
  }

  function start(source: Source<Row>) {
    const { workspaceId } = source;
    source.reader = reloader(
      () => {
        source.since = [];
        return read(workspaceId, source.list.envId);
      },
      {
        loaded: (rows) => land(source, rows),
        // It is asked for again by itself; what was there stays.
        failed: (everLoaded) => {
          source.since = null;
          if (everLoaded) return;
          put(source, { state: "failed" });
          commit(workspaceId);
        },
      },
    );
    source.reader.load();
  }

  const followed = new Set<string>();
  /** How many show each workspace's list now. */
  const shown = new Map<string, number>();

  /** A machine that is back is asked for the lists somebody looks at. */
  function follow(workspaceId: string, looked = shown.has(workspaceId)) {
    const envs = envsOf(workspaceId);
    const gone: string[] = [];
    for (const [key, source] of sources) {
      if (source.workspaceId !== workspaceId || envs.includes(source.list.envId)) continue;
      source.reader?.stop();
      sources.delete(key);
      gone.push(...source.list.ids);
    }
    for (const envId of envs) {
      const key = keyOf(workspaceId, envId);
      const source = sources.get(key) ?? { workspaceId, list: { envId, state: "loading", ids: [] }, reader: null, since: null, current: false };
      sources.set(key, source);
      const now = machineAnswers(envId);
      if (now === "yes") {
        if (source.reader) continue;
        if (source.list.state === "off") put(source, { state: source.list.ids.length ? "ready" : "loading" });
        if (looked) start(source);
      } else {
        source.reader?.stop();
        source.reader = null;
        source.since = null;
        source.current = false;
        put(source, { state: now === "no" ? "off" : source.list.ids.length ? "off" : "loading" });
      }
    }
    // Their rows go with them, unless another list has them: one that comes back is new, and what became of it meanwhile is no news.
    const kept = new Set([...sources.values()].flatMap(({ list }) => list.ids));
    commit(workspaceId, gone.filter((id) => !kept.has(id)).map((id) => ({ drop: id })));
  }

  /** Something of them was missed: those on screen are read again now, and the others when they are next looked at. */
  function reload(envId?: string, workspaceId?: string) {
    for (const source of sources.values()) {
      if ((envId && source.list.envId !== envId) || (workspaceId && source.workspaceId !== workspaceId)) continue;
      source.current = false;
      if (shown.has(source.workspaceId)) source.reader?.load();
    }
  }

  /** Reads a workspace's list, unless what is here is what there is or its answer is on its way, and follows it from then on. */
  function look(workspaceId: string) {
    if (followed.size === 0) {
      onConnected((envId) => reload(envId));
      subscribeLinks(() => followed.forEach((id) => follow(id)));
    }
    followed.add(workspaceId);
    follow(workspaceId, true);
    for (const source of sources.values()) if (source.workspaceId === workspaceId && !source.since && !(told && source.current)) source.reader?.load();
  }

  /** Keeps a workspace's list current while it is on screen. The answer ends it. */
  function watch(workspaceId: string): () => void {
    shown.set(workspaceId, (shown.get(workspaceId) ?? 0) + 1);
    look(workspaceId);
    return () => {
      const left = shown.get(workspaceId)! - 1;
      if (left > 0) shown.set(workspaceId, left);
      else shown.delete(workspaceId);
    };
  }

  /** Says one is new, or is as it is now. */
  function hear(workspaceId: string, row: Row) {
    const source = sources.get(keyOf(workspaceId, row.envId));
    if (!source) return;
    source.since?.push({ put: row });
    if (!source.list.ids.includes(row.id)) put(source, { ids: [...source.list.ids, row.id] });
    commit(workspaceId, [{ put: row }]);
  }

  function drop(id: string) {
    for (const source of sources.values()) {
      // Also one it has not listed yet: the list on its way may still name it.
      source.since?.push({ drop: id });
      if (!source.list.ids.includes(id)) continue;
      put(source, { ids: source.list.ids.filter((held) => held !== id) });
      commit(source.workspaceId, [{ drop: id }]);
    }
  }

  return { use, look, watch, reload, hear, drop };
}

/** How a workspace's list stands over all its machines. `list`: there is something to show, whatever the rest is doing. */
export function standingOfList(machines: readonly MachineList[] | undefined): "loading" | "list" | "failed" | "off" | "empty" {
  if (machines?.some(({ ids }) => ids.length > 0)) return "list";
  if (!machines || machines.some(({ state }) => state === "loading")) return "loading";
  if (machines.some(({ state }) => state === "failed")) return "failed";
  return machines.length > 0 && machines.every(({ state }) => state === "off") ? "off" : "empty";
}

export const isOffIn = (machines: readonly MachineList[] | undefined, envId: string): boolean =>
  machines?.some((machine) => machine.envId === envId && machine.state === "off") ?? false;
