import { useSyncExternalStore } from "react";
import { getLinks, subscribeLinks } from "../lib/client/registry";
import { PROVIDERS } from "../lib/models";
import { useProviders } from "./providerAccounts";

/** The providers that no machine has, once one of them has said what it has. As words, so that the same is the same. */
const missing = (): string => {
  const said = getLinks().flatMap(({ info }) => (info ? [info.installed] : []));
  return said.length === 0
    ? ""
    : PROVIDERS.filter(({ binary }) => !said.some((installed) => installed.includes(binary)))
        .map(({ id }) => id)
        .join(" ");
};

export function useMissingProviders(): string[] {
  const said = useSyncExternalStore(subscribeLinks, missing);
  const looked = useProviders((state) => state.look?.missing);
  const installed = useProviders((state) => state.installed);
  return (looked ?? said.split(" ")).filter((id) => !installed.includes(id));
}
