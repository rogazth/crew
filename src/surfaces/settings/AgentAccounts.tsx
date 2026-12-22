// An agent CLI's accounts on one machine: the CLI's own is its card, each one
// added is a card after it, and "Add account" ends the list. An account is a
// config folder of its own (`~/.claude-<uuid>`), signed in there; a workspace
// runs on the one it picked, or on the default (its settings' General, or the
// question when it is opened). Only Claude Code has them for now.
import { Menu } from "@base-ui/react/menu";
import { ChevronRightIcon, EllipsisIcon, FolderIcon, LogInIcon, LogOutIcon, PencilIcon, PlusIcon, StarIcon, Trash2Icon, UserRoundPlusIcon } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { Button, IconButton, Overlay, PANEL, ROW, Switch, TextInput } from "../../chrome/kit";
import { WorkspaceTile } from "../../chrome/WorkspaceTile";
import { ProviderIcon } from "../../chrome/ProviderIcon";
import {
  assignAccount,
  identityOf,
  loadAccounts,
  makeDefault,
  NEW_ACCOUNT,
  shortDir,
  startLogin,
  useAgentAccounts,
} from "../../lib/agentAccounts";
import * as api from "../../lib/api";
import { envsOf, LOCAL, type EnvLink } from "../../lib/client/registry";
import type { AgentAccount } from "../../lib/protocol";
import { PROVIDERS, type ProviderId } from "../../lib/providers";
import { errorText } from "../../lib/remotes";
import type { Workspace } from "../../lib/types";
import { RowAction } from "./integrations/bits";
import { DialogBody, DialogFooter, DialogGroup, DialogHeader, DialogRow } from "./integrations/dialog";
import { PROVIDER_META } from "./providerMeta";
import { useSignIn } from "../../hooks/useSignIn";
import { LoginNotice, Mark } from "./LoginParts";
import { toast, type ConfirmAsk } from "./ui";

type Props = {
  link: EnvLink;
  live: boolean;
  /** Every workspace; the machine's are the ones an account can run. */
  workspaces: Workspace[];
  ask: (ask: ConfirmAsk) => void;
};

const fail = (reason: unknown) => toast(errorText(reason), "danger");

/** The CLIs that take more than one account; the rest say "Soon". */
const MULTI_ACCOUNT: ProviderId[] = ["claude"];

/** The added accounts, one card each. */
export function AccountCards(props: Props) {
  const { accounts } = useAgentAccounts(props.link.id);
  return (
    <>
      {accounts
        ?.filter((account) => !account.own)
        .map((account) => <AccountCard key={account.id} account={account} {...props} />)}
      <NewAccountCard link={props.link} />
    </>
  );
}

/** "Default", where other accounts make it worth saying. */
export function DefaultTag() {
  return <span className="shrink-0 rounded bg-selected px-1 text-[11px] leading-4 font-medium text-text-muted">Default</span>;
}

/** An account being added: its card while it signs in, until it is one. */
function NewAccountCard({ link }: { link: EnvLink }) {
  const signIn = useSignIn(link.id, NEW_ACCOUNT, "claude");
  if (!signIn.login) return null;
  return (
    <article data-setting="account-new" className="flex flex-col gap-2.5 rounded-xl bg-card p-3">
      <header className="flex items-center gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-canvas shadow-[0_0_0_1px_var(--color-hairline)]">
          <UserRoundPlusIcon className="size-4 text-icon" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <h3 className="truncate leading-5 font-medium">New account</h3>
          <p className="truncate text-[12px] text-text-muted">{PROVIDER_META.claude.name}</p>
        </div>
      </header>
      <LoginNotice signIn={signIn} />
    </article>
  );
}

