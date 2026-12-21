// A workspace's connectors in its dialog (WorkspaceDialog.tsx): the accounts it uses, each with a way out, and "Add
// connector", a picker of the app's accounts it doesn't use yet, searched when there are many, ending in the way to
// Settings › Connectors for a connector or an account the app doesn't have yet. An account is for every workspace
// (`null`, those added later too) or for a list; taking one that is for every workspace out of this one turns it into
// every one but this, which a line under the list says and can take back. A workspace being made shows what it would
// get (the accounts for every workspace) and keeps what is added or taken out as a draft, written once it exists.
import { Popover } from "@base-ui/react/popover";
import { PlusIcon, SettingsIcon, XIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Button, IconButton, PopupSearch } from "../../../chrome/kit";
import type { Workspace } from "../../../lib/types";
import { draftOn, matchesWords, onIn, switched } from "../../../lib/workspaceDialog";
import { brandOf } from "./brand";
import { problemOf, useOnHold, waitsOn } from "./lib";
import { ServiceMark } from "./mark";
import { actions, setWorkspaces, useIntegrations, type Account } from "./store";

const EVERYWHERE = "In every workspace";
const WIDENED = "It stays in your other workspaces, but won’t join new ones by itself.";
/** What an account that isn't working says in the picker: it can be added as it is, and this is what makes it work. */
const PICK_TODO: Partial<Record<Account["state"], string>> = {
  expired: "Works once you sign in again in Settings",
  "needs-scope": "Works once you sign in again in Settings",
  pending: "Works once you finish signing in, in Settings",
  failed: "Works once it connects. Check it in Settings",
};
/** From this many to pick from, the picker opens on a search. */
const SEARCH_FROM = 7;

/** `edit`: a workspace that exists, written as it changes. `draft`: one being made, kept in `chosen`. */
export type ConnectorsMode =
  | { kind: "edit"; workspace: Workspace }
  | { kind: "draft"; chosen: Record<string, boolean>; onChoose: (chosen: Record<string, boolean>) => void };

type Entry = { connector: { id: string; name: string }; brand: ReturnType<typeof brandOf>; account: Account; many: boolean };

export function WorkspaceConnectors({
  mode,
  workspaces,
  onManage,
}: {
  mode: ConnectorsMode;
  /** Every workspace: what "every one but this" lists. */
  workspaces: Workspace[];
  /** Opens Settings › Connectors, for a connector or an account the app doesn't have yet. */
  onManage: () => void;
}) {
  const s = useIntegrations();
  // The store names the workspaces an account is for; the app's page sets them too.
  useEffect(() => setWorkspaces(workspaces.map((w) => ({ id: w.id, name: w.name }))), [workspaces]);
  // Accounts for every workspace taken out of this one while the dialog is open: the line under the list, and its undo.
  const [widened, setWidened] = useState<ReadonlySet<string>>(new Set());

  const entries: Entry[] = s.connectors.flatMap((connector) =>
    connector.accounts.map((account) => ({ connector, brand: brandOf(connector), account, many: connector.accounts.length > 1 })),
  );
  const isOn = (account: Account) => (mode.kind === "edit" ? onIn(account.workspaces, mode.workspace.id) : draftOn(account, mode.chosen));
  const used = entries.filter((entry) => isOn(entry.account));
  const free = entries.filter((entry) => !isOn(entry.account));
  const taken = free.filter(({ account }) =>
    mode.kind === "edit" ? widened.has(account.id) : account.workspaces === null && mode.chosen[account.id] === false,
  );

  const set = (account: Account, on: boolean): void => {
    if (mode.kind === "draft") {
      const rest = Object.fromEntries(Object.entries(mode.chosen).filter(([id]) => id !== account.id));
      // Back to what it would get anyway is no choice at all.
      mode.onChoose(on === (account.workspaces === null) ? rest : { ...rest, [account.id]: on });
      return;
    }
    // Back before the dialog closed: it is for every workspace again, as it was.
    if (on && widened.has(account.id)) {
      setWidened((prev) => {
        const next = new Set(prev);
        next.delete(account.id);
        return next;
      });
      return actions.setWorkspaces(account.id, null);
    }
    if (!on && account.workspaces === null) setWidened((prev) => new Set(prev).add(account.id));
    actions.setWorkspaces(
      account.id,
      switched(
        account.workspaces,
        mode.workspace.id,
        on,
        workspaces.map((w) => w.id),
      ),
    );
  };

  if (!s.loaded) return <p className="rounded-xl bg-card px-4 py-3 text-[13px] text-text-muted">Reading…</p>;
  if (s.error) return <p className="text-[12.5px] text-danger">Couldn’t read the connectors: {s.error}</p>;

  return (
    <section aria-label="Connectors in this workspace" className="flex flex-col items-start gap-3">
      {used.length === 0 ? (
        <p data-empty className="w-full rounded-xl bg-card px-4 py-3.5 text-[13px] text-text-muted">
          No connectors here yet.
        </p>
      ) : (
        <ul className="w-full rounded-xl bg-card px-4 [&>*+*]:border-t [&>*+*]:border-hairline">
          {used.map((entry) => (
            <UsedRow key={entry.account.id} entry={entry} onRemove={() => set(entry.account, false)} />
          ))}
        </ul>
      )}
      {taken.map(({ connector, account, many }) => (
        <p key={account.id} role="status" className="flex w-full items-baseline gap-2 px-1 text-[12px] leading-4 text-text-muted">
          <span className="min-w-0 flex-1">
            <span className="text-text">{many ? `${connector.name}, ${account.label}` : connector.name}</span> is out of this workspace. {WIDENED}
          </span>
          <button type="button" onClick={() => set(account, true)} className="shrink-0 font-medium text-text outline-none hover:opacity-80 focus-visible:underline">
            Undo
          </button>
        </p>
      ))}
      <AddConnector free={free} any={entries.length > 0} drafting={mode.kind === "draft"} onPick={(account) => set(account, true)} onManage={onManage} />
    </section>
  );
}

