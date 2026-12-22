import { useCallback, useEffect, useRef, useState } from "react";
import * as api from "../lib/api";
import { LOCAL, centralOf, envsOf, expectDrop, linkOf, reconnect, refreshRemotes, setFocusEnv, wakeAll, workspaceOn } from "../lib/client/registry";
import { dispatchNotification } from "../lib/notifications";
import type { MachineRoute } from "../lib/browser/machines";
import { browserHost, remotesHost } from "../lib/host";
import { setOpenWorkspaceOn, setServerSignInOpener } from "../lib/remoteUi";
import { newSignInTab, newTerminalTab, onMachine } from "../lib/tabs";
import type { Tab, Workspace } from "../lib/types";
import type { useWorkspaces } from "./useWorkspaces";
import { remoteAliases, useEnvOf, useEnvStates } from "./useEnvLinks";
import type { RemoteUpdateState } from "../lib/remotes";

type Deps = {
  workspaces: ReturnType<typeof useWorkspaces>;
  active: Workspace | null;
  closePage: () => void;
  /** A tab in a workspace's main checkout, which need not be on screen yet. */
  openTabIn: (workspaceId: string, tab: Tab) => void;
};

/**
 * Everything the window does because work can run on other machines: "Open
 * terminal on machine", routing each machine's pages to its localhost, and the
 * new-workspace dialog, which asks for none.
 */
export function useEnvironments({ workspaces, active, closePage, openTabIn }: Deps) {
  const links = useEnvStates();
  /** The new-workspace dialog is open, asked for from this machine. */
  const [making, setMaking] = useState<string | null>(null);
  const { adopt, activate } = workspaces;

  const openWorkspace = useCallback(() => {
    closePage();
    setMaking(LOCAL);
  }, [closePage]);

  const closeMaking = useCallback(() => setMaking(null), []);

  const made = useCallback(
    (workspace: Workspace) => {
      setMaking(null);
      closePage();
      adopt(workspace);
    },
    [adopt, closePage],
  );

  /**
   * A terminal tab on the machine: in its Home workspace, or else in the
   * first workspace it has, or in a new one named after it.
   */
  const openTabOn = useCallback(
    async (envId: string, tab: Tab) => {
      const link = linkOf(envId);
      if (!link || link.status !== "online") throw new Error(`${link?.name ?? "That machine"} is not connected`);
      const has = workspaces.workspaces.filter((item) => envsOf(item.id).includes(envId));
      const here = has.filter((item) => workspaceOn(item.id, envId)?.path);
      const existing = here.find((item) => item.home) ?? here[0] ?? has[0];
      const workspace = existing ?? (await api.createNewWorkspace(link.name, [], envId));
      closePage();
      openTabIn(workspace.id, onMachine(tab, envId));
      if (existing) activate(existing.id);
      else adopt(workspace);
    },
    [activate, adopt, closePage, openTabIn, workspaces.workspaces],
  );

  /** A shell on the machine; `input` is typed into it once it is up. */
  const openTerminalOn = useCallback((envId: string, input?: string) => openTabOn(envId, newTerminalTab(null, input)), [openTabOn]);

  const onScreen = useEnvOf(active?.id ?? null);
  useEffect(() => setFocusEnv(onScreen), [onScreen]);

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
      // One that shares its list with this Mac has every workspace: none is made for it alone.
      const central = centralOf(envId);
      setMaking(central && central === centralOf(LOCAL) ? LOCAL : envId);
    });
    // A provider server's login runs on the machine whose CLI uses it.
    setServerSignInOpener((envId, { provider, server, command }) =>
      openTabOn(envId, newSignInTab(null, { envId, provider, server, command }, `Sign in to ${server}`)),
    );
    return () => {
      setOpenWorkspaceOn(null);
      setServerSignInOpener(null);
    };
  }, [closePage, openTabOn]);

  return { making, openWorkspace, closeMaking, made, openTerminalOn };
}
