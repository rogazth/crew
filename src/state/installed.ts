import { useSyncExternalStore } from "react";
import { getLinks, subscribeLinks } from "../lib/client/registry";
import { PROVIDERS } from "../lib/models";

/** The providers that no machine has, once one of them has said what it has. As words, so that the same is the same. */
const missing = (): string => {
  const said = getLinks().flatMap(({ info }) => (info ? [info.installed] : []));
  return said.length === 0
    ? ""
    : PROVIDERS.filter(({ binary }) => !said.some((installed) => installed.includes(binary)))
        .map(({ id }) => id)
        .join(" ");
};

export const useMissingProviders = (): string[] => useSyncExternalStore(subscribeLinks, missing).split(" ");
