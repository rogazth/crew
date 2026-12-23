// The vault between machines, as the window runs it (plan
// docs/plans/2026-10-23-integrations.md, phase 3). One machine holds the
// sign-ins; the window, which reaches every machine, joins the others to it:
// it asks the vault for a token for each and hands it over. Changing the vault
// takes the accounts along (docs/proposals/workspaces-multi-entorno.md, 3.9): the
// old one seals them to a key of the new one and stops using them, the window
// carries the box without being able to open it, and the old one deletes its own
// once the new one has them. An old vault that is off brings them when it is back.
// Then every other machine joins the new one.
import { useSyncExternalStore } from "react";
import {
  getVaultEnv,
  setVaultEnv,
  stateGet,
  stateSet,
  vaultConfig,
  vaultJoin,
  vaultListen,
  vaultMint,
  vaultMoveAbort,
  vaultMoveDone,
  vaultMoveForget,
  vaultMoveLand,
  vaultMoveOpen,
  vaultMoveSeal,
  vaultMoveSettle,
  vaultMoveWait,
  vaultRetire,
  vaultRevoke,
  vaultStart,
  vaultStatus,
} from "../../../lib/api";
import { getLinks, remotesLoaded, remotesRead, subscribeLinks, type EnvLink } from "../../../lib/client/registry";
import { LOCAL } from "../../../lib/client/route";
import { remotesHost } from "../../../lib/host";
import type { ConnectorAccount, VaultStatus } from "../../../lib/protocol";
import { DEFAULT_PORT, isLoopback } from "../../../lib/remotes";

/** This Mac's preference: the machine that is the vault. */
export const VAULT_STATE = "integrations:vault";
/** This Mac's list of old vaults that still have accounts to let go of: each does when it comes back. */
const RETIRE_STATE = "integrations:vault-retire";
/** The move under way, kept before the accounts leave: a window closed half way finishes it at its next start. */
const MOVE_STATE = "integrations:vault-move";

type Retiring = {
  id: string;
  /** The new vault has its accounts: this proves it, and the old one deletes them. */
  receipt?: string | undefined;
  /** The key of a move that ended with nothing landed, which it doesn't know yet. */
  spent?: string | undefined;
};

type Move = {
  key: string;
  from: string;
  to: string;
  /** What they were called then, for once they aren't in Crew any more. */
  fromName: string;
  toName: string;
  /** The old vault was off when it was replaced, and is back with the accounts on hold. */
  late: boolean;
  /** The new vault said they didn't land: only the old one is left to tell. */
  spent?: boolean | undefined;
};

/** `none` where nothing was kept. One that couldn't be read throws: it may hold a move. */
async function readState<T>(key: string, none: T): Promise<T> {
  const kept = await stateGet(key);
  try {
    return kept ? (JSON.parse(kept) as T) : none;
  } catch {
    return none;
  }
}

async function toRetire(): Promise<Retiring[]> {
  const list = await readState<unknown>(RETIRE_STATE, []);
  if (!Array.isArray(list)) return [];
  // Before the accounts moved, the list held ids alone.
  return list.flatMap((entry: string | Retiring) => (typeof entry === "string" ? { id: entry } : entry?.id ? entry : []));
}

/** Keeps `entry` in place of what the list had of that machine. */
async function retire(entry: Retiring) {
  const rest = (await toRetire()).filter((r) => r.id !== entry.id);
  await stateSet(RETIRE_STATE, JSON.stringify([...rest, entry]));
}

async function retired(id: string) {
  const list = await toRetire();
  if (list.some((r) => r.id === id)) await stateSet(RETIRE_STATE, JSON.stringify(list.filter((r) => r.id !== id)));
}

async function keepMove(move: Move | null) {
  await stateSet(MOVE_STATE, JSON.stringify(move));
  // One that comes late stops no one: the new vault already works without it.
  set({ unfinished: move && !move.late ? move : null });
}

export type Machine = {
  envId: string;
  name: string;
  online: boolean;
  /** Where the other machines reach it; null when they can't (reached over ssh, or this Mac off the tailnet). */
  address: string | null;
  status: VaultStatus | null;
};

