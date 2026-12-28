import { accountsIn, standingOf, wanting, whoOf, type Entry } from "../../../lib/connectorEntries";
import type { ConnectorAccount } from "../../../lib/protocol";
import type { Flow } from "../../../state/connecting";
import { linkOf } from "../../../lib/client/registry";
import { machineName } from "../../../state/machines";

/** How it goes, in a line. */
export const FLOW_WORDS: Record<Flow["stage"], string> = {
  opening: "Opening its page",
  waiting: "Finish in your browser",
  landing: "Connecting",
  key: "Asks for a key",
  failed: "Could not connect",
};

const waitsFor = ({ waitingOn, waitingFor }: ConnectorAccount) => `Waiting for ${waitingOn && linkOf(waitingOn) ? machineName(waitingOn) : (waitingFor ?? "another machine")}`;

/** What is wrong with an account, if something is. */
export function wrongWith(account: ConnectorAccount): string | null {
  const standing = standingOf(account);
  if (standing === "waits") return waitsFor(account);
  if (standing === "out") return "Signed out";
  return standing === "failed" ? "Not answering" : null;
}

/** What a connector's line says: what it is for, and once it is connected, who it is signed in as. */
export function lineOf(entry: Entry): string {
  const accounts = accountsIn(entry.connector);
  if (accounts.length === 0) return entry.about || entry.address;
  const worst = wanting(entry.connector) ?? (accounts.length === 1 ? accounts[0]! : null);
  const wrong = worst && wrongWith(worst);
  if (wrong) return accounts.length > 1 ? `${wrong}, ${whoOf(worst)}` : wrong;
  return accounts.length === 1 ? whoOf(accounts[0]!) : `${accounts.length} accounts`;
}

/** The workspaces an account is for. Those this window does not know are not counted. */
export function placesSaid(workspaces: string[] | null, known: readonly { id: string; name: string }[]): string {
  if (workspaces === null) return "All workspaces";
  const named = known.filter(({ id }) => workspaces.includes(id));
  return named.length === 0 ? "No workspace" : named.length === 1 ? named[0]!.name : `${named.length} workspaces`;
}

/** Whether a workspace uses it. */
export const isIn = ({ workspaces }: Pick<ConnectorAccount, "workspaces">, workspaceId: string): boolean => workspaces === null || workspaces.includes(workspaceId);

/** What stays of an account that is taken out of a workspace. */
export function staysOf({ workspaces }: Pick<ConnectorAccount, "workspaces">, workspaceId: string, known: readonly { id: string }[]): string {
  const others = known.some(({ id }) => id !== workspaceId && isIn({ workspaces }, id));
  const stays = others ? "Your other workspaces keep it." : workspaces === null ? "It stays connected." : "It stays connected, and no workspace uses it.";
  // It is for each workspace by its name from then on: there is no way to say all but one.
  return workspaces === null ? `${stays} Workspaces you make later won’t have it by themselves.` : stays;
}
