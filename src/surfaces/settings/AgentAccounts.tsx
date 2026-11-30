// An agent CLI's accounts on one machine: the CLI's own is its card, each one
// added is a card after it, and "Add account" ends the list. An account is a
// config folder of its own (`~/.claude-<uuid>`), signed in there; a workspace
// runs on the one it picked, or on the default (its settings' General, or the
// question when it is opened). Only Claude Code has them for now.
import { Menu } from "@base-ui/react/menu";
import { AlertCircleIcon, ChevronRightIcon, EllipsisIcon, FolderIcon, GlobeIcon, LogInIcon, LogOutIcon, PencilIcon, PlusIcon, StarIcon, Trash2Icon, UserRoundPlusIcon } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { Button, IconButton, Overlay, PANEL, ROW, Switch, TextInput } from "../../chrome/kit";
import { WorkspaceTile } from "../../chrome/WorkspaceTile";
import { ProviderIcon } from "../../chrome/ProviderIcon";
import {
  assignAccount,
  cancelLogin,
  identityOf,
  loadAccounts,
  makeDefault,
  NEW_ACCOUNT,
  sendCode,
  shortDir,
  startLogin,
  useAgentAccounts,
  useLogin,
  useLogins,
  type Login,
} from "../../lib/agentAccounts";
import * as api from "../../lib/api";
import { envOf, LOCAL, type EnvLink } from "../../lib/client/registry";
import { openUrl } from "../../lib/host";
import type { AgentAccount } from "../../lib/protocol";
import { PROVIDERS, type ProviderId } from "../../lib/providers";
import { errorText } from "../../lib/remotes";
import type { Workspace } from "../../lib/types";
import { RowAction } from "./integrations/bits";
import { DialogBody, DialogFooter, DialogGroup, DialogHeader, DialogRow } from "./integrations/dialog";
import { PROVIDER_META } from "./providerMeta";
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
    </>
  );
}

/** "Default", where other accounts make it worth saying. */
export function DefaultTag() {
  return <span className="shrink-0 rounded bg-selected px-1 text-[11px] leading-4 font-medium text-text-muted">Default</span>;
}

function AccountCard({ account, ...props }: Props & { account: AgentAccount }) {
  const { link, live } = props;
  const actions = useAccountActions(account, props);
  const signedOut = account.status?.signedIn === false;
  const signingIn = useLogin(link.id, account.id) !== null;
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
  const here = workspaces.filter((ws) => envOf(ws.id) === link.id);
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

function Glyph({ icon: Icon, tone = "text-icon", spin = false }: { icon: typeof GlobeIcon; tone?: string; spin?: boolean }) {
  return (
    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-surface shadow-[0_0_0_1px_var(--color-hairline)]">
      <Icon className={`size-4 ${tone} ${spin ? "animate-spin motion-reduce:animate-none" : ""}`} />
    </span>
  );
}

/** The machine's sign-ins, one dialog at a time on screen. */
export function LoginDialogs({ link }: { link: EnvLink }) {
  const open = useLogins(link.id);
  const { accounts } = useAgentAccounts(link.id);
  const [first] = open;
  if (!first) return null;
  const [accountId, login] = first;
  const account = accounts?.find((a) => a.id === accountId);
  const title = accountId === NEW_ACCOUNT ? "Add account" : `Sign in to ${account?.name ?? "Claude Code"}`;
  return <LoginDialog key={`${accountId}:${login.flow?.loginId ?? ""}`} envId={link.id} accountId={accountId} title={title} login={login} />;
}

/**
 * Signing an account in, the way a connector does: the CLI opens the browser
 * and this waits for it to come back. The link it prints is the other way in:
 * that page shows a code to paste here, so the field comes with the link, at
 * once on another machine (its browser is not the one in front of the user),
 * on this Mac once the link is opened again. Closing it gives the sign-in up.
 */
function LoginDialog({ envId, accountId, title, login }: { envId: string; accountId: string; title: string; login: Login }) {
  const [code, setCode] = useState("");
  const remote = envId !== LOCAL;
  const [reopened, setReopened] = useState(false);
  const close = () => void cancelLogin(envId, accountId).catch(fail);
  const send = () => {
    if (!code.trim() || login.sending) return;
    void sendCode(envId, accountId, code).catch(fail);
  };
  const openPage = () => {
    if (!login.flow) return;
    setReopened(true);
    void openUrl(login.flow.verificationUrl).catch(fail);
  };
  // Adding, it keeps the first step's mark: the same sheet, a step on.
  const mark = accountId === NEW_ACCOUNT ? <Mark icon={UserRoundPlusIcon} /> : <Mark provider="claude" />;
  const takesCode = login.flow !== null && (remote || reopened);
  return (
    <Overlay onClose={close} label={title} width="w-[460px]">
      <DialogHeader mark={mark} title={title} subtitle="Claude Code" onClose={close} />
      {login.phase === "failed" ? (
        <DialogGroup>
          <DialogRow icon={<Glyph icon={AlertCircleIcon} tone="text-danger" />} title="Couldn’t sign in" subtitle={login.error} />
        </DialogGroup>
      ) : (
        <DialogGroup>
          <DialogRow
            icon={<Glyph icon={GlobeIcon} tone="text-info" />}
            title={
              <span className="crew-shimmer">
                {login.phase === "opening" ? "Opening sign-in…" : remote ? "Sign in in your browser" : "Continue in your browser"}
              </span>
            }
          >
            {login.flow && <RowAction label={remote && !reopened ? "Open" : "Reopen"} onClick={openPage} />}
          </DialogRow>
          {takesCode && (
            <div className="flex items-center gap-2 border-t border-hairline py-3">
              <TextInput
                value={code}
                placeholder="Paste the code the page shows"
                aria-label="Sign-in code"
                disabled={login.sending}
                onChange={(event) => setCode(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  send();
                }}
                className="min-w-0 flex-1"
              />
              <Button loading={login.sending} disabled={!code.trim()} onClick={send}>
                Send
              </Button>
            </div>
          )}
        </DialogGroup>
      )}
      {login.phase === "failed" && (
        <DialogFooter>
          <Button variant="primary" onClick={() => void startLogin(envId, accountId)}>
            Try again
          </Button>
        </DialogFooter>
      )}
    </Overlay>
  );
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

/** The mark heading a sheet: a CLI's icon, or a glyph, on a tile. */
function Mark({ provider, icon: Icon }: { provider?: ProviderId; icon?: typeof GlobeIcon }) {
  return (
    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-canvas shadow-[0_0_0_1px_var(--color-hairline)]">
      {provider ? <ProviderIcon provider={provider} className="size-6" /> : Icon && <Icon className="size-5 text-icon" />}
    </span>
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
    // The sign-in's sheet opens while this one is still up, so it takes its place instead of rising anew.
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
