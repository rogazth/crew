/// <reference types="vite/client" />
import type { RemoteEnv } from "./protocol";

/** The page compiled for the phone (scripts/phone-publish.mjs), served over the tailnet by scripts/phone-host.mjs. */
export const ON_PHONE: boolean = import.meta.env.VITE_PHONE === "1";

/** Its host carries each socket to a crewd and says the token itself: the page never has one. */
const NO_TOKEN = "-";

function socketTo(id: string): string {
  const url = new URL(`/__crew/ws/${id}`, window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}

/** The crewd of the Crew installed there. */
export const phoneDaemonInfo = async () => ({ url: socketTo("installed"), token: NO_TOKEN });

/** The other crewds its host reaches. All of them through it, as a page on HTTPS opens no plain socket. */
export const phoneMachines = {
  async list(): Promise<RemoteEnv[]> {
    const response = await fetch("/__crew/machines");
    if (!response.ok) throw new Error("The machines did not come");
    const list = (await response.json()) as { id: string; name: string }[];
    return list.map(({ id, name }) => ({ id, name, host: "localhost", port: 0, user: "", ssh: "" }));
  },
  token: async (): Promise<string> => NO_TOKEN,
  endpoint: async (id: string): Promise<string> => socketTo(id),
};
