import type { AgentAccount } from "./protocol";

export type SignInWay = "browser" | "key";

/** An account of the person's with a provider, on every machine that is signed in to it. */
export type ProviderAccount = {
  id: string;
  provider: string;
  /** Its email. Null: it is signed in to, and its provider says no more. */
  who: string | null;
  /** What they pay for, as the provider calls it. */
  plan: string | null;
  /** How it was signed in to, and is again. */
  way: SignInWay;
  /** What agents use where nothing else was chosen. */
  isDefault: boolean;
  /** It wants the person again: its session ended, or it was left from outside of Crew. */
  out: boolean;
  /** The workspaces that run on it. */
  workspaces: string[];
  /** It can be signed out of from here: some only have their own command for it. */
  signsOut: boolean;
};

/** An account as one machine has it. `was`: who was in it when last seen, for one that is out and no longer says. */
export type OnMachine = Pick<AgentAccount, "id" | "own" | "default" | "workspaces" | "status"> & { envId: string; provider: string; name: string | null; was: Was | null };
export type Was = { who: string; plan: string | null };
export type Seat = { envId: string; id: string; own: boolean; out: boolean };

const isIn = ({ status, own }: OnMachine) => status?.signedIn === true || (!own && status?.signedIn !== false);

/** The person's accounts, from what each machine says, their own first: the same one on two of them is one. */
export function accountsOf(said: readonly OnMachine[]): { account: ProviderAccount; seats: Seat[] }[] {
  const found = new Map<string, { account: ProviderAccount; seats: Seat[] }>();
  // The first machine that has any of a provider says which is the default.
  const leads = new Map<string, string>();
  for (const one of said) {
    const { envId, provider, own, was, status } = one;
    const out = !isIn(one);
    // A command nobody signed in to is no account.
    if (out && own && !was) continue;
    if (!leads.has(provider)) leads.set(provider, envId);
    const isDefault = one.default && leads.get(provider) === envId;
    const who = status?.email ?? was?.who ?? null;
    const plan = planSaid(status?.plan ?? was?.plan ?? null);
    // One email can have a plan of its own and a team's.
    const key = [provider, who?.toLowerCase() ?? (own ? "" : `${envId} ${one.id}`), who ? (plan ?? "") : ""].join(" ").trim();
    const held = found.get(key);
    const seat = { envId, id: one.id, own, out };
    if (held) {
      held.seats.push(seat);
      Object.assign(held.account, { isDefault: held.account.isDefault || isDefault, out: held.account.out || out, workspaces: [...new Set([...held.account.workspaces, ...one.workspaces])] });
    } else {
      const account: ProviderAccount = { id: key, provider, who: who ?? (own ? null : one.name), plan, way: "browser", isDefault, out, workspaces: [...one.workspaces], signsOut: provider === "claude" };
      found.set(key, { account, seats: [seat] });
    }
  }
  return [...found.values()].sort((a, b) => Number(b.account.isDefault) - Number(a.account.isDefault));
}

/** Providers say theirs as an id: "max", "prolite_plus". */
const planSaid = (plan: string | null) => plan && plan.charAt(0).toUpperCase() + plan.slice(1).replace(/_/g, " ");
