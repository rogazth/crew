import { client } from "../lib/client";
import { canSetUp, getLinks, linkOf, LOCAL, nodeOf, sharedList } from "../lib/client/registry";
import { remotesHost } from "../lib/host";
import type { VaultMinted, VaultStatus } from "../lib/protocol";
import { DEFAULT_PORT, isLoopback } from "../lib/remotes";
import { findKeeper } from "./connectors";
import { machineName } from "./machines";

/** Every path to a machine that is reached through ssh runs through this computer, so the others can't reach it, nor it them. */
export function isAlone(envId: string): boolean {
  const link = linkOf(envId);
  return envId !== LOCAL && (!link?.host || !link.port || isLoopback(link.host));
}

/** Where the other machines reach one. This computer, only on Tailscale. */
async function addressOf(envId: string): Promise<string | null> {
  if (envId !== LOCAL) return isAlone(envId) ? null : `${linkOf(envId)!.host}:${linkOf(envId)!.port}`;
  const net = await remotesHost()?.tailnet().catch(() => null);
  const ip = net?.devices.find(({ self }) => self)?.ip;
  // The port the others listen on is free on this one.
  const port = getLinks().find((link) => link.id !== LOCAL && link.port)?.port ?? DEFAULT_PORT;
  return ip ? `${ip}:${port}` : null;
}

const waitFor = async (done: () => boolean, ms: number): Promise<boolean> => {
  for (const until = Date.now() + ms; Date.now() < until; await new Promise((next) => setTimeout(next, 200))) if (done()) return true;
  return done();
};

/** Whether that machine is in the list of workspaces this one shares. */
export function isShared(envId: string): boolean {
  const node = nodeOf(envId);
  return node !== null && (sharedList()?.machines.some((machine) => machine.node === node) ?? false);
}

/** Lets a machine that was just added use this one's workspaces and connectors. Whether it has the workspaces. */
export async function shareWith(envId: string): Promise<boolean> {
  if (isAlone(envId) || !(await waitFor(() => linkOf(envId)?.status === "online", 15_000))) return false;
  if (isShared(envId)) return true;
  const { keeper, away } = await findKeeper(LOCAL);
  if (away !== null) return false;
  const theirs = await client.request<VaultStatus>("vault_status", {}, envId);
  // What it has of its own is not taken from it.
  if (theirs.holds && theirs.grants > 0) return false;
  const address = await addressOf(keeper);
  if (!address) return false;
  if (keeper === LOCAL) await client.request("vault_listen", { address }, LOCAL);
  const { token } = await client.request<VaultMinted>("vault_mint", { name: machineName(envId) }, keeper);
  await client.request("vault_join", { address, token, vaultName: machineName(keeper) }, envId);
  // An older Crew has the connectors, and a list of its own.
  return canSetUp(envId) && waitFor(() => isShared(envId), 20_000);
}

/** A machine that is taken out of Crew uses the accounts no more. */
export async function stopSharing(envId: string) {
  const name = linkOf(envId)?.name;
  const { keeper } = await findKeeper(LOCAL);
  if (!name || keeper === envId) return;
  const { machines } = await client.request<VaultStatus>("vault_status", {}, keeper);
  const mine = machines.filter((one) => one.name === name);
  // Two of one name can't be told apart, and one of them stays.
  if (mine.length === 1) await client.request("vault_revoke", { machineId: mine[0]!.id }, keeper);
}