function AccountCard({ account, ...props }: Props & { account: AgentAccount }) {
  const { link, live } = props;
  const actions = useAccountActions(account, props);
  const signedOut = account.status?.signedIn === false;
  const signIn = useSignIn(link.id, account.id, "claude");
  const signingIn = signIn.login !== null;
  return (
    <article data-setting={`account-${account.id}`} className="flex flex-col gap-2.5 rounded-xl bg-card p-3">
      <header className="flex items-center gap-3">
        <span className="relative grid size-8 shrink-0 place-items-center rounded-lg bg-canvas shadow-[0_0_0_1px_var(--color-hairline)]">
          <ProviderIcon provider="claude" className="size-5" />
          {signedOut && (
            <span
              role="img"
              aria-label="Signed out"
              title="Signed out"
              className="absolute -right-[2px] -bottom-[2px] size-2.5 rounded-full bg-warning ring-2 ring-card"
            />
          )}
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex min-w-0 items-center gap-1.5">
            <h3 className="truncate leading-5 font-medium" title={shortDir(account.dir)}>
              {account.name}
            </h3>
            {account.default && <DefaultTag />}
          </div>
          <p className="truncate text-[12px] text-text-muted">{identityOf(account)}</p>
        </div>
        {live && signedOut && !signingIn && <RowAction label="Sign in" onClick={actions.signIn} />}
        <Menu.Root>
          <Menu.Trigger render={<IconButton icon={EllipsisIcon} label={`More for ${account.name}`} className="data-popup-open:bg-hover" />} />
          <Menu.Portal>
            <Menu.Positioner side="bottom" align="end" sideOffset={4} className="z-50">
              <Menu.Popup className={PANEL}>
                {actions.items}
                <Menu.Separator className="mx-2 my-1 h-px bg-hairline" />
                <Menu.Item className={`${ROW} text-danger data-disabled:opacity-40`} disabled={!live} onClick={actions.remove}>
                  <Trash2Icon className="size-4" />
                  Remove
                </Menu.Item>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </header>
      <LoginNotice signIn={signIn} />
      {actions.dialogs}
    </article>
  );
}

/**
 * What an account's menu offers, for the cards here and the CLI's own card:
 * sign in or out, its workspaces, making it the default, renaming it. The
 * default has no workspaces to pick: it runs every one that picked no other,
 * and a workspace leaves it by picking another account.
 */
export function useAccountActions(account: AgentAccount, { link, live, workspaces, ask }: Props) {
  const [dialog, setDialog] = useState<"workspaces" | "rename" | null>(null);
  const { accounts } = useAgentAccounts(link.id);
  const refresh = () => void loadAccounts(link.id, account.provider, true);
  const signIn = () => void startLogin(link.id, account.id).catch(fail);
  const signOut = () =>
    void api
      .logoutProviderAccount(link.id, account.id)
      .then(() => toast("Signed out"))
      .catch(fail)
      .finally(refresh);
  const here = workspaces.filter((ws) => envsOf(ws.id).includes(link.id));
  const following = here.filter((ws) => (accounts ?? []).find((other) => other.default)?.workspaces.includes(ws.id)).length;
  const setDefault = () => {
    const apply = () => void makeDefault(link.id, account.id).then(() => toast("Default account changed"), fail);
    // Workspaces that picked no account move with the default: say so first.
    if (following === 0) return apply();
    ask({
      title: `Make ${account.name} the default?`,
      description: `Workspaces with no account of their own run on it from their next turn.`,
      action: "Make default",
      tone: "primary",
      onConfirm: apply,
    });
  };
  const remove = () =>
    ask({
      title: `Remove ${account.name}?`,
      description: "Workspaces using it will switch to the default account.",
      action: "Remove",
      onConfirm: () =>
        void api
          .removeProviderAccount(link.id, account.id)
          .then(() => toast("Account removed"))
          .catch(fail)
          .finally(refresh),
    });
  const item = (icon: typeof LogInIcon, label: string, onClick: () => void) => {
    const Glyph = icon;
    return (
      <Menu.Item key={label} className={`${ROW} data-disabled:opacity-40`} disabled={!live} onClick={onClick}>
        <Glyph className="size-4 text-icon" />
        {label}
      </Menu.Item>
    );
  };
  const items: ReactNode = (
    <>
      {account.status?.signedIn === true ? item(LogOutIcon, "Sign out", signOut) : item(LogInIcon, "Sign in", signIn)}
      {!account.default && item(FolderIcon, "Workspaces", () => setDialog("workspaces"))}
      {!account.default && item(StarIcon, "Make default", setDefault)}
      {item(PencilIcon, "Rename", () => setDialog("rename"))}
    </>
  );
  const dialogs: ReactNode =
    dialog === "workspaces" ? (
      <WorkspacesDialog link={link} account={account} workspaces={here} onClose={() => setDialog(null)} />
    ) : dialog === "rename" ? (
      <RenameDialog link={link} account={account} onClose={() => setDialog(null)} />
    ) : null;
  return { items, dialogs, signIn, remove };
}

