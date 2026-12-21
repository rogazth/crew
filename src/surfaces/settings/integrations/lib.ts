// The Connectors page's own state and helpers: which page and sheet are on
// screen, the tones the states read in, and the small motion helpers. No
// components.
import { useEffect, useSyncExternalStore } from "react";
import type { BuiltinConnector, RegistryServer } from "../../../lib/protocol";
import { actions, builtinOf, connectorOf, useIntegrations, type Account, type AccountState, type Place, type Source, type State } from "./store";
import { awaitedBy, useVault, waitedFor } from "./vault";

/* ── The page's own state ───────────────────────────────────────────── */

export type Sheet =
  /** Installing a connector and signing in to it. */
  | { kind: "connect"; source: Source }
  /** A registry server before it is installed, over the directory. */
  | { kind: "summary"; server: RegistryServer; back?: boolean | undefined }
  | { kind: "custom" }
  /** A built-in before it is installed, from its row in Browse (builtin.tsx). */
  | { kind: "builtin-summary"; builtin: BuiltinConnector }
  /** What a built-in connector is, from its summary or page (builtin.tsx). */
  | { kind: "built-in" }
  /** A new account's workspaces, before its sign-in (workspaces.tsx). */
  | { kind: "add-account"; connectorId: string }
  /** An account's workspaces, from its ⋯ (workspaces.tsx). */
  | { kind: "account-workspaces"; accountId: string };

/** What a detail page is about: one of Crew's connectors, or one provider server on every machine that has it (by its name). */
export type Detail = { kind: "connector"; id: string } | { kind: "server"; key: string; name: string };

type Ui = {
  /** The page on screen: the connectors, the directory to add one from, or one connector's or server's own page. */
  view: "home" | "directory" | "detail";
  /** What the detail page is about. */
  detail: Detail | null;
  sheet: Sheet | null;
  /** Connectors a connect sheet is still making: the shelf shows them when it closes. */
  hidden: string[];
  /** The sheet is playing its way out; it unmounts when that ends. */
  leaving: boolean;
  /** The sheet replaced another one: the backdrop is already up, so only the panel changes. */
  swapped: boolean;
};

const EMPTY: Ui = { view: "home", detail: null, sheet: null, hidden: [], leaving: false, swapped: false };
let current: Ui = EMPTY;
const listeners = new Set<() => void>();
const put = (next: Partial<Ui>) => {
  current = { ...current, ...next };
  listeners.forEach((l) => l());
};

