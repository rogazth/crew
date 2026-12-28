import { create } from "zustand";
import { client } from "../lib/client";
import { subscribeLinks } from "../lib/client/registry";
import type { ProviderJob, ProviderStatus } from "../lib/protocol";
import { machineAnswers } from "./machineAnswers";

type Versions = {
  /** The provider CLIs of each machine, once it has said. */
  of: Readonly<Record<string, readonly ProviderStatus[]>>;
  /** The latest update of each, by machine and provider. */
  updates: Readonly<Record<string, ProviderJob>>;
};

export const useProviderVersions = create<Versions>()(() => ({ of: {}, updates: {} }));

export const updateKey = (envId: string, provider: string) => `${envId} ${provider}`;

const say = (envId: string, job: ProviderJob) => useProviderVersions.setState(({ updates }) => ({ updates: { ...updates, [updateKey(envId, job.provider)]: job } }));

async function read(envId: string, refresh: boolean) {
  try {
    const found = await client.request<ProviderStatus[]>("provider_status", { refresh }, envId);
    useProviderVersions.setState(({ of }) => ({ of: { ...of, [envId]: found } }));
  } catch {
    // What it said before stands: it may only be going.
  }
}

let listening = false;

/** Keeps a machine's provider versions current while its page is open. The answer ends it. */
export function watchProviderVersions(envId: string): () => void {
  if (!listening) {
    listening = true;
    client.on("provider-job", (payload, from) => {
      const job = payload as ProviderJob;
      if (job.action !== "update" && job.action !== "install") return;
      say(from, job);
      if (job.phase === "done") void read(from, true);
    });
  }
  let asked = false;
  const look = () => {
    const answers = machineAnswers(envId) === "yes";
    if (!answers) asked = false;
    else if (!asked) {
      asked = true;
      void read(envId, false);
      // One that was started before this page was opened.
      void client
        .request<ProviderJob[]>("provider_job_list", {}, envId)
        .then((jobs) => jobs.filter((job) => job.action === "update" && job.phase === "running").forEach((job) => say(envId, job)))
        .catch(() => {});
    }
  };
  look();
  return subscribeLinks(look);
}

export async function updateProvider(envId: string, provider: string) {
  try {
    say(envId, await client.request<ProviderJob>("provider_job_start", { provider, action: "update" }, envId));
  } catch (failure) {
    say(envId, { id: "", provider, action: "update", phase: "failed", error: failure instanceof Error ? failure.message : String(failure) } as ProviderJob);
  }
}