/** The end of the list: adds an account to a CLI installed here. */
export function AddAccount({ link, live, installed }: { link: EnvLink; live: boolean; installed: ProviderId[] }) {
  const [adding, setAdding] = useState(false);
  return (
    <>
      <div>
        <button
          type="button"
          disabled={!live}
          onClick={() => setAdding(true)}
          className="flex h-7 items-center gap-1.5 rounded-md text-[12.5px] font-medium text-text-muted outline-none transition-colors enabled:hover:text-text focus-visible:ring-2 focus-visible:ring-focus/50 disabled:opacity-40"
        >
          <PlusIcon className="size-4" />
          Add account
        </button>
      </div>
      {adding && <AddAccountDialog link={link} installed={installed} onClose={() => setAdding(false)} />}
    </>
  );
}

/** A row in a group that is a button: the whole row presses. */
const PRESSABLE =
  "group -mx-3 block w-[calc(100%+1.5rem)] border-t border-hairline px-3 text-left outline-none first:rounded-t-xl first:border-t-0 last:rounded-b-xl focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:ring-inset disabled:cursor-default";

/** Fields straight on the sheet, under its header: a card is for a list, not for one input. */
function Fields({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-2 px-5 pb-5">{children}</div>;
}

/** A field: its label over it, in the text's own ink. */
function NameField({ value, onChange, onEnter, disabled }: { value: string; onChange: (value: string) => void; onEnter: () => void; disabled: boolean }) {
  const focus = useCallback((node: HTMLInputElement | null) => {
    node?.focus();
    node?.select();
  }, []);
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[12px] font-medium text-text">Name</span>
      <TextInput
        ref={focus}
        value={value}
        placeholder="Work"
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          onEnter();
        }}
      />
    </label>
  );
}

/** Which CLI: a press signs a new account in, and that sign-in's sheet takes this one's place. */
function AddAccountDialog({ link, installed, onClose }: { link: EnvLink; installed: ProviderId[]; onClose: () => void }) {
  const add = () => {
    // The sign-in shows on the account's card, at the end of the list.
    void startLogin(link.id, NEW_ACCOUNT);
    onClose();
  };
  return (
    <Overlay onClose={onClose} label="Add account" width="w-[460px]">
      <DialogHeader mark={<Mark icon={UserRoundPlusIcon} />} title="Add account" subtitle="Choose the agent it signs in to" onClose={onClose} />
      <DialogGroup>
        {PROVIDERS.map((def) => {
          const soon = !MULTI_ACCOUNT.includes(def.id);
          const absent = !soon && !installed.includes(def.id);
          const off = soon || absent;
          return (
            <button key={def.id} type="button" disabled={off} onClick={add} className={PRESSABLE}>
              <DialogRow
                icon={
                  <span className={`grid size-8 shrink-0 place-items-center rounded-lg bg-canvas shadow-[0_0_0_1px_var(--color-hairline)] ${off ? "opacity-50 grayscale" : ""}`}>
                    <ProviderIcon provider={def.id} className="size-5" />
                  </span>
                }
                title={<span className={off ? "text-text-muted" : ""}>{PROVIDER_META[def.id].name}</span>}
              >
                {soon ? (
                  <span className="shrink-0 rounded-full bg-info/12 px-2 text-[11px] leading-5 font-medium text-info">Soon</span>
                ) : absent ? (
                  <span className="shrink-0 text-[12px] text-text-muted">Not installed</span>
                ) : (
                  <ChevronRightIcon className="size-4 shrink-0 text-icon transition-transform group-hover:translate-x-0.5" />
                )}
              </DialogRow>
            </button>
          );
        })}
      </DialogGroup>
    </Overlay>
  );
}

