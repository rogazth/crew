import { create } from "zustand";
import { client } from "../lib/client";
import { getLinks, subscribeLinks } from "../lib/client/registry";
import { PRETENDS } from "../lib/pretend";
import type { UsageSnapshot } from "../lib/protocol";
import { machineAnswers } from "./machineAnswers";

/** What each machine last read of plans and counted of tokens. */
export const useProviderUse = create<Record<string, UsageSnapshot>>()(() => ({}));

const asked = new Set<string>();
let hears = false;

function look() {
  for (const { id } of getLinks()) {
    if (machineAnswers(id) !== "yes") asked.delete(id);
    else if (!asked.has(id)) {
      asked.add(id);
      void client.request<UsageSnapshot>("usage_read", {}, id).then(
        (snapshot) => useProviderUse.setState({ [id]: snapshot }),
        () => asked.delete(id),
      );
    }
  }
}

/** Keeps what every machine read current while a page shows it. The answer ends it. */
export function watchProviderUse(): () => void {
  if (!hears) {
    hears = true;
    client.on("usage-changed", (payload, envId) => useProviderUse.setState({ [envId]: payload as UsageSnapshot }));
    if (PRETENDS) void import("./providerUse.pretend").then(({ begin }) => begin(useProviderUse));
  }
  asked.clear();
  look();
  return subscribeLinks(look);
}
