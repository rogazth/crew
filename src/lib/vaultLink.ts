// How a machine that uses another's vault stands with it, in a line for Settings › Machines.
import type { VaultStatus } from "./protocol";

/** A drop shorter than this reads as reconnecting, not as a machine that can't be reached. */
const RECONNECTING_MS = 20_000;
/** From this many drops in a day, the line says the connection is unsteady. */
const UNSTEADY_DROPS = 3;

/** Whether there is nothing to say about how a machine reaches the vault. */
export const linkWell = (status: VaultStatus) => status.online && !status.refused && status.dropsToday < UNSTEADY_DROPS;

/** Where a machine that uses another's vault stands with it. */
export function linkLine(status: VaultStatus, now = Date.now()): string {
  const vault = status.vaultName ?? "Central";
  if (status.refused && status.lastDrop === "copy") return `Another computer is using this machine’s connection to ${vault}. Connect it again.`;
  if (status.refused) return `${vault} no longer accepts this machine.`;
  if (!status.online) {
    const since = status.offlineSince;
    if (since !== null && now - since < RECONNECTING_MS) return `Reconnecting to ${vault}…`;
    const at = since === null ? "" : ` since ${new Date(since).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    return `Can’t reach ${vault}${at}`;
  }
  const unsteady = status.dropsToday >= UNSTEADY_DROPS ? `. The connection dropped ${status.dropsToday} times today` : "";
  return `Connected to ${vault}${unsteady}`;
}