/**
 * The machine's workspaces, each switched on where it runs on this account,
 * each saying the account it runs on. Switched off, it goes back to the
 * default. The default has no such list: every workspace runs on it but the
 * ones that picked another.
 */
function WorkspacesDialog({
  link,
  account,
  workspaces,
  onClose,
}: {
  link: EnvLink;
  account: AgentAccount;
  workspaces: Workspace[];
  onClose: () => void;
}) {
  const { accounts } = useAgentAccounts(link.id);
  const current = accounts?.find((other) => other.id === account.id) ?? account;
  const toggle = (ws: Workspace, on: boolean) => void assignAccount(link.id, ws.id, on ? account.id : null).catch(fail);
  const title = `Workspaces on ${account.name}`;
  return (
    <Overlay onClose={onClose} label={title} width="w-[460px]">
      <DialogHeader
        mark={<Mark provider={account.provider as ProviderId} />}
        title={title}
        subtitle="Pick the workspaces that use this account."
        wrap
        onClose={onClose}
      />
      <DialogBody>
        <DialogGroup>
          {workspaces.length === 0 ? (
            <p className="py-4 text-[12.5px] text-text-muted">No workspaces on {link.id === LOCAL ? "this Mac" : link.name}.</p>
          ) : (
            [...workspaces].sort((a, b) => Number(!!b.home) - Number(!!a.home)).map((ws) => {
              const on = current.workspaces.includes(ws.id);
              const runsOn = on ? current : accounts?.find((other) => other.workspaces.includes(ws.id));
              return (
                <DialogRow
                  key={ws.id}
                  icon={<WorkspaceTile workspace={ws} current={false} />}
                  title={ws.home ? "Home" : ws.name}
                  subtitle={runsOn ? `Using ${runsOn.name} account` : undefined}
                >
                  <Switch label={ws.name} checked={on} onChange={(next) => toggle(ws, next)} />
                </DialogRow>
              );
            })
          )}
        </DialogGroup>
      </DialogBody>
      <DialogFooter>
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      </DialogFooter>
    </Overlay>
  );
}

function RenameDialog({ link, account, onClose }: { link: EnvLink; account: AgentAccount; onClose: () => void }) {
  const [name, setName] = useState(account.name);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const submit = async () => {
    if (!name.trim() || busy) return;
    if (name.trim() === account.name) return onClose();
    setBusy(true);
    try {
      await api.renameProviderAccount(link.id, account.provider, account.id, name.trim());
      void loadAccounts(link.id, account.provider);
      onClose();
    } catch (reason) {
      setFailure(errorText(reason));
      setBusy(false);
    }
  };
  return (
    <Overlay onClose={onClose} label="Rename account" width="w-[460px]">
      <DialogHeader mark={<Mark provider={account.provider as ProviderId} />} title="Rename account" onClose={onClose} />
      <Fields>
        <NameField
          value={name}
          disabled={busy}
          onEnter={() => void submit()}
          onChange={(next) => {
            setName(next);
            setFailure(null);
          }}
        />
        {failure && (
          <p data-error className="text-[12px] text-danger">
            {failure}
          </p>
        )}
      </Fields>
      <DialogFooter>
        <Button variant="ghost" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" title="↵" loading={busy} disabled={!name.trim()} onClick={() => void submit()}>
          Save
        </Button>
      </DialogFooter>
    </Overlay>
  );
}
