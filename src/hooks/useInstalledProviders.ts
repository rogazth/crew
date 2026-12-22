import { useEffect, useState } from "react";
import * as api from "../lib/api";
import { focusEnv } from "../lib/client/registry";
import { PROVIDERS, loadListedModels, type ProviderDef } from "../lib/providers";

/** Each machine's, by its id: a CLI is installed on one machine at a time. */
const known = new Map<string, ProviderDef[]>();

/**
 * Providers whose CLI is on the user's PATH on `env`, or on the machine worked
 * on. Asks again whenever `refresh` changes, so a CLI installed mid-session
 * shows up without a restart, and its models with it. Until the first answer
 * every provider is offered: rows vanishing reads as broken, rows appearing
 * does not.
 */
export function useInstalledProviders(refresh?: unknown, env?: string): ProviderDef[] {
  const key = env ?? focusEnv();
  const [answer, setAnswer] = useState<{ key: string; list: ProviderDef[] } | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .installedBinaries(PROVIDERS.map((p) => p.binary), env)
      .then((found) => {
        const list = PROVIDERS.filter((p) => found.includes(p.binary));
        known.set(key, list);
        // Read a CLI's own model list as soon as it is known to be there,
        // not when a picker first opens on it.
        for (const provider of list) loadListedModels(provider.id, api.listedModels);
        if (!cancelled) setAnswer({ key, list });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [refresh, env, key]);

  return answer?.key === key ? answer.list : (known.get(key) ?? PROVIDERS);
}