/** Who an account is under its connector's name, how it is, and whether it is in every workspace. */
function about({ account, connector, many }: Entry, on: boolean, hold: string | null): { parts: string[]; problem: string | undefined } {
  const problem = problemOf(account, hold);
  const who = account.identity ?? account.label;
  const parts = [many && account.label !== who ? account.label : null, who === connector.name ? null : who, problem ?? null];
  if (on && account.workspaces === null) parts.push(EVERYWHERE);
  return { parts: parts.filter((part): part is string => Boolean(part)), problem };
}

function UsedRow({ entry, onRemove }: { entry: Entry; onRemove: () => void }) {
  const { connector, account, brand } = entry;
  const hold = useOnHold();
  const { parts, problem } = about(entry, true, hold);
  return (
    <li data-account={account.label} className="flex min-h-14 items-center gap-3 py-2">
      <ServiceMark brand={brand} size={28} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] leading-[18px] font-medium" title={connector.name}>
          {connector.name}
        </span>
        {parts.length > 0 && (
          <span className={`truncate text-[12px] leading-4 ${problem && !waitsOn(account, hold) ? "text-warning" : "text-text-muted"}`} title={parts.join(". ")}>
            {parts.join(". ")}
          </span>
        )}
      </span>
      <IconButton icon={XIcon} label={`Remove ${connector.name}, ${account.label}`} title="Remove from this workspace" className="size-7" onClick={onRemove} />
    </li>
  );
}

type KeyDown = KeyboardEvent<HTMLDivElement> & { preventBaseUIHandler?: () => void };

