import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as api from "../lib/api";
import { publishWorkspaces } from "../lib/placeStore";
import { client } from "../lib/client";
import { homeEnvOf, newIdOf, onWorkspacesChanged, workspaceOn } from "../lib/client/registry";
import { useEnvOf } from "./useEnvLinks";
import type { Workspace } from "../lib/types";
import { reloader, type Reloader } from "../lib/reloader";
import { showFailure } from "../lib/failure";
import { activeAfter, named, resolveActive } from "../lib/workspaces";
import { trace } from "../lib/trace";

export function useWorkspaces() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  // As they stand now, for what lands after an await: the render it started in may be long gone.
  const latest = useRef<Workspace[]>([]);
  const current = useRef<string | null>(null);
  const put = useCallback((change: (prev: Workspace[]) => Workspace[]) => {
    latest.current = change(latest.current);
    setWorkspaces(latest.current);
  }, []);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // The first workspace is the one the window starts on; every one after it is a switch.
  const shown = useRef<string | null>(null);
  useEffect(() => {
    if (shown.current !== null && activeId !== shown.current) trace.info("workspace.switch", { workspace: activeId, from: shown.current });
    shown.current = activeId ?? shown.current;
  }, [activeId]);

  // The list and the workspace to start on land together: a list on its own would show another one first.
  const started = useRef<Promise<unknown> | null>(null);
  useEffect(() => {
    let cancelled = false;
    // Home is made before the first list, so a fresh install lands in it. A
    // daemon that cannot make it still shows the projects.
    started.current = api
      .homeWorkspace()
      .catch(() => null)
      .then(() =>
        Promise.all([api.listWorkspaces(), api.getActiveWorkspace()]),
      )
      .then(([list, active]) => {
        if (cancelled) return;
        put(() => list);
        current.current = resolveActive(list, active)?.id ?? null;
        setActiveId(current.current);
      })
      .catch((e) => !cancelled && setError(String(e)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [put]);

  useEffect(() => {
    if (!loading) publishWorkspaces(workspaces);
  }, [loading, workspaces]);

  const activate = useCallback((id: string | null) => {
    current.current = id;
    setActiveId(id);
    void api.setActiveWorkspace(id);
  }, []);

  // A machine that was off or slow at launch answers later; its workspaces join the rail then.
  // A workspace changes behind the window too: another window renames it, a copy finishes. A folder it links to goes and
  // comes back with nobody saying so (a disk, plugged in while the window was behind): the list looks at it when asked.
  const list = useRef<Reloader | null>(null);
  useEffect(() => {
    const reads = reloader(api.listWorkspaces, {
      loaded: (rows) => {
        put(() => rows);
        // The one on screen took the id every machine knows it by.
        const was = current.current;
        const now = was !== null && !rows.some((row) => row.id === was) ? newIdOf(was) : null;
        if (now && rows.some((row) => row.id === now)) activate(now);
      },
      failed: () => {},
    });
    list.current = reads;
    const heard = () => void started.current?.then(reads.load);
    const offMachines = onWorkspacesChanged(heard);
    const offOne = client.on("workspace-changed", heard);
    window.addEventListener("focus", heard);
    return () => {
      offMachines();
      offOne();
      window.removeEventListener("focus", heard);
      reads.stop();
    };
  }, [activate, put]);

  const adopt = useCallback(
    (workspace: Workspace) => {
      put((prev) => (prev.some((item) => item.id === workspace.id) ? prev : [...prev, workspace]));
      activate(workspace.id);
    },
    [activate, put],
  );

  /** Shown at once; a refusal puts the old name back and says why. */
  const rename = useCallback(
    async (id: string, name: string) => {
      const before = latest.current.find((w) => w.id === id)?.name;
      put((prev) => named(prev, id, name));
      try {
        await api.renameWorkspace(id, name);
      } catch (failure) {
        if (before !== undefined) put((prev) => named(prev, id, before, name));
        showFailure("Could not rename the workspace", failure);
      }
      // A list asked for before the answer may still carry the other name.
      list.current?.load();
    },
    [put],
  );

  // Home stands apart from the projects: first on the rail, never reordered or removed.
  const home = useMemo(() => workspaces.find((w) => w.home) ?? null, [workspaces]);
  const projects = useMemo(() => workspaces.filter((w) => !w.home), [workspaces]);

  const remove = useCallback(
    async (id: string) => {
      await api.deleteWorkspace(id);
      put((prev) => prev.filter((w) => w.id !== id));
      if (id === current.current) activate(activeAfter(latest.current, id));
      list.current?.load();
    },
    [activate, put],
  );

  // Keyboard switching walks the rail top to bottom, home first, and wraps, like tab cycling.
  const step = useCallback(
    (delta: number) => {
      const order = home ? [home, ...projects] : projects;
      const index = order.findIndex((w) => w.id === activeId);
      const count = order.length;
      if (count < 2) return;
      const next = order[(((index === -1 ? 0 : index) + delta) % count + count) % count];
      if (next) activate(next.id);
    },
    [activate, activeId, home, projects],
  );

  /** ⌘1‥9: the projects, counted from the first under home. */
  const activateAt = useCallback(
    (index: number) => {
      const target = projects[index];
      if (target && target.id !== activeId) activate(target.id);
    },
    [activate, activeId, projects],
  );

  const activateHome = useCallback(() => {
    if (home && home.id !== activeId) activate(home.id);
  }, [activate, activeId, home]);

  // The latest drag: only its refusal puts the order back.
  const drags = useRef(0);

  /** `ids` are the projects in their new order; home keeps its place. */
  const reorder = useCallback((ids: string[]) => {
    const before = latest.current.map((workspace) => workspace.id);
    put((prev) => {
      const map = new Map(prev.map((workspace) => [workspace.id, workspace]));
      const next = [
        ...prev.filter((workspace) => workspace.home),
        ...ids
          .map((id) => map.get(id))
          .filter((workspace): workspace is Workspace => workspace !== undefined && !workspace.home),
      ];
      return next.length === prev.length ? next : prev;
    });
    const drag = ++drags.current;
    api.reorderWorkspaces(ids).catch((failure: unknown) => {
      showFailure("Could not save the new order", failure);
      if (drag !== drags.current) return;
      // One made since has no place in the old order: it stays at the end.
      const at = (workspace: Workspace) => (before.includes(workspace.id) ? before.indexOf(workspace.id) : before.length);
      put((prev) => [...prev].sort((a, b) => at(a) - at(b)));
      // The rail's order may have been written before the refusal: the read says which one holds.
      list.current?.load();
    });
  }, [put]);

  // The list has each workspace as it is on its usual machine; the one on screen is as it is where it's worked on now.
  const row = resolveActive(workspaces, activeId);
  const envId = useEnvOf(row?.id ?? null);
  const active = useMemo(() => {
    if (!row || envId === homeEnvOf(row.id)) return row;
    const there = workspaceOn(row.id, envId);
    return there ? { ...there, name: row.name } : row;
  }, [row, envId]);
  return {
    workspaces,
    home,
    projects,
    active,
    loading,
    error,
    activate,
    activateAt,
    activateHome,
    step,
    adopt,
    rename,
    remove,
    reorder,
  };
}