export function useUi(): Ui {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

/** How long a sheet takes to leave: its backdrop fades and the panel drops away. */
export const LEAVE_MS = 140;

let leaveTimer = 0;
/** Plays the sheet out, then unmounts it and applies `then`. */
function leave(then: Partial<Ui> = {}) {
  if (!current.sheet) return put(then);
  window.clearTimeout(leaveTimer);
  put({ leaving: true });
  leaveTimer = window.setTimeout(() => put({ sheet: null, leaving: false, ...then }), reduced() ? 0 : LEAVE_MS);
}

export const ui = {
  reset: () => put(EMPTY),
  open: (sheet: Sheet) => {
    window.clearTimeout(leaveTimer);
    put({ sheet, leaving: false, swapped: current.sheet !== null });
  },
  close: () => leave(),
  /** Switch page; any sheet goes with it. */
  go: (view: Ui["view"]) => put({ view, sheet: null, leaving: false }),
  /** Open a connector's or a server's own page. */
  detail: (detail: Detail) => put({ view: "detail", detail, sheet: null, leaving: false }),
  hide: (id: string) => put({ hidden: [...current.hidden, id] }),
  show: (id: string) => put({ hidden: current.hidden.filter((x) => x !== id) }),
  /** The connect sheet closed on a failure: nothing lands, and the page stays as it was. */
  drop: (id: string) => leave({ hidden: current.hidden.filter((x) => x !== id) }),
  /** The connect sheet closed: on to its connector's page, where the sign-in shows if it's still going. */
  land: (id: string) => leave({ view: "detail", detail: { kind: "connector", id }, hidden: current.hidden.filter((x) => x !== id) }),
};

/** The page strip's trail: empty on the connectors (the page heads itself), Connectors › Browse on the directory. */
export function useIntegrationsTrail(): (string | { label: string; onClick: () => void })[] {
  const s = useIntegrations();
  const { view, detail } = useUi();
  const back = { label: "Connectors", onClick: () => ui.go("home") };
  if (view === "detail" && detail) return [back, detail.kind === "connector" ? (connectorOf(s, detail.id)?.name ?? "Connector") : detail.name];
  return view === "directory" ? [back, "Browse"] : [];
}

/**
 * Signs a new account in for `workspaces`: a built-in through its connect sheet, anything else straight away.
 * With one workspace or none there is nothing to ask, and it's for all of them.
 */
export function startAddAccount(s: State, connectorId: string, workspaces: string[] | null) {
  const builtin = builtinOf(s, connectorOf(s, connectorId));
  if (builtin) return ui.open({ kind: "connect", source: { kind: "builtin", builtin, workspaces } });
  actions.addAccount(connectorId, workspaces);
  ui.close();
}

/** A click on an installed connector, or on a provider server, opens its page. */
export const openConnector = (connectorId: string) => ui.detail({ kind: "connector", id: connectorId });
export const openServer = (key: string, name: string) => ui.detail({ kind: "server", key, name });

/* ── Reading the model the way the page shows it ─────────────────────── */

export const reduced = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export type Tone = "success" | "warning" | "danger" | "info" | "neutral";

export const ACCOUNT_TONE: Record<AccountState, Tone> = {
  connected: "success",
  expired: "warning",
  "needs-scope": "warning",
  failed: "warning",
  // A sign-in that never finished waits on the person, but nothing is broken.
  pending: "neutral",
};

/** What's off, in a word; all well says nothing but who it is. A grant that ran out and one short of
 * access ask the same of the person, a sign-in, so they read the same. */
export const ACCOUNT_PROBLEM: Partial<Record<AccountState, string>> = {
  expired: "Sign in required",
  "needs-scope": "Sign in required",
  failed: "Can’t connect",
  pending: "Sign in required",
};

/** Its machine is off and still has the sign-in: it comes back by itself, so it's no problem to fix. */
export const onHoldLine = (machine: string) => `On hold: waiting for ${machine}`;

/** The machine every account waits for while they move to another Central and the move hasn't ended; null otherwise. */
export function useOnHold(): string | null {
  const { unfinished, busy } = useVault();
  return unfinished && !busy ? awaitedBy(unfinished) : null;
}

/** The machine this account waits for: the one that has its sign-in, or the one `hold` names for all of them. */
export const waitsOn = (account: Account, hold: string | null) => waitedFor(account) ?? hold;

/** What's off with this account, in a line. */
export function problemOf(account: Account, hold: string | null): string | undefined {
  const machine = waitsOn(account, hold);
  return machine ? onHoldLine(machine) : ACCOUNT_PROBLEM[account.state];
}
export const toneOf = (account: Account, hold: string | null): Tone => (waitsOn(account, hold) ? "neutral" : ACCOUNT_TONE[account.state]);

export const TONE_TEXT: Record<Tone, string> = {
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
  info: "text-info",
  neutral: "text-text-muted",
};
export const TONE_BG: Record<Tone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  info: "bg-info",
  neutral: "bg-text-muted",
};
export const TONE_SOFT: Record<Tone, string> = {
  success: "bg-success/12 text-success",
  warning: "bg-warning/14 text-warning",
  danger: "bg-danger/10 text-danger",
  info: "bg-info/12 text-info",
  neutral: "bg-fill text-text-muted",
};

/** What an account's row says about where it's for. */
export function workspacesLine(account: Account, known: Place[]): string {
  if (account.workspaces === null) return "All workspaces";
  const n = known.filter((w) => account.workspaces!.includes(w.id)).length;
  return n === 0 ? "No workspace" : `${n} ${n === 1 ? "workspace" : "workspaces"}`;
}

/** One line for a connector's tile: the account's identity, or how many there are. */
export function accountsLine(accounts: Account[]): string {
  const [only] = accounts;
  if (accounts.length === 0) return "No accounts";
  return accounts.length === 1 && only ? (only.identity ?? only.label) : `${accounts.length} accounts`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

/* ── Motion helpers ─────────────────────────────────────────────────── */

/** Escape closes a sheet even when focus fell back to the page (a step's button unmounted under it). */
export function useEscape(close: () => void) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const active = document.activeElement;
      if (active && active !== document.body && active.closest("[role=dialog]")) return;
      close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);
}

/** The page's keyframes. */
export const KEYFRAMES = `
@keyframes c-orbit { to { transform: rotate(360deg); } }
@keyframes c-unorbit { to { transform: rotate(-360deg); } }
@keyframes c-ping { 0% { transform: scale(1); opacity: 0.55; } 100% { transform: scale(2.6); opacity: 0; } }
`;