/** "Add connector": the accounts it doesn't use yet, then the way to add one the app doesn't have. ↑/↓ move, Enter picks. */
function AddConnector({
  free,
  any,
  drafting,
  onPick,
  onManage,
}: {
  free: Entry[];
  /** The app has accounts at all. */
  any: boolean;
  /** A workspace being made: going to Settings keeps it to come back to. */
  drafting: boolean;
  onPick: (account: Account) => void;
  onManage: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();
  const hold = useOnHold();
  const searchable = free.length >= SEARCH_FROM;
  const needle = query.trim();
  const shown = needle
    ? free.filter(({ connector, account }) => matchesWords(needle, [connector.name, account.label, account.identity ?? ""].join(" ")))
    : free;
  // The way to Settings is the list's last row, kept in sight under the ones that scroll.
  const count = shown.length + 1;
  const active = Math.min(cursor, count - 1);

  useEffect(() => {
    if (open) list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const choose = (at: number) => {
    setOpen(false);
    const entry = shown[at];
    if (entry) onPick(entry.account);
    else onManage();
  };

  const keys = (event: KeyDown) => {
    if (event.key === "Escape" && query) {
      event.preventDefault();
      event.stopPropagation();
      event.preventBaseUIHandler?.();
      setQuery("");
      setCursor(0);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setCursor(Math.max(0, Math.min(count - 1, active + (event.key === "ArrowDown" ? 1 : -1))));
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(active);
    }
  };

  const row = (at: number) => `flex w-full items-center gap-2.5 rounded-lg px-2 text-left outline-none select-none ${at === active ? "bg-hover" : ""}`;

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setQuery("");
          setCursor(0);
        }
        setOpen(next);
      }}
      modal={false}
    >
      <Popover.Trigger render={<Button size="sm" icon={PlusIcon} />}>Add connector</Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={6} className="z-50">
          <Popover.Popup
            initialFocus={searchable ? search : box}
            onKeyDown={keys}
            aria-label="Add connector"
            className="flex max-h-[min(400px,var(--available-height))] w-80 origin-(--transform-origin) flex-col overflow-hidden rounded-float bg-surface text-text shadow-float outline-none transition-[opacity,scale] duration-100 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0 motion-reduce:transition-none"
          >
            {searchable && (
              <PopupSearch
                ref={search}
                value={query}
                placeholder="Search connectors and accounts"
                aria-label="Search connectors"
                role="combobox"
                aria-expanded
                aria-controls={listId}
                aria-activedescendant={`${listId}-${active}`}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setCursor(0);
                }}
                onClear={() => {
                  setQuery("");
                  search.current?.focus();
                }}
              />
            )}
            <div
              ref={box}
              id={listId}
              role="listbox"
              aria-label="Connectors"
              tabIndex={searchable ? undefined : -1}
              aria-activedescendant={searchable ? undefined : `${listId}-${active}`}
              className="flex min-h-0 flex-1 flex-col outline-none"
            >
              <div ref={list} role="presentation" className="min-h-0 flex-1 overflow-y-auto p-1.5">
                {shown.length === 0 && (
                  <p className="px-2 py-4 text-center text-[12.5px] text-text-muted">
                    {needle ? "No matches" : any ? "Every account you have is already here." : "You don’t have any connectors yet."}
                  </p>
                )}
                {shown.map((entry, at) => {
                  const { parts } = about(entry, false, hold);
                  // One on hold comes back by itself: its own line says so.
                  const todo = waitsOn(entry.account, hold) ? undefined : PICK_TODO[entry.account.state];
                  const who = todo ? parts.filter((part) => part !== problemOf(entry.account, hold)) : parts;
                  return (
                    <div
                      key={entry.account.id}
                      id={`${listId}-${at}`}
                      data-index={at}
                      role="option"
                      aria-selected={at === active}
                      onMouseMove={() => setCursor(at)}
                      onClick={() => choose(at)}
                      className={`${row(at)} min-h-11 py-1.5`}
                    >
                      <ServiceMark brand={entry.brand} size={24} />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-[13px] leading-[18px]">{entry.connector.name}</span>
                        {who.length > 0 && <span className="truncate text-[11.5px] leading-4 text-text-muted">{who.join(". ")}</span>}
                        {todo && <span className="text-[11.5px] leading-4 text-warning">{todo}</span>}
                      </span>
                    </div>
                  );
                })}
              </div>
              <div className="shrink-0 border-t border-hairline p-1.5">
                <div
                  id={`${listId}-${shown.length}`}
                  data-index={shown.length}
                  role="option"
                  aria-selected={active === shown.length}
                  onMouseMove={() => setCursor(shown.length)}
                  onClick={() => choose(shown.length)}
                  className={`${row(shown.length)} min-h-11 py-1.5`}
                >
                  <span className="grid size-6 shrink-0 place-items-center text-icon">
                    <SettingsIcon className="size-4" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-[13px] leading-[18px]">New connector or account…</span>
                    <span className="truncate text-[11.5px] leading-4 text-text-muted">
                      {drafting ? "Opens Settings. This workspace waits as it is." : "Opens Settings › Connectors."}
                    </span>
                  </span>
                </div>
              </div>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
