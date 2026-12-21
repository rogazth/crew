import { useEffect, useState } from "react";
import { centralNodes, onNodeStatus } from "../lib/api";
import { LOCAL, onConnected } from "../lib/client/registry";
import type { NodeStatus } from "../lib/protocol";
import { useIntegrations } from "../surfaces/settings/integrations/store";
import { useVault } from "../surfaces/settings/integrations/vault";
import { useEnvStates } from "./useEnvLinks";

/** The machines that use Central, as it sees them: none while it is off, or on a Crew from before it could say. */
export function useNodeStatuses(): NodeStatus[] {
  const { vaultEnv } = useVault();
  const [read, setRead] = useState<{ env: string; nodes: NodeStatus[] }>({ env: vaultEnv, nodes: [] });
  useEffect(() => {
    let gone = false;
    const load = () =>
      void centralNodes(vaultEnv).then(
        (nodes) => !gone && setRead({ env: vaultEnv, nodes }),
        () => !gone && setRead({ env: vaultEnv, nodes: [] }),
      );
    load();
    const off = [
      onNodeStatus((status, env) => {
        if (env !== vaultEnv) return;
        // One just revoked says it is off too, and is no machine of Central's any more: only the list tells.
        if (!status.online) return load();
        setRead((now) => ({ env, nodes: [...(now.env === env ? now.nodes : []).filter((n) => n.machineId !== status.machineId), status] }));
      }),
      onConnected((env) => env === vaultEnv && load()),
    ];
    return () => {
      gone = true;
      off.forEach((stop) => stop());
    };
  }, [vaultEnv]);
  return read.env === vaultEnv ? read.nodes : [];
}

/** What restarting this Mac's Crew stops, when it is Central for other machines; null when it isn't. */
export function useCentralHereLine(): string | null {
  // Following the connectors is what reads which machine is Central.
  useIntegrations();
  const { known, vaultEnv } = useVault();
  const several = useEnvStates().length > 1;
  return known && several && vaultEnv === LOCAL ? "This Mac is your Central: its sessions stop, and your accounts pause on every machine until it’s back." : null;
}