type State = {
  /** Which machine is the vault has been read: until then `vaultEnv` is a guess. */
  known: boolean;
  vaultEnv: string;
  machines: Machine[];
  busy: string | null;
  error: string | null;
  /** A change of vault that hasn't ended: the old one's accounts are paused until it does. */
  unfinished: Move | null;
};

let state: State = { known: false, vaultEnv: LOCAL, machines: [], busy: null, error: null, unfinished: null };
const listeners = new Set<() => void>();
const set = (next: Partial<State>) => {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
};

export function useVault(): State {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const nameOf = (link: EnvLink) => (link.id === LOCAL ? "this Mac" : link.name);
export const machineName = (envId: string, then = envId) => {
  const link = getLinks().find((l) => l.id === envId);
  return link ? nameOf(link) : then;
};

/** What the machine an account waits for is called: now, or when it was replaced if it isn't in Crew any more. */
export const waitedFor = (account: Pick<ConnectorAccount, "waitingOn" | "waitingFor">): string | null =>
  account.waitingOn ? machineName(account.waitingOn, account.waitingFor) : null;

/** This Mac's tailnet address, where the machines reach it when it is the vault. */
async function macAddress(): Promise<string | null> {
  const net = await remotesHost()
    ?.tailnet()
    .catch(() => null);
  const ip = net?.devices.find((d) => d.self)?.ip;
  // The port the build's remotes listen on: free on this Mac, which runs no `crewd serve`.
  const port = getLinks().find((l) => l.id !== LOCAL && l.port)?.port ?? DEFAULT_PORT;
  return ip ? `${ip}:${port}` : null;
}

/**
 * Whether the other machines reach it without this Mac: on the tailnet. One reached over ssh, through this Mac's
 * tunnel, is left out of the vault: every path to it runs through this Mac, which is what moving the vault is to
 * spare. It still works as a machine; its sessions get no connectors of Crew's.
 */
const direct = (link: EnvLink) => link.id === LOCAL || (!!link.host && !!link.port && !isLoopback(link.host));

/** A machine reached over ssh, which shares no connectors. */
export function needsTailscale(envId: string): boolean {
  const link = getLinks().find((l) => l.id === envId);
  return !!link && !direct(link);
}

async function addressOf(link: EnvLink): Promise<string | null> {
  if (link.id === LOCAL) return macAddress();
  return direct(link) ? `${link.host}:${link.port}` : null;
}

/** Each machine's place: reads every daemon the window reaches. */
export async function refreshVault(): Promise<void> {
  const links = getLinks();
  const machines = await Promise.all(
    links.map(async (link): Promise<Machine> => {
      const online = link.id === LOCAL || link.status === "online";
      const status = online ? await vaultStatus(link.id).catch(() => null) : null;
      return { envId: link.id, name: nameOf(link), online, address: await addressOf(link), status };
    }),
  );
  set({ machines });
}

/** What `loadVault` found wasn't the whole of it: a read failed, and it is asked again before anything is done with it. */
let unsure = false;

/**
 * The vault this Mac remembers; a machine that was removed gives it back to this Mac.
 * Read once the address book is: before that the links hold this Mac alone, and a
 * vault elsewhere would look removed, sending every sign-in to this Mac. While the
 * address book can't be read, the vault is the one remembered, reachable or not.
 */
export async function loadVault(): Promise<string> {
  let failed = false;
  const unread = () => {
    failed = true;
    return null;
  };
  const [kept] = await Promise.all([stateGet(VAULT_STATE).catch(unread), remotesLoaded()]);
  const read = remotesRead();
  const env = kept && (!read || kept === LOCAL || getLinks().some((l) => l.id === kept)) ? kept : LOCAL;
  setVaultEnv(env);
  const move = await readState<Move | null>(MOVE_STATE, null).catch(unread);
  unsure = failed || !read;
  set({ known: true, vaultEnv: env, unfinished: move && !move.late ? move : null });
  return env;
}

/** Joins `member` to the vault: a token minted for it, handed over. Its old tokens are revoked. */
async function join(member: EnvLink, vault: EnvLink, vaultAddress: string) {
  const old = await vaultStatus(vault.id).catch(() => null);
  for (const machine of old?.machines.filter((m) => m.name === nameOf(member)) ?? []) await vaultRevoke(vault.id, machine.id);
  const minted = await vaultMint(vault.id, nameOf(member));
  await vaultJoin(member.id, { address: vaultAddress, token: minted.token, vaultName: nameOf(vault) });
}

/* ── The accounts, from one vault to the next ──────────────────────────── */

/** Told that the vault is another machine now, so the connectors are read from there. */
let onMove = () => {};

const linkOf = (id: string) => getLinks().find((l) => l.id === id);
const isOn = (link: EnvLink) => link.id === LOCAL || link.status === "online";
/** A machine whose Crew is from before accounts could move. */
const tooOld = (error: unknown) => /^Unknown method/.test(message(error));
const updateLine = (name: string) => `Update Crew on ${name} first, so your accounts can move.`;

/** `to` is the vault from now on, for this window and the next ones. */
async function vaultIs(to: string) {
  await stateSet(VAULT_STATE, to);
  setVaultEnv(to);
  set({ vaultEnv: to });
  onMove();
}

/** The accounts are on the new vault: the old one deletes its own, now or when it can be told. */
async function landed(move: Move, receipt: string) {
  await retire({ id: move.from, receipt });
  if (!move.late) await vaultIs(move.to);
  await keepMove(null);
  await vaultMoveDone(move.from, receipt)
    .then(() => retired(move.from))
    .catch((e) => console.warn(`vault: ${move.fromName} didn't delete its accounts: ${message(e)}`));
}

/**
 * Ends a move cut half way, by what the new vault says: whether the accounts are
 * there. Throws, with the move still open, while a machine it needs doesn't answer:
 * guessing could leave two machines using one account. So does an address book that
 * couldn't be read: a machine missing from it wasn't removed.
 */
async function settleMove(move: Move): Promise<boolean> {
  if (!remotesRead()) await remotesLoaded();
  if (!remotesRead() && !(linkOf(move.from) && linkOf(move.to))) throw new Error(unreadLine);
  const from = linkOf(move.from);
  if (!linkOf(move.to) && !move.spent) return giveUp(move, from);
  if (!move.spent) {
    const settled = await vaultMoveSettle(move.to, move.key);
    if (settled.landed && settled.receipt) {
      await landed(move, settled.receipt);
      return true;
    }
    move = { ...move, spent: true };
    if (!move.late) await keepMove(move);
  }
  if (move.late) {
    // The vault works without them, and may be another by the time the old one is back: that one
    // hears it then (`letGo`), so its key stays with it on the list and not with the move under way.
    await retire({ id: move.from, spent: move.key });
    await keepMove(null);
    if (from) await vaultMoveAbort(from.id, move.key).catch((e) => console.warn(`vault: ${move.fromName} still has to hear it: ${message(e)}`));
    return false;
  }
  if (from) {
    await vaultMoveAbort(from.id, move.key).catch((e) => {
      if (!tooOld(e)) throw e;
    });
  }
  await keepMove(null);
  return false;
}

/**
 * The new vault was removed from Crew before it said whether it has the accounts.
 * Neither machine can use them safely any more, so the old one signs them out and
 * is the vault again.
 */
async function giveUp(move: Move, from: EnvLink | undefined): Promise<boolean> {
  if (from) {
    const config = await vaultConfig(from.id);
    await vaultRetire(from.id, true);
    if (!move.late) await vaultStart(from.id, config);
  }
  await keepMove(null);
  onMove();
  return false;
}

/** Takes the accounts from one machine to another: whole, or not at all. `late`: `to` took the place of `from` already. */
async function carry(from: EnvLink, to: EnvLink, late: boolean) {
  // One is kept at a time: written over, the key that thaws its old vault would be lost.
  const open = await readState<Move | null>(MOVE_STATE, null);
  if (open) {
    await settleMove(open).catch((cause) => {
      throw new Error(unfinishedLine(open), { cause });
    });
  }
  const { key, held } = await vaultMoveOpen(to.id).catch((e) => {
    throw tooOld(e) ? new Error(updateLine(nameOf(to))) : e;
  });
  const move: Move = { key, from: from.id, to: to.id, fromName: nameOf(from), toName: nameOf(to), late };
  await keepMove(move);
  try {
    const { bundle } = await vaultMoveSeal(from.id, { key, to: move.toName, skip: late ? held : [] });
    const { receipt } = await vaultMoveLand(to.id, { key, bundle, from: move.from, late });
    if (!receipt) throw new Error(`${move.toName} didn’t confirm it has the accounts.`);
    await landed(move, receipt);
  } catch (error) {
    // The answer may be what was lost, not the accounts.
    const there = await settleMove(move).catch(() => null);
    if (there === null) throw new Error(unfinishedLine(state.unfinished ?? move), { cause: error });
    if (!there) throw tooOld(error) ? new Error(updateLine(move.fromName)) : error;
  }
}

/** The machine a move that hasn't ended waits for. */
export const awaitedBy = (move: Move) => (move.spent ? machineName(move.from, move.fromName) : machineName(move.to, move.toName));

/** What a move that hasn't ended needs. */
export const unfinishedLine = (move: Move) =>
  `${sentence(awaitedBy(move))} stopped answering before your accounts finished moving. They’re paused until it’s back.`;

const unreadLine = "Couldn’t read your list of machines. Try again.";

/** A machine's name at the start of a sentence: its own is written as the person wrote it. */
export const sentence = (name: string) => (name === "this Mac" ? "This Mac" : name);

/** Finishes a change of vault that was cut half way. */
export async function finishMove(): Promise<void> {
  if (changing) return;
  changing = true;
  const open = state.unfinished;
  set({ busy: open?.to ?? null, error: null });
  try {
    await ensuring?.catch(() => {});
    if (state.unfinished) await settleMove(state.unfinished);
  } catch {
    throw new Error(state.unfinished ? unfinishedLine(state.unfinished) : "Couldn’t finish the move. Try again.");
  } finally {
    changing = false;
    missed = false;
    set({ busy: null });
    void ensureMembers();
  }
}

/** A replaced vault that is back lets go of its accounts: those that waited for it go to the vault. */
async function letGo(old: Retiring, member: EnvLink, vault: EnvLink) {
  if (old.receipt) {
    await vaultMoveDone(member.id, old.receipt);
  } else {
    const status = await vaultStatus(member.id);
    if (status.moving) {
      if (status.moving.key !== old.spent) throw new Error("its accounts are on their way somewhere else");
      await vaultMoveAbort(member.id, status.moving.key);
    }
    // Leaves the list with its receipt, or stays on it for the next pass.
    if (status.holds && status.grants > 0) return carry(member, vault, true);
    await vaultMoveForget(vault.id, old.id);
  }
  await retired(member.id);
}

/* ── Every machine on the vault ────────────────────────────────────────── */

let ensuring: Promise<void> | null = null;
/** Asked again while a pass ran: the machines it read may have changed since. */
let again = false;
/** A vault change is running: it joins every machine itself, and a pass now would join them to the old one. */
let changing = false;
/** Asked while the vault changed: a pass runs once it is done. */
let missed = false;
/**
 * Machines the vault refused and that were joined again on their own, by vault: once each while the window
 * lives. Two Macs on one vault go by the same name there, and would take each other's place forever.
 */
const rejoined = new Set<string>();
/** Asks again about a machine still trying to reach the vault: a refusal is only known once it gets there. */
let recheck: ReturnType<typeof setTimeout> | null = null;
const RECHECK_MS = 30_000;

/**
 * Every machine online uses the vault: one that holds no sign-ins of
 * its own, uses another address, or whose token the vault doesn't know any more, joins it. One that holds
 * sign-ins of its own is left as it is: moving them is the person's call.
 * Asked while a pass runs, another follows it.
 */
export function ensureMembers(): Promise<void> {
  if (changing) {
    missed = true;
    return Promise.resolve();
  }
  if (ensuring) {
    again = true;
    return ensuring;
  }
  ensuring = (async () => {
    try {
      do {
        again = false;
        await ensurePass();
      } while (again && !changing);
      // Cut short by a vault change: the pass runs once it is done.
      if (again) missed = true;
    } finally {
      ensuring = null;
      void refreshVault();
    }
  })();
  return ensuring;
}

/** One pass of `ensureMembers`; it stops where the vault moved, or began to, since it read it. */
async function ensurePass() {
  if (recheck) clearTimeout(recheck);
  recheck = null;
  if (unsure) {
    const before = getVaultEnv();
    if ((await loadVault()) !== before) onMove();
    if (unsure) return;
  }
  const kept = await Promise.all([readState<Move | null>(MOVE_STATE, null), toRetire()]).catch(() => null);
  if (!kept) return;
  const [open] = kept;
  // Until it ends, which machine has the accounts isn't known.
  if (open && !(await settleMove(open).then(() => true, () => false)) && !open.late) return;
  const links = getLinks();
  const env = getVaultEnv();
  const moved = () => changing || getVaultEnv() !== env;
  const vault = links.find((l) => l.id === env);
  if (!vault || (vault.id !== LOCAL && vault.status !== "online")) return;
  const others = links.filter((l) => l.id !== vault.id && direct(l) && (l.id === LOCAL || l.status === "online"));
  if (others.length === 0) return;
  const address = await addressOf(vault);
  if (!address) return;
  if (vault.id === LOCAL) await vaultListen(LOCAL, address);
  // Read again: a move that just ended leaves its old vault on it.
  const retiring = await toRetire().catch(() => null);
  if (!retiring) return;
  let unsettled = false;
  for (const member of others) {
    if (moved()) return;
    const old = retiring.find((r) => r.id === member.id);
    if (old) {
      const done = await letGo(old, member, vault).then(
        () => true,
        (e) => console.warn(`vault: ${nameOf(member)} still has its accounts: ${message(e)}`),
      );
      if (!done) continue;
    }
    const status = await vaultStatus(member.id).catch(() => null);
    if (!status || moved()) continue;
    const once = `${member.id} ${vault.id}`;
    // A copy of another computer's data is refused too: joining it is the person's call.
    const forgotten = !status.holds && status.refused && status.lastDrop !== "copy" && !rejoined.has(once);
    const stray = status.holds ? status.grants === 0 : status.vaultAddress !== address || forgotten;
    if (forgotten) rejoined.add(once);
    if (!stray && !status.holds && status.online === false && !status.refused && !rejoined.has(once)) unsettled = true;
    if (stray) await join(member, vault, address).catch((e) => console.warn(`vault: ${nameOf(member)} didn't join: ${message(e)}`));
  }
  if (unsettled && !moved()) recheck = setTimeout(() => void ensureMembers(), RECHECK_MS);
  // A machine removed from Crew reaches the vault no more. Only the whole address book says it was.
  if (moved() || !remotesRead()) return;
  for (const gone of retiring.filter((r) => !links.some((l) => l.id === r.id))) {
    await vaultMoveForget(vault.id, gone.id)
      .then(() => retired(gone.id))
      .catch(() => {});
  }
  const names = new Set(links.map(nameOf));
  const known = (await vaultStatus(vault.id).catch(() => null))?.machines ?? [];
  for (const gone of known.filter((m) => !names.has(m.name))) await vaultRevoke(vault.id, gone.id).catch(() => {});
}

/** Joins one machine to the vault because the person asked, and waits a moment for it to get there. */
export async function connectMember(envId: string): Promise<void> {
  await ensuring?.catch(() => {});
  if (changing) throw new Error("Central is changing. Try again in a moment.");
  const vault = linkOf(getVaultEnv());
  const member = linkOf(envId);
  if (!vault || !member) throw new Error("That machine is gone.");
  const address = await addressOf(vault);
  if (!address) throw new Error(`It can’t reach ${nameOf(vault)}, which has no Tailscale address.`);
  if (vault.id === LOCAL) await vaultListen(LOCAL, address);
  await join(member, vault, address);
  for (let tries = 0; tries < 10; tries++) {
    const status = await vaultStatus(member.id).catch(() => null);
    if (status?.online || status?.refused) break;
    await new Promise((done) => setTimeout(done, 500));
  }
  await refreshVault();
}

let watching = false;
/** Joins machines as they come online, for as long as the window lives. `onMoved` hears that the vault is another. */
export function watchMembers(onMoved: () => void) {
  onMove = onMoved;
  if (watching) return;
  watching = true;
  let online = "";
  subscribeLinks(() => {
    const now = getLinks()
      .filter((l) => l.status === "online")
      .map((l) => l.id)
      .join(",");
    if (now === online && !(unsure && remotesRead())) return;
    online = now;
    void ensureMembers();
  });
}

/** An old vault that is off has nothing to give now: `to` takes its place, and the accounts wait for it. */
async function replaceOff(from: EnvLink, to: EnvLink, spent: string | undefined) {
  const own = await vaultStatus(to.id);
  // A machine that used the old vault has a copy of its config. One that never did takes another's.
  let config: unknown = null;
  // Asked before, and only the answer was lost: it took the place already.
  const took = own.waitingOn === from.id;
  if (own.holds && !took) {
    for (const other of getLinks().filter((l) => l.id !== to.id && l.id !== from.id && isOn(l))) {
      const status = await vaultStatus(other.id).catch(() => null);
      if (status && !status.holds) config = await vaultConfig(other.id).catch(() => null);
      if (config) break;
    }
    if (!config) throw new Error(`${sentence(nameOf(to))} doesn’t know your connectors yet. Turn on ${nameOf(from)}, then try again.`);
  }
  await retire({ id: from.id, spent });
  if (!took) {
    await vaultMoveWait(to.id, { config, from: from.id, name: nameOf(from) }).catch(async (e) => {
      if ((await vaultStatus(to.id).catch(() => null))?.waitingOn === from.id) return;
      await retired(from.id);
      throw tooOld(e) ? new Error(updateLine(nameOf(to))) : e;
    });
  }
  await vaultIs(to.id);
}

/**
 * Makes `to` the vault, its accounts with it. With the old vault on they go along
 * at once; with it off they are on hold on the new one until it is back. Then every
 * other machine joins `to`.
 */
export async function changeVault(to: string): Promise<void> {
  set({ busy: to, error: null });
  changing = true;
  try {
    // A pass joining machines to the old vault ends first, where it stands.
    await ensuring?.catch(() => {});
    // With the vault missing from the links, `to` would start with nothing while the vault still has the accounts.
    if (!remotesRead()) await remotesLoaded();
    if (unsure) await loadVault();
    if (unsure || !remotesRead()) throw new Error(unreadLine);
    const links = getLinks();
    const target = links.find((l) => l.id === to);
    if (!target) throw new Error("That machine is gone.");
    if (!direct(target)) throw new Error(`${nameOf(target)} needs Tailscale to be your Central.`);
    const address = await addressOf(target);
    const others = links.filter((l) => l.id !== to && direct(l));
    if (!address && others.length > 0) throw new Error(`The other machines can’t reach ${nameOf(target)}: it has no Tailscale address.`);
    // A late move stops no change, but its end may free the machine picked here.
    const late = await readState<Move | null>(MOVE_STATE, null);
    if (late?.late) await settleMove(late).catch(() => {});
    let spent: string | undefined;
    const open = state.unfinished;
    if (open) {
      await settleMove(open).catch(async () => {
        const now = state.unfinished;
        const old = linkOf(open.from);
        // Nothing landed, and the old vault went off before it heard: it is replaced as any that is off.
        if (!now?.spent || (old && isOn(old))) throw new Error(unfinishedLine(now ?? open));
        spent = open.key;
      });
    }
    const from = linkOf(getVaultEnv());
    if (from?.id !== to) {
      // It was replaced once, and has accounts it no longer owns: they go first.
      const old = (await toRetire()).find((r) => r.id === to);
      if (old?.receipt) await vaultMoveDone(to, old.receipt);
      else if (old?.spent) await vaultMoveAbort(to, old.spent);
      if (from && !isOn(from)) {
        await replaceOff(from, target, spent);
        // Kept until here: if `to` can't take the place, the old vault is still to hear that nothing landed.
        if (spent) await keepMove(null);
      } else {
        const holds = from && (await vaultStatus(from.id)).holds;
        if (holds) {
          await carry(from, target, false);
        } else {
          // Nothing to take along. A target that is a vault already stays as it is.
          const own = await vaultStatus(to);
          if (!own.holds) await vaultStart(to, from ? await vaultConfig(from.id).catch(() => null) : null);
          await vaultIs(to);
        }
      }
      if (old) await retired(to);
    }
    if (address) {
      if (to === LOCAL) await vaultListen(LOCAL, address);
      for (const member of others.filter(isOn)) {
        await join(member, target, address).catch((e) => console.warn(`vault: ${nameOf(member)} didn't join: ${message(e)}`));
      }
    }
  } catch (error) {
    set({ error: message(error) });
    throw error;
  } finally {
    changing = false;
    set({ busy: null });
    if (missed) {
      missed = false;
      void ensureMembers();
    }
    void refreshVault();
  }
}
