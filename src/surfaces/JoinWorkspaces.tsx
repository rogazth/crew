// Two workspaces that are one, made on two machines before they shared their list. Crew suggests it when they have a
// repository in common (`crew_core::central_join`), in Settings › Machines and in the settings of either; any two can
// be joined by hand from there too. The dialog asks what there can only be one of: the name, the icon and the
// description. The rules of both are kept, and the accounts only one of them uses are listed to be left out.
import { CombineIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { DialogBody, DialogFooter, DialogGroup, DialogHeader } from "../chrome/DialogParts";
import { Button, Field, Overlay, Select, TextArea, TextInput } from "../chrome/kit";
import { FaceTile, WorkspaceTile } from "../chrome/WorkspaceTile";
import { useWorkspaceFace } from "../chrome/workspaceProfile";
import { placesOf } from "../hooks/useEnvLinks";
import { useJoinSuggestions } from "../hooks/useJoinSuggestions";
import * as api from "../lib/api";
import { useNow } from "../hooks/useNow";
import type { CentralJoinGain, CentralJoinPair } from "../lib/protocol";
import { canJoin, joinGains, joinWorkspaces, nameAmong, whichOf } from "../lib/sharedWorkspaces";
import type { Workspace } from "../lib/types";
import { fills, refresh } from "../lib/workspaceIcons";
import { brandOf } from "./settings/integrations/brand";
import { ServiceMark } from "./settings/integrations/mark";
import { useIntegrations } from "./settings/integrations/store";
import { Check } from "./settings/integrations/workspaces";
import { Notice } from "./settings/ui";

const machinesOf = (workspaceId: string) => placesOf(workspaceId).map((place) => place.name);
const plain = (failure: unknown) => String(failure instanceof Error ? failure.message : failure).replace(/^Error:\s*/, "");

/** The suggestions that have to do with `of`, or all of them, each with its way to the dialog and its way out. */
export function JoinSuggestions({ workspaces, of }: { workspaces: Workspace[]; of?: Workspace }) {
  const { pairs, dismiss } = useJoinSuggestions();
  const [joining, setJoining] = useState<CentralJoinPair | null>(null);
  const known = (id: string) => workspaces.find((workspace) => workspace.id === id);
  const shown = pairs.flatMap((pair) => {
    const [from, into] = [known(pair.from), known(pair.into)];
    if (!from || !into || (of && of.id !== from.id && of.id !== into.id)) return [];
    return [{ pair, from, into }];
  });
  if (shown.length === 0 && !joining) return null;
  const name = (workspace: Workspace) => nameAmong(workspace, workspaces, machinesOf);
  return (
    <div className={`flex flex-col gap-2 empty:hidden ${of ? "mb-7" : ""}`} data-join-suggestions>
      {shown.map(({ pair, from, into }) => {
        const other = of?.id === from.id ? into : from;
        return (
          <Notice
            key={`${pair.from} ${pair.into}`}
            icon={CombineIcon}
            ink="text-icon"
            title={
              of ? (
                <>
                  <b className="font-medium">{name(other)}</b> looks like this same workspace
                </>
              ) : (
                <>
                  <b className="font-medium">{name(into)}</b> and <b className="font-medium">{whichOf(from, into, machinesOf)}</b> look like the same workspace
                </>
              )
            }
            actions={
              <>
                <Button size="sm" variant="ghost" onClick={() => dismiss(pair)}>
                  Keep apart
                </Button>
                <Button size="sm" onClick={() => setJoining(of ? { from: other.id, into: of.id } : pair)}>
                  Join…
                </Button>
              </>
            }
          >
            They use the same repository. Joined, their sessions are together on every machine.
          </Notice>
        );
      })}
      {joining && <JoinDialog into={joining.into} from={joining.from} workspaces={workspaces} onClose={() => setJoining(null)} />}
    </div>
  );
}

/** "Join with another workspace…", from a workspace's settings. Nothing while there is no other, or no machine to share it with. */
export function JoinByHand({ workspace, workspaces }: { workspace: Workspace; workspaces: Workspace[] }) {
  const [open, setOpen] = useState(false);
  // The list this Mac shares comes and goes with the machines: looked at now and then, and on every render of the page.
  useNow(60_000);
  if (!open && (!canJoin() || workspace.home || !workspaces.some((other) => !other.home && other.id !== workspace.id))) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-md text-[13px] font-medium text-text-muted outline-none hover:text-text focus-visible:ring-2 focus-visible:ring-focus/50"
      >
        Join with another workspace…
      </button>
      {open && <JoinDialog into={workspace.id} workspaces={workspaces} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The dialog: `into` is the one that stays, `from` the one picked to go into it. */
function JoinDialog({ into: intoId, from: given, workspaces, onClose }: { into: string; from?: string; workspaces: Workspace[]; onClose: () => void }) {
  // As they were when it opened: the one that goes leaves the list before the dialog does.
  const [all] = useState(() => workspaces.filter((workspace) => !workspace.home));
  const [fromId, setFromId] = useState(given ?? "");
  const into = all.find((workspace) => workspace.id === intoId);
  const from = all.find((workspace) => workspace.id === fromId);
  const name = (workspace: Workspace) => nameAmong(workspace, all, machinesOf);
  if (!into) return null;
  const others = all.filter((workspace) => workspace.id !== into.id);
  return (
    <Overlay onClose={onClose} width="w-[500px]" label="Join workspaces">
      <DialogHeader
        onClose={onClose}
        mark={
          <span className="grid size-10 shrink-0 place-items-center rounded-[26%] bg-card">
            <CombineIcon className="size-5 text-icon" />
          </span>
        }
        title="Join workspaces"
        subtitle="Their sessions, bots and rules come together in one, on every machine. No folder is moved or deleted."
        wrap
      />
      {from ? (
        <Choices key={from.id} into={into} from={from} onClose={onClose}>
          {!given && <PickOther others={others} value={fromId} name={name} into={into} onPick={setFromId} />}
        </Choices>
      ) : (
        <>
          <PickOther others={others} value={fromId} name={name} into={into} onPick={setFromId} />
          <DialogFooter>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" disabled>
              Join
            </Button>
          </DialogFooter>
        </>
      )}
    </Overlay>
  );
}

function PickOther({ others, value, into, name, onPick }: { others: Workspace[]; value: string; into: Workspace; name: (workspace: Workspace) => string; onPick: (id: string) => void }) {
  return (
    <div className="flex flex-col gap-1.5 px-5 pb-5">
      <span className="truncate text-[12px] font-medium">Join {name(into)} with</span>
      <Select
        value={value}
        label="Join with"
        className="w-full"
        onChange={onPick}
        options={[
          ...(value ? [] : [{ value: "", label: "Choose a workspace" }]),
          ...others.map((other) => ({ value: other.id, label: name(other), icon: <WorkspaceTile workspace={other} size="sm" /> })),
        ]}
      />
    </div>
  );
}

type Read = { descriptions: { into: string; from: string }; gains: CentralJoinGain[] };

function Choices({
  into,
  from,
  onClose,
  children,
}: {
  into: Workspace;
  from: Workspace;
  onClose: () => void;
  children?: ReactNode;
}) {
  const [title, setTitle] = useState(into.name);
  const [iconOfFrom, setIconOfFrom] = useState(false);
  const [description, setDescription] = useState("");
  const [read, setRead] = useState<Read | null>(null);
  const [leaveOut, setLeaveOut] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const faces = { into: useWorkspaceFace(into), from: useWorkspaceFace(from) };
  const which = (workspace: Workspace) => whichOf(workspace, workspace === into ? from : into, machinesOf);

  useEffect(() => {
    let gone = false;
    Promise.all([api.getWorkspaceProfile(into.id), api.getWorkspaceProfile(from.id), joinGains({ from: from.id, into: into.id })]).then(
      ([kept, other, gains]) => {
        if (gone) return;
        setRead({ descriptions: { into: kept.description, from: other.description }, gains });
        setDescription(kept.description.trim() ? kept.description : other.description);
      },
      (failure) => !gone && setError(plain(failure)),
    );
    return () => {
      gone = true;
    };
  }, [into.id, from.id]);

  const flip = (accountId: string) =>
    setLeaveOut((prev) => {
      const next = new Set(prev);
      if (!next.delete(accountId)) next.add(accountId);
      return next;
    });

  const join = () => {
    if (busy || !read || !title.trim()) return;
    setBusy(true);
    setError(null);
    joinWorkspaces({ from: from.id, into: into.id, name: title.trim(), description, iconOfFrom, leaveOut: [...leaveOut] }).then(
      () => {
        void refresh(into.id, { look: true });
        onClose();
      },
      (failure) => {
        setError(plain(failure));
        setBusy(false);
      },
    );
  };

  // Two that say different things: the one not in the field is a press away.
  const both = read && read.descriptions.into.trim() && read.descriptions.from.trim() && read.descriptions.into.trim() !== read.descriptions.from.trim();
  const other = both ? (description === read.descriptions.into ? from : description === read.descriptions.from ? into : null) : null;

  return (
    <>
      <DialogBody>
        {children}
        <div className="flex flex-col gap-5 px-5 pb-5">
          <div className="flex items-end gap-4">
            <Field label="Name" className="min-w-0 flex-1">
              <TextInput value={title} maxLength={80} onChange={(event) => setTitle(event.target.value)} />
            </Field>
            {/* With no image in either there is nothing to pick: the initials are the name's. */}
            {(faces.into || faces.from) && (
              <div className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium">Icon</span>
                <div role="radiogroup" aria-label="Icon" className="flex h-8 items-center gap-2.5">
                  <IconChoice name={title} image={faces.into} fill={fills(into.id)} label={which(into)} on={!iconOfFrom} onPick={() => setIconOfFrom(false)} />
                  <IconChoice name={title} image={faces.from} fill={fills(from.id)} label={which(from)} on={iconOfFrom} onPick={() => setIconOfFrom(true)} />
                </div>
              </div>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <Field label="Description">
              <TextArea
                value={description}
                disabled={!read}
                placeholder={read ? "What this workspace is about, in a few lines." : "Reading…"}
                className="max-h-40"
                onChange={(event) => setDescription(event.target.value)}
              />
            </Field>
            {other && (
              <button
                type="button"
                onClick={() => setDescription(other === from ? read!.descriptions.from : read!.descriptions.into)}
                className="max-w-full self-start truncate rounded text-[12px] text-text-muted underline underline-offset-2 outline-none hover:text-text focus-visible:ring-2 focus-visible:ring-focus/50"
              >
                Use the description of {which(other)}
              </button>
            )}
          </div>
        </div>
        {read && read.gains.length > 0 && <Gains gains={read.gains} into={into} from={from} which={which} leaveOut={leaveOut} onFlip={flip} />}
      </DialogBody>
      {error && (
        <p role="alert" className="px-5 pb-3 text-[12px] leading-4 text-danger">
          {error}
        </p>
      )}
      <DialogFooter start={<span className="min-w-0 truncate text-[12px] text-text-muted">This can’t be undone</span>}>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" loading={busy} disabled={!read || !title.trim()} onClick={join}>
          Join
        </Button>
      </DialogFooter>
    </>
  );
}

function IconChoice({
  name,
  image,
  fill,
  label,
  on,
  onPick,
}: {
  name: string;
  image: string | null;
  fill: boolean;
  label: string;
  on: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      aria-label={`The icon of ${label}`}
      title={label}
      onClick={onPick}
      className={`rounded-lg outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-focus/50 ${
        on ? "shadow-[0_0_0_2px_var(--color-surface),0_0_0_4px_var(--color-accent)]" : "opacity-60 hover:opacity-100"
      }`}
    >
      <FaceTile name={name} image={image} fill={fill} />
    </button>
  );
}

/** The accounts only one of the two uses: joined, the sessions of the other can use them too, unless unticked. */
function Gains({
  gains,
  into,
  from,
  which,
  leaveOut,
  onFlip,
}: {
  gains: CentralJoinGain[];
  into: Workspace;
  from: Workspace;
  which: (workspace: Workspace) => string;
  leaveOut: ReadonlySet<string>;
  onFlip: (accountId: string) => void;
}) {
  const { connectors } = useIntegrations();
  const accounts = connectors.flatMap((connector) => connector.accounts.map((account) => ({ connector, account })));
  return (
    <DialogGroup title="Accounts every session can use">
      <div role="group" aria-label="Accounts every session can use">
        {gains.map(({ accountId, workspaceId }) => {
          const known = accounts.find((one) => one.account.id === accountId);
          const title = known ? `${known.connector.name}, ${known.account.identity ?? known.account.label}` : "An account";
          return (
            <button
              key={accountId}
              type="button"
              role="checkbox"
              aria-checked={!leaveOut.has(accountId)}
              aria-label={title}
              onClick={() => onFlip(accountId)}
              className="flex min-h-12 w-full items-center gap-3 border-t border-hairline py-2 text-left outline-none first:border-t-0 focus-visible:bg-hover"
            >
              <Check checked={!leaveOut.has(accountId)} />
              {known && <ServiceMark brand={brandOf(known.connector)} size={24} />}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[13px]" title={title}>
                  {title}
                </span>
                <span className="truncate text-[12px] text-text-muted">Now only in {which(workspaceId === from.id ? from : into)}</span>
              </span>
            </button>
          );
        })}
      </div>
    </DialogGroup>
  );
}
