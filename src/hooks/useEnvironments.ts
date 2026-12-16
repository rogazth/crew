import { useCallback, useEffect, useRef, useState } from "react";
import * as api from "../lib/api";
import { LOCAL, envOf, expectDrop, linkOf, reconnect, refreshRemotes, setFocusEnv, wakeAll, type EnvLink } from "../lib/client/registry";
import { dispatchNotification } from "../lib/notifications";
import type { MachineRoute } from "../lib/browser/machines";
import { browserHost, remotesHost } from "../lib/host";
import { requestAddRemote, setOpenWorkspaceOn, setServerSignInOpener, setSettingsOpener } from "../lib/remoteUi";
import type { SettingsSectionId } from "../lib/settings";
import { newSignInTab, newTerminalTab } from "../lib/tabs";
import type { Tab, Workspace } from "../lib/types";
import type { useWorkspaces } from "./useWorkspaces";
import { remoteAliases, useEnvStates } from "./useEnvLinks";
import type { RemoteUpdateState } from "../lib/remotes";

type Deps = {
  workspaces: ReturnType<typeof useWorkspaces>;
  active: Workspace | null;
  closePage: () => void;
  openSettings: (section?: SettingsSectionId) => void;
  /** A tab in a workspace's main checkout, which need not be on screen yet. */
  openTabIn: (workspaceId: string, tab: Tab) => void;
};

/**
 * Everything the window does because a workspace can live on another machine:
 * ⌘O's machine picker, the rail's badge, "Open terminal on machine", and
 * routing each machine's pages to its localhost.
 */
export function useEnvironments({ workspaces, active, closePage, openSettings, openTabIn }: Deps) {
  const links = useEnvStates();
  /** Open, and the machine it starts on: null for the machine list. */
  const [picker, setPicker] = useState<{ start: string | null } | null>(null);
  const hasRemotes = links.some((link) => link.id !== LOCAL);
  const { create: pickLocalFolder, adopt, activate } = workspaces;

  // ⌘O: the native dialog while this Mac is the only machine, the picker once there is another.
  const openWorkspace = useCallback(() => {
    closePage();
    if (hasRemotes) setPicker({ start: null });
    else void pickLocalFolder();
  }, [closePage, hasRemotes, pickLocalFolder]);

  const closePicker = useCallback(() => setPicker(null), []);

  const openLocal = useCallback(() => {
    setPicker(null);
    void pickLocalFolder();
  }, [pickLocalFolder]);

  const addMachine = useCallback(() => {
    setPicker(null);
    requestAddRemote();
    openSettings("environments");
  }, [openSettings]);

  /** Opens `path` on `envId`, or goes to the workspace already open there. */
  const openOn = useCallback(
    async (envId: string, path: string, name: string) => {
      const existing = workspaces.workspaces.find((item) => item.path === path && envOf(item.id) === envId);
      const workspace = existing ?? (await api.createWorkspace(name, path, envId));
      setPicker(null);
      closePage();
      if (existing) activate(existing.id);
      else adopt(workspace);
    },
    [activate, adopt, closePage, workspaces.workspaces],
  );

  /**
   * A terminal tab on the machine: in the workspace on its home, or else in
   * the first workspace it has, or in a new one on its home.
   */
  const openTabOn = useCallback(
    async (envId: string, tab: Tab) => {
      const link = linkOf(envId);
      const home = link?.home;
      if (!link || link.status !== "online" || !home) throw new Error(`${link?.name ?? "That machine"} is not connected`);
      const here = workspaces.workspaces.filter((item) => envOf(item.id) === envId);
      const existing = here.find((item) => item.path === home) ?? here[0];
      const workspace = existing ?? (await api.createWorkspace(link.name, home, envId));
      closePage();
      openTabIn(workspace.id, tab);
      if (existing) activate(existing.id);
      else adopt(workspace);
    },
    [activate, adopt, closePage, openTabIn, workspaces.workspaces],
  );

  /** A shell on the machine; `input` is typed into it once it is up. */
  const openTerminalOn = useCallback((envId: string, input?: string) => openTabOn(envId, newTerminalTab(null, input)), [openTabOn]);

  useEffect(() => {
    setFocusEnv(active ? envOf(active.id) : LOCAL);
  }, [active]);

  // Every page reaches each machine's localhost at its alias; main hears only when that changes.
  const routed = useRef("");
  useEffect(() => {
    const aliases = remoteAliases(links);
    const machines: MachineRoute[] = links.flatMap((link) => {
      const alias = aliases.get(link.id);
      if (!alias) return [];
      return [{ alias, envId: link.id, socksPort: link.socksPort }];
    });
    const key = JSON.stringify(machines);
    if (key === routed.current) return;
    routed.current = key;
    void browserHost()?.setMachines?.(machines);
  }, [links]);

  useEffect(() => {
    const host = remotesHost();
    if (!host) return;
    return host.onWake(wakeAll);
  }, []);

  // An update main runs on its own (or that waited for the sessions) restarts
  // its crewd: that drop is expected while it is "updating".
  useEffect(() => {
    const host = remotesHost();
    if (!host) return;
    const holds = new Map<string, () => void>();
    const take = (states: Record<string, RemoteUpdateState>) => {
      for (const [id, release] of holds) {
        if (states[id]?.state === "updating") continue;
        release();
        holds.delete(id);
      }
      for (const [id, state] of Object.entries(states)) {
        if (state.state === "updating" && !holds.has(id)) holds.set(id, expectDrop(id, "update"));
      }
    };
    // A first read that lands after a broadcast is older than it.
    let heard = false;
    void host.updateStates().then(
      (states) => {
        if (!heard) take(states);
      },
      () => {},
    );
    const off = host.onUpdateStates((states) => {
      heard = true;
      take(states);
    });
    return () => {
      off();
      for (const release of holds.values()) release();
    };
  }, []);

  // An update main ran on its own (or that waited for the sessions): the link
  // comes back on the new crewd, and the user hears how it went.
  useEffect(() => {
    const host = remotesHost();
    if (!host) return;
    return host.onAutoUpdated((result) => {
      if (result.ok) {
        void refreshRemotes().then(() => reconnect(result.id));
      }
      void dispatchNotification({
        source: "connection",
        title: result.name,
        body: result.ok
          ? `Updated to ${result.version}${result.message ? `. ${result.message}` : ""}`
          : `Could not update to ${result.version}: ${result.message ?? "unknown error"}`,
        key: `${result.id}:update`,
      });
    });
  }, []);

  useEffect(() => {
    setOpenWorkspaceOn((envId) => {
      closePage();
      setPicker({ start: envId });
    });
    setSettingsOpener(openSettings);
    // A provider server's login runs on the machine whose CLI uses it.
    setServerSignInOpener((envId, { provider, server, command }) =>
      openTabOn(envId, newSignInTab(null, { envId, provider, server, command }, `Sign in to ${server}`)),
    );
    return () => {
      setOpenWorkspaceOn(null);
      setSettingsOpener(null);
      setServerSignInOpener(null);
    };
  }, [closePage, openSettings, openTabOn]);

  /** The machine a workspace lives on, for the rail's badge. Null on this Mac. */
  const remoteOf = useCallback(
    (workspace: Workspace): EnvLink | null => {
      const env = envOf(workspace.id);
      if (env === LOCAL) return null;
      return links.find((item) => item.id === env) ?? null;
    },
    [links],
  );

  return { links, picker, openWorkspace, closePicker, openLocal, addMachine, openOn, openTerminalOn, remoteOf };
}
