// Machines: this Mac and every machine sessions can run on, each a raised card
// with whether it is on, where it is and its load as small charts, then the
// network switches. With more than one, Central comes first: the machine that
// keeps the accounts for all of them. Everything is real: the links come from
// the registry, the actions through remotesHost(), the charts from the
// daemon's own samples.
import { Menu } from "@base-ui/react/menu";
import {
  ArrowUpCircleIcon,
  BotIcon,
  CircleAlertIcon,
  CopyIcon,
  EllipsisIcon,
  LoaderCircleIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCwIcon,
  ScrollTextIcon,
  Trash2Icon,
  TriangleAlertIcon,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { EnvGlyph } from "../../chrome/EnvBits";
import { ConfirmDialog, type Confirm } from "../../chrome/ConfirmDialog";
import { Alert, AlertActions, Button, Field, IconButton, Overlay, PANEL, ROW, Switch, TextInput } from "../../chrome/kit";
import { useNodeStatuses } from "../../hooks/useCentral";
import { useEnvLinks } from "../../hooks/useEnvLinks";
import { useMachineMetrics } from "../../hooks/useMachineMetrics";
import { useNow } from "../../hooks/useNow";
import * as api from "../../lib/api";
import { LOCAL, envOf, expectDrop, reconnect, refreshRemotes, type EnvLink } from "../../lib/client/registry";
import { whereOf } from "../../lib/envText";
import { openUrl, remotesHost } from "../../lib/host";
import type { MachineSample, NodeStatus } from "../../lib/protocol";
import { compareVersions, errorText as message, type RemoteUpdateState, type Tailnet } from "../../lib/remotes";
import { subscribeAdd, takeAddRequest } from "../../lib/remoteUi";
import { READS, keep, useKept } from "../../lib/settingsReads";
import type { Workspace } from "../../lib/types";
import { linkLine, linkWell } from "../../lib/vaultLink";
import { AddMachineFlow, TAILSCALE_DOWNLOAD } from "./AddMachineFlow";
import { manageProviders } from "./route";
import { Dot, RowAction } from "./integrations/bits";
import type { Tone } from "./integrations/lib";
import { useIntegrations } from "./integrations/store";
import { VaultDialog } from "./integrations/vault-dialog";
import { changeVault, finishMove, needsTailscale, refreshVault, sentence, unfinishedLine, useVault, waitedFor, type Machine } from "./integrations/vault";
import { DialogFooter, DialogHeader } from "../../chrome/DialogParts";
import { Chip, Group, Heading, Row, SettingsPage, toast } from "./ui";

type Props = {
  workspaces: Workspace[];
};

/** What stops a machine's Crew for a moment. */
type Job = "update" | "reinstall" | "restart";

/** A daemon job running from a card's menu, shown on the card until it ends. */
type Busy = { label: string };

export function EnvironmentsPage({ workspaces }: Props) {
  const links = useEnvLinks();
  const host = remotesHost();
  const vault = useVault();
  const { connectors, error: unread } = useIntegrations();
  const nodes = useNodeStatuses();
  const [changing, setChanging] = useState(false);
  // "Add a machine…" from the machine picker lands here, as on the shipped page.
  const [adding, setAdding] = useState(() => takeAddRequest());
  useEffect(() => subscribeAdd(() => setAdding(true)), []);
  const kept = useKept(READS.tailnet) ?? null;
  const [failed, setFailed] = useState<Tailnet | null>(null);
  const tailnet = failed ?? kept;
  const [busy, setBusy] = useState<Record<string, Busy>>({});
  /** Updates main's updater waits on or runs. */
  const [pending, setPending] = useState<Record<string, RemoteUpdateState>>({});
  const [confirming, setConfirming] = useState<{ link: EnvLink; working: number; job: Job } | null>(null);
  const [editing, setEditing] = useState<EnvLink | null>(null);
  const [removing, setRemoving] = useState<EnvLink | null>(null);
  const [logs, setLogs] = useState<EnvLink | null>(null);

  const readTailnet = useCallback(() => {
    if (!host) return;
    void host.tailnet().then(
      (next) => {
        setFailed(null);
        keep(READS.tailnet, next);
      },
      (reason: unknown) => setFailed({ state: "error", account: null, message: message(reason), devices: [] }),
    );
  }, [host]);
  useEffect(readTailnet, [readTailnet]);
  // Back from installing or signing in to Tailscale, the page already knows.
  useEffect(() => {
    window.addEventListener("focus", readTailnet);
    return () => window.removeEventListener("focus", readTailnet);
  }, [readTailnet]);

  useEffect(() => {
    if (!host) return;
    const take = (states: Record<string, RemoteUpdateState>) => {
      setPending(states);
    };
    void host.updateStates().then(take, () => {});
    return host.onUpdateStates(take);
  }, [host]);

  const local = links.find((link) => link.id === LOCAL) ?? null;
  const remotes = links.filter((link) => link.id !== LOCAL);
  const count = (envId: string) => workspaces.filter((workspace) => envOf(workspace.id) === envId).length;
  // Alone, this Mac keeps its own accounts and there is nothing to tell apart: no Central is named.
  const central = remotes.length === 0 ? null : (remotes.find((link) => link.id === vault.vaultEnv) ?? local);
  const others = [local, ...remotes].filter((link) => link !== null && link !== central) as EnvLink[];
  const away = links.some((link) => link.id !== LOCAL && link.status === "offline");
  const now = useNow(30_000, away);
  const relayed = (link: EnvLink) =>
    tailnet?.devices.some((device) => device.ip === link.host && device.relay) === true;

  async function run(link: EnvLink, label: string, work: () => Promise<unknown>) {
    setBusy((current) => ({ ...current, [link.id]: { label } }));
    try {
      await work();
    } catch (reason) {
      toast(`${link.name}: ${message(reason)}`, "danger");
    } finally {
      setBusy((current) => {
        const next = { ...current };
        delete next[link.id];
        return next;
      });
    }
  }

  useFreshStandings(vault.machines, central);

  /**
   * Asks first when sessions are working there: any of these breaks off their turns. On Central always: its idle
   * sessions stop too, and every machine is left without the accounts meanwhile.
   */
  async function ask(link: EnvLink, job: Job) {
    const working = (await host?.busySessions(link.id).catch(() => 0)) ?? 0;
    if (working > 0 || link.id === central?.id) setConfirming({ link, working, job });
    else doNow(link, job);
  }
  const doNow = (link: EnvLink, job: Job) => void (job === "restart" ? restart(link) : updateNow(link));
  const queue = (link: EnvLink) =>
    host
      ?.queueUpdate(link.id)
      .then(() => toast(`${link.name} updates when idle`))
      .catch((reason: unknown) => toast(`${link.name}: ${message(reason)}`, "danger"));
  const updateNow = (link: EnvLink) =>
    run(link, "Updating", async () => {
      // The update restarts its crewd: the drop is expected, and the toast below says how it went.
      const release = expectDrop(link.id, "update");
      let warning: string | null;
      try {
        warning = (await host?.update(link.id))?.warning ?? null;
        await refreshRemotes();
        reconnect(link.id);
      } finally {
        release();
      }
      // Updated and running either way; lingering off is said in place of the usual.
      toast(warning ? `${link.name}: ${warning}` : `${link.name} is up to date`, warning ? "danger" : "success");
    });
  const restart = (link: EnvLink) =>
    run(link, "Restarting", async () => {
      // The user asked for it: the drop is said only if it does not come back.
      const release = expectDrop(link.id, "restart");
      try {
        await host?.restart(link.id);
        reconnect(link.id);
      } finally {
        release();
      }
    });

  // The machines already added stay in sight without it: Central's state and its change live here.
  const noTailscale = tailnet?.state === "missing";
  const emptied = noTailscale && remotes.length === 0;

  function cardFor(link: EnvLink) {
    const isLocal = link.id === LOCAL;
    const newer = isLocal ? null : updateFor(link, local);
    const waiting = pending[link.id] ?? null;
    const job =
      busy[link.id] ?? (waiting?.state === "updating" ? { label: "Updating" } : null);
    const manage = { label: "Manage providers", icon: BotIcon, run: () => manageProviders(link.id) };
    const actions: Action[] = isLocal
      ? [
          manage,
          { label: "Restart", icon: RotateCwIcon, run: () => void ask(link, "restart"), disabled: !host || job !== null },
          { label: "View logs", icon: ScrollTextIcon, run: () => setLogs(link), disabled: !host },
        ]
      : [
          { label: "Reconnect", icon: RefreshCwIcon, run: () => reconnect(link.id), disabled: job !== null },
          // A newer version is offered on the card itself; the menu keeps only a reinstall of the same one.
          ...(newer ? [] : [{ label: "Reinstall", icon: ArrowUpCircleIcon, run: () => void ask(link, "reinstall"), disabled: !host || job !== null }]),
          { label: "Restart", icon: RotateCwIcon, run: () => void ask(link, "restart"), disabled: !host || job !== null },
          { label: "View logs", icon: ScrollTextIcon, run: () => setLogs(link), disabled: !host },
          { label: "Edit…", icon: PencilIcon, run: () => setEditing(link) },
          { label: "Remove…", icon: Trash2Icon, run: () => setRemoving(link), danger: true, disabled: !host },
        ];
    return (
      <MachineCard
        key={link.id}
        link={link}
        newer={newer}
        standing={standingOf(link, {
          relay: !isLocal && relayed(link),
          newer,
          alone: central === null,
          seen: seenBy(link, link === central, vault.machines, nodes),
          now,
        })}
        busy={job}
        actions={actions}
        onUpdate={host ? () => void ask(link, "update") : undefined}
        onReconnect={() => reconnect(link.id)}
      >
        {link === central || central === null ? centralNotes(link) : tieOf(link)}
      </MachineCard>
    );
  }

  /** What stops the accounts, on the card of the machine that keeps them. */
  function centralNotes(link: EnvLink) {
    // By machine, not by name: two may be called the same.
    const waiting = new Map(connectors.flatMap((c) => c.accounts.flatMap((a) => (a.waitingOn ? [[a.waitingOn, waitedFor(a)] as const] : []))));
    const off = link.id !== LOCAL && link.status === "offline" && seenBy(link, true, vault.machines, nodes).online !== true;
    // Before any connector there is nothing to miss.
    const missed = connectors.length > 0 || unread !== null;
    return (
      <>
        {vault.unfinished && <Unfinished line={unfinishedLine(vault.unfinished)} changing={vault.busy !== null} />}
        {!vault.unfinished && off && missed && (
          <CardNote title="Your accounts are paused until it’s back on">To go on without it, change Central and sign in again there.</CardNote>
        )}
        {!vault.unfinished &&
          [...waiting].map(([id, name]) => (
            <CardNote key={id} title={`Accounts from ${name} are on hold until it’s back on`}>
              To use one now, sign in to it again.
            </CardNote>
          ))}
      </>
    );
  }

  /** What keeps another machine from using Central, when something does. */
  function tieOf(link: EnvLink) {
    if (link.id !== LOCAL && (link.status !== "online" || link.mismatch)) return null;
    if (vault.busy || vault.unfinished || central?.status === "offline") return null;
    if (needsTailscale(link.id)) return <CardNote title="It can’t use your accounts without Tailscale" />;
    const status = vault.machines.find((m) => m.envId === link.id)?.status;
    if (!status || (!status.holds && linkWell(status))) return null;
    if (status.holds && status.grants > 0) return <CardNote title="It keeps its own accounts, so it isn’t using Central" />;
    // Joining takes in every machine that is on, so it waits while one of them would lose accounts of its own.
    const keeper = vault.machines.some((m) => m.envId !== central?.id && m.status?.holds && m.status.grants > 0);
    const joins = (status.holds || status.refused) && !keeper;
    return (
      <CardNote
        title={status.holds ? "It isn’t connected to Central, so it can’t use your accounts" : sentence(linkLine(status))}
        action={
          joins && (
            <RowAction
              label="Connect"
              onClick={() => void changeVault(vault.vaultEnv).catch((reason: unknown) => toast(message(reason), "danger"))}
            />
          )
        }
      />
    );
  }

  return (
    <SettingsPage
      title="Machines"
      actions={
        host && !noTailscale && (
          <Button data-setting="add-machine" variant="primary" icon={PlusIcon} onClick={() => setAdding(true)}>
            Add machine
          </Button>
        )
      }
    >
      {!emptied && !central && (
        <section className="flex flex-col gap-3" data-setting="machines">
          {local ? cardFor(local) : <StartingCard />}
        </section>
      )}
      {/* Which one is Central is read right after the machines are: drawn before, the cards would trade places. */}
      {central && vault.known && (
        <>
          <section className="flex flex-col gap-2" data-setting="central" aria-labelledby="central-heading">
            <Heading
              id="central-heading"
              title="Central"
              description="Keeps your accounts and workspaces for every machine. Pick one that stays on."
              action={
                <Button size="sm" aria-label="Change Central" disabled={vault.busy !== null} onClick={() => setChanging(true)}>
                  {vault.busy ? "Changing…" : "Change"}
                </Button>
              }
            />
            {cardFor(central)}
          </section>
          <section className="flex flex-col gap-2" data-setting="machines" aria-labelledby="machines-heading">
            <Heading id="machines-heading" title="Other machines" />
            <div className="flex flex-col gap-3">{others.map(cardFor)}</div>
          </section>
        </>
      )}
      {changing && <VaultDialog onClose={() => setChanging(false)} />}

      {host && adding && <AddMachineFlow known={tailnet} onClose={() => { setAdding(false); readTailnet(); }} />}

      {emptied && (
        <div className="flex flex-col items-center gap-1 py-24 text-center">
          <p className="text-[14px] font-medium">Install Tailscale</p>
          <p className="text-text-muted">Needed to connect your other machines.</p>
          <Button variant="primary" className="mt-2.5" onClick={() => void openUrl(TAILSCALE_DOWNLOAD)}>
            Get Tailscale
          </Button>
        </div>
      )}

      {!emptied && <Group title="Network">
        <Row id="tailscale" label="Tailscale" description="Peer-to-peer over your tailnet.">
          <TailnetState tailnet={tailnet} available={host !== null} />
        </Row>
      </Group>}

      {confirming && (
        <JobDialog
          link={confirming.link}
          working={confirming.working}
          job={confirming.job}
          central={confirming.link.id === central?.id}
          onClose={() => setConfirming(null)}
          onNow={() => {
            setConfirming(null);
            doNow(confirming.link, confirming.job);
          }}
          onLater={() => {
            setConfirming(null);
            void queue(confirming.link);
          }}
        />
      )}

      {logs && <LogsDialog link={logs} onClose={() => setLogs(null)} />}
      {editing && (
        <EditDialog
          link={editing}
          onClose={() => setEditing(null)}
          onSave={async (edit) => {
            const link = editing;
            if (!link.host || link.port === null) throw new Error("No address on record, so it can’t be edited.");
            // The address itself is kept blank for ssh: a machine added before used it.
            const ssh = edit.ssh === link.host ? "" : edit.ssh;
            await api.upsertRemote({ id: link.id, name: edit.name, host: link.host, port: link.port, user: edit.user, ssh });
            await refreshRemotes();
          }}
        />
      )}
      {removing && removing.id === central?.id && (
        <CentralStaysDialog
          link={removing}
          onClose={() => setRemoving(null)}
          onChange={() => {
            setRemoving(null);
            setChanging(true);
          }}
        />
      )}
      {removing && host && removing.id !== central?.id && (
        <RemoveDialog
          link={removing}
          workspaces={count(removing.id)}
          onClose={() => setRemoving(null)}
          onRemove={async (wipe) => {
            // Its crewd stops before it leaves the list; once gone nothing more is said of it.
            const release = expectDrop(removing.id, "remove");
            let warning: string | null;
            try {
              ({ warning } = await host.remove(removing.id, wipe));
              await refreshRemotes();
            } finally {
              release();
            }
            readTailnet();
            toast(warning ?? `Removed ${removing.name}.`, warning ? "warning" : "success");
          }}
        />
      )}
    </SettingsPage>
  );
}

/** The newer crewd this machine could run, when this Mac's is ahead of it. */
function updateFor(link: EnvLink, local: EnvLink | null): string | null {
  if (link.mismatch) return local?.version ?? "the current version";
  if (!local?.version || !link.version) return null;
  return compareVersions(link.version, local.version) < 0 ? local.version : null;
}

/* ── One machine ────────────────────────────────────────────────────── */

type Action = { label: string; icon: LucideIcon; run: () => void; disabled?: boolean; danger?: boolean };

/** Whether another machine sees one on, and when it was last seen: what this Mac's own link can't say. */
type Seen = { online: boolean | null; at: number | null };

/** Central tells of the machines that use it; of Central itself, those machines do. */
function seenBy(link: EnvLink, isCentral: boolean, machines: Machine[], nodes: NodeStatus[]): Seen {
  if (isCentral) {
    const members = machines.flatMap((m) => (m.envId !== link.id && m.status && !m.status.holds ? [m.status] : []));
    const lost = members.flatMap((status) => status.offlineSince ?? []);
    return { online: members.some((status) => status.online), at: lost.length > 0 ? Math.max(...lost) : null };
  }
  // Central knows them by the name they joined with: two of the same name can't be told apart.
  const named = nodes.filter((node) => node.name === (link.id === LOCAL ? "this Mac" : link.name));
  return named.length === 1 ? { online: named[0]!.online, at: named[0]!.lastSeen } : { online: null, at: null };
}

type Standing = { tone: Tone; text: string; why?: string | undefined; pulse?: boolean };

/** How a machine is, in the words its card says it with; null when there is nothing to tell. */
function standingOf(
  link: EnvLink,
  { relay, newer, alone, seen, now }: { relay: boolean; newer: string | null; alone: boolean; seen: Seen; now: number },
): Standing | null {
  if (link.mismatch) return { tone: "warning", text: "Needs an update before Crew can use it" };
  if (link.status === "connecting") return { tone: "neutral", text: "Connecting…", pulse: true };
  if (link.status === "offline") {
    if (link.id === LOCAL) return { tone: "danger", text: "Not responding" };
    if (seen.online) return { tone: "warning", text: "On, but this Mac can’t reach it", why: link.error ?? undefined };
    const at = Math.max(link.lastSeen ?? 0, seen.at ?? 0);
    return { tone: "neutral", text: at > 0 ? `Off, last seen ${ago(at, now)}` : "Off", why: link.error ?? undefined };
  }
  if (relay) return { tone: "warning", text: "On, slow connection", why: "Terminals may lag." };
  if (alone) return null;
  return { tone: "success", text: newer ? "On, update available" : "On" };
}

/** How each machine stands with Central, read again as they come and go, and often while one can't reach it. */
function useFreshStandings(machines: Machine[], central: EnvLink | null) {
  const several = central !== null;
  useEffect(() => {
    if (!several) return;
    void refreshVault();
    let timer: number | undefined;
    const off = api.onNodeStatus(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refreshVault(), 300);
    });
    return () => {
      window.clearTimeout(timer);
      off();
    };
  }, [several]);
  const unsettled = several && (central.status === "offline" || machines.some((m) => m.status && !m.status.holds && !m.status.online));
  useEffect(() => {
    if (!unsettled) return;
    const timer = window.setInterval(() => void refreshVault(), 10_000);
    return () => window.clearInterval(timer);
  }, [unsettled]);
}

/** This Mac's card while its daemon is still coming up. */
function StartingCard() {
  return (
    <article className="flex items-center gap-3 rounded-[14px] bg-card px-4 py-4 text-text-muted">
      <span className="grid size-9 shrink-0 place-items-center rounded-[9px] bg-canvas shadow-[0_0_0_1px_var(--color-hairline)]">
        <EnvGlyph link={null} className="size-[18px]" />
      </span>
      Starting…
    </article>
  );
}

/**
 * One machine: its name, whether it is on and where it is, its one action
 * beside them, what stops it from using the accounts under them, then a strip with the version and two small load charts. The rest
 * lives in the menu.
 */
function MachineCard({
  link,
  newer,
  standing,
  busy,
  actions,
  onUpdate,
  onReconnect,
  children,
}: {
  link: EnvLink;
  newer: string | null;
  standing: Standing | null;
  busy: Busy | null;
  actions: Action[];
  onUpdate: (() => void) | undefined;
  onReconnect: () => void;
  /** Its notes, each a `CardNote`. */
  children: ReactNode;
}) {
  const local = link.id === LOCAL;
  const live = link.status === "online" && !link.mismatch;
  const { samples } = useMachineMetrics(live ? link.id : null);
  const last = samples.at(-1);
  const info = link.info;
  const where = local ? (info?.hostname ?? null) : whereOf(link);
  const about = where && info?.os ? `${where} (${info.os})` : (where ?? info?.os ?? "");
  const dash = <span className="text-text-muted">No data</span>;

  return (
    <article data-setting={`env-${link.id}`} className="flex flex-col rounded-[14px] bg-card">
      <header className="flex items-center gap-3 px-4 pt-4 pb-3">
        <span
          className={`grid size-9 shrink-0 place-items-center rounded-[9px] bg-canvas shadow-[0_0_0_1px_var(--color-hairline)] text-icon`}
        >
          <EnvGlyph link={link} className="size-[18px]" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-[14px] leading-5 font-semibold tracking-[-0.01em]" title={link.name}>{link.name}</h3>
          </div>
          <p className="flex min-w-0 items-center gap-x-3 text-[12px] text-text-muted">
            {standing && (
              <span className="flex max-w-full shrink-0 items-center gap-1.5" title={standing.why}>
                <Dot tone={standing.tone} pulse={standing.pulse ?? false} />
                <span className="truncate">{standing.text}</span>
              </span>
            )}
            <span className="truncate" title={about}>
              {about}
            </span>
          </p>
        </div>
        <span className="flex shrink-0 items-center gap-1">
          <CardAction link={link} busy={busy} newer={newer} onUpdate={onUpdate} onReconnect={onReconnect} />
          <MachineMenu link={link} actions={actions} />
        </span>
      </header>
      <div className="flex flex-col gap-2 px-4 pb-3 empty:hidden">{children}</div>
      <dl className="mx-4 grid grid-cols-1 gap-x-8 gap-y-3 border-t border-hairline py-3 @[560px]:grid-cols-[1.2fr_1fr_1fr]">
        <Stat label="Version">
          <Version link={link} newer={newer} />
        </Stat>
        <Stat label="CPU" sub={live && info ? `${info.load.toFixed(2)} on ${plural(info.cpus, "core")}` : null} chart>
          {live && samples.length > 0 ? (
            <Sparkline
              samples={samples}
              value={(sample) => sample.cpuPercent / 100}
              format={(sample) => `${Math.round(sample.cpuPercent)}%`}
            />
          ) : (
            dash
          )}
        </Stat>
        <Stat label="Memory" sub={live ? memorySub(last, info) : null} chart>
          {live && samples.length > 0 ? (
            <Sparkline
              samples={samples}
              value={(sample) => (sample.memTotal > 0 ? sample.memUsed / sample.memTotal : 0)}
              format={(sample) => `${bytes(sample.memUsed)} of ${bytes(sample.memTotal)} (${Math.round((sample.memUsed / Math.max(sample.memTotal, 1)) * 100)}%)`}
            />
          ) : (
            dash
          )}
        </Stat>
      </dl>
    </article>
  );
}

/** A label over its value, with at most one muted line under it. A `chart` keeps the sparkline's height before its first sample. */
function Stat({ label, sub, chart = false, children }: { label: string; sub?: ReactNode; chart?: boolean; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-[12px] text-text-muted">{label}</dt>
      <dd className={`flex ${chart ? "min-h-8" : "min-h-5"} min-w-0 flex-wrap items-center gap-1.5 text-[13px]`}>{children}</dd>
      {sub && <dd className="flex min-w-0 items-center gap-1.5 truncate text-[12px] text-text-muted">{sub}</dd>}
    </div>
  );
}

/** What crewd runs there; with an update, what it runs and what it goes to. */
function Version({ link, newer }: { link: EnvLink; newer: string | null }) {
  if (!link.version) return <span className="text-text-muted">Unknown</span>;
  if (!newer || newer === link.version) return <span className="tabular-nums">{link.version}</span>;
  return (
    <span className="tabular-nums">
      <s>{link.version}</s> → {newer}
    </span>
  );
}

function memorySub(sample: MachineSample | undefined, info: EnvLink["info"]): string | null {
  if (sample && sample.memTotal > 0) return `${bytes(sample.memUsed)} of ${bytes(sample.memTotal)} used`;
  if (info) return memory(info.memoryTotal, info.memoryAvailable);
  return null;
}

/** The one thing to do about a machine, or what is being done to it. All well shows nothing. */
function CardAction({
  link,
  busy,
  newer,
  onUpdate,
  onReconnect,
}: {
  link: EnvLink;
  busy: Busy | null;
  newer: string | null;
  onUpdate: (() => void) | undefined;
  onReconnect: () => void;
}) {
  if (busy)
    return (
      <span className="flex items-center gap-1.5 pr-1 text-[12px] text-text-muted">
        <LoaderCircleIcon className="size-3.5 animate-spin motion-reduce:animate-none" />
        {busy.label}…
      </span>
    );
  if (link.status === "offline" && !link.mismatch) return link.id === LOCAL ? null : <RowAction label="Try again" onClick={onReconnect} />;
  return newer && onUpdate ? <RowAction label="Update" onClick={onUpdate} /> : null;
}

/** Something on a card that keeps the accounts from being used, and the way past it. */
function CardNote({ title, action, children }: { title: string; action?: ReactNode; children?: ReactNode }) {
  return (
    <div role="status" className="flex items-start gap-2.5 rounded-lg bg-canvas px-3 py-2 shadow-[0_0_0_1px_var(--color-hairline)]">
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-warning" />
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <p>{title}</p>
        {children && <p className="text-[12px] text-text-muted">{children}</p>}
      </div>
      {action && <div className="-my-1 flex shrink-0 items-center self-center">{action}</div>}
    </div>
  );
}

/** A change of Central cut half way: what it waits for, and another try. Its own try counts as a change too, so it stays mounted through one. */
function Unfinished({ line, changing }: { line: string; changing: boolean }) {
  const [trying, setTrying] = useState(false);
  const [failed, setFailed] = useState(false);
  const retry = async () => {
    setTrying(true);
    setFailed(false);
    await finishMove().catch(() => setFailed(true));
    setTrying(false);
  };
  if (changing && !trying) return null;
  return (
    <CardNote
      title="Move not finished"
      action={trying ? <span className="crew-shimmer px-2 text-[12.5px]">Trying…</span> : <RowAction label="Try again" onClick={() => void retry()} />}
    >
      {line}
      {failed && !trying && " Still no answer."}
    </CardNote>
  );
}

/**
 * A history chart over the daemon's own samples (0–1 of capacity). Moving over
 * it scrubs a marker along the timeline and shows that sample's real time and
 * reading.
 */
function Sparkline({
  samples,
  value,
  format,
}: {
  samples: MachineSample[];
  value: (sample: MachineSample) => number;
  format: (sample: MachineSample) => string;
}) {
  const w = 120;
  const h = 28;
  const [at, setAt] = useState<number | null>(null);
  const [now] = useState(() => Date.now());
  const first = samples[0]!.at;
  const lastAt = samples[samples.length - 1]!.at;
  const span = lastAt - first;
  const x = (sample: MachineSample) => (span > 0 ? ((sample.at - first) / span) * w : w);
  const y = (sample: MachineSample) => h - 2 - Math.min(Math.max(value(sample), 0), 1) * (h - 4);
  const points = samples.map((sample) => `${x(sample).toFixed(1)},${y(sample).toFixed(1)}`);
  const picked = at !== null ? samples[Math.min(at, samples.length - 1)]! : null;
  const time = (sample: MachineSample) =>
    sample === samples[samples.length - 1] && now - sample.at < 90_000
      ? "Now"
      : new Date(sample.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const scrub = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const target = first + Math.min(Math.max((e.clientX - box.left) / box.width, 0), 1) * span;
    let best = 0;
    samples.forEach((sample, index) => {
      if (Math.abs(sample.at - target) < Math.abs(samples[best]!.at - target)) best = index;
    });
    setAt(best);
  };
  const minutes = Math.max(Math.round(span / 60_000), 1);
  return (
    <span className="relative -mx-1 inline-flex px-1 py-0.5">
      <svg
        width={w}
        height={h}
        viewBox={`0 0 ${w} ${h}`}
        role="img"
        aria-label={`Last ${minutes} minutes, now ${format(samples[samples.length - 1]!)}`}
        className="touch-none text-accent"
        onPointerMove={scrub}
        onPointerLeave={() => setAt(null)}
      >
        {samples.length > 1 && (
          <polyline points={points.join(" ")} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
        )}
        {samples.length === 1 && <circle cx={w} cy={y(samples[0]!)} r={2} fill="currentColor" />}
        {picked && (
          <>
            <line x1={x(picked)} x2={x(picked)} y1={0} y2={h} stroke="currentColor" strokeWidth={1} opacity={0.35} />
            <circle cx={x(picked)} cy={y(picked)} r={3} fill="currentColor" stroke="var(--color-card)" strokeWidth={1.5} />
          </>
        )}
      </svg>
      {picked && (
        <span
          role="tooltip"
          style={{ left: x(picked) + 4 }}
          className="pointer-events-none absolute bottom-full z-50 mb-1.5 -translate-x-1/2 rounded-lg bg-accent px-2 py-1 text-[12px] leading-4 whitespace-nowrap text-inverse shadow-float"
        >
          <span className="mr-1.5 text-inverse/70">{time(picked)}</span>
          {format(picked)}
        </span>
      )}
    </span>
  );
}

function MachineMenu({ link, actions }: { link: EnvLink; actions: Action[] }) {
  return (
    <Menu.Root>
      <Menu.Trigger render={<IconButton icon={EllipsisIcon} label={`More for ${link.name}`} className="data-popup-open:bg-hover" />} />
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="end" sideOffset={4} className="z-50">
          <Menu.Popup className={PANEL}>
            {actions.map((action) => (
              <div key={action.label}>
                {action.danger && <Menu.Separator className="mx-2 my-1 h-px bg-hairline" />}
                <Menu.Item
                  disabled={action.disabled ?? false}
                  onClick={action.run}
                  className={`${ROW} data-disabled:opacity-40 ${action.danger ? "text-danger" : ""}`}
                >
                  <action.icon className={`size-4 ${action.danger ? "" : "text-icon"}`} />
                  {action.label}
                </Menu.Item>
              </div>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

function TailnetState({ tailnet, available }: { tailnet: Tailnet | null; available: boolean }) {
  if (!available) return <span className="text-[12px] text-text-muted">Only in the app</span>;
  if (!tailnet) return <span className="text-[12px] text-text-muted">Checking…</span>;
  // All well says who it is signed in as, and nothing more.
  if (tailnet.state === "running") return <span className="text-[12px] text-text-muted">{tailnet.account ?? "Connected"}</span>;
  const Glyph = tailnet.state === "error" ? CircleAlertIcon : TriangleAlertIcon;
  return (
    <span className="flex items-center gap-1.5 text-[12px] text-text-muted">
      <Glyph className={`size-3.5 shrink-0 ${tailnet.state === "error" ? "text-danger" : "text-warning"}`} />
      {tailnet.message ?? "Not running"}
    </span>
  );
}

/* ── Dialogs ────────────────────────────────────────────────────────── */

type Edit = { name: string; ssh: string; user: string };

/** A machine's name, and how ssh reaches it: a host name or an address. */
function EditDialog({ link, onClose, onSave }: { link: EnvLink; onClose: () => void; onSave: (edit: Edit) => Promise<void> }) {
  const [name, setName] = useState(link.name);
  const [ssh, setSsh] = useState(link.ssh ?? link.host ?? "");
  const [user, setUser] = useState(link.user ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  async function save() {
    const next = { name: name.trim(), ssh: ssh.trim(), user: user.trim() };
    if (!next.name || !next.ssh) {
      setError(!next.name ? "It needs a name." : "It needs an SSH host.");
      return;
    }
    setSaving(true);
    try {
      await onSave(next);
      toast("Saved");
      onClose();
    } catch (reason) {
      setError(message(reason));
      setSaving(false);
    }
  }
  return (
    <Alert open onDismiss={onClose} title={`Edit ${link.name}`} description="SSH is only for installs, updates and logs." error={error}>
      <form
        className="flex flex-col gap-3 px-4 pb-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Field label="Name" hint="How it appears in Crew.">
          <TextInput value={name} onChange={(event) => setName(event.target.value)} autoFocus onFocus={(event) => event.currentTarget.select()} />
        </Field>
        <div className="grid grid-cols-[1fr_8rem] gap-3">
          <Field label="SSH host" hint="A host name or IP address.">
            <TextInput value={ssh} onChange={(event) => setSsh(event.target.value)} className="font-mono text-[12.5px]" />
          </Field>
          <Field label="SSH user" hint="Leave blank for the default.">
            <TextInput value={user} onChange={(event) => setUser(event.target.value)} />
          </Field>
        </div>
        <button type="submit" hidden />
      </form>
      <AlertActions>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" loading={saving} onClick={() => void save()}>
          Save
        </Button>
      </AlertActions>
    </Alert>
  );
}

/** An update that stops something: sessions at work, which it waits for unless told not to, or Central's accounts. */
function JobDialog({
  link,
  working,
  job,
  central,
  onClose,
  onNow,
  onLater,
}: {
  link: EnvLink;
  working: number;
  job: Job;
  central: boolean;
  onClose: () => void;
  onNow: () => void;
  onLater: () => void;
}) {
  const [waiting, setWaiting] = useState(true);
  const verb = { update: "Update", reinstall: "Reinstall", restart: "Restart" }[job];
  const name = link.id === LOCAL ? "this Mac" : link.name;
  // An update can wait for them; a restart is asked for to happen now.
  const waits = working > 0 && job !== "restart";
  const busy = working > 0 ? `${plural(working, "session")} ${working === 1 ? "is" : "are"} working there.` : "";
  const cut = working > 0 && !waits && !central ? `${working === 1 ? "Its turn stops" : "Their turns stop"} now.` : "";
  const cost = central ? "It’s your Central: sessions on it stop, and your accounts pause on every machine until it’s back." : "";
  return (
    <Alert
      open
      onDismiss={onClose}
      title={`${verb} ${job === "update" ? name : `Crew on ${name}`}?`}
      description={[busy, cut, cost].filter(Boolean).join(" ")}
    >
      {waits && (
        <label className="mx-4 mb-4 flex cursor-pointer items-center gap-4 rounded-xl bg-card px-3.5 py-2.5">
          <span className="flex min-w-0 flex-1 flex-col">
            <span>Wait for {working === 1 ? "it" : "them"} to finish</span>
            <span className="text-[12px] text-text-muted">Otherwise {working === 1 ? "its turn stops" : "their turns stop"} now.</span>
          </span>
          <Switch checked={waiting} onChange={setWaiting} />
        </label>
      )}
      <AlertActions>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" onClick={waits && waiting ? onLater : onNow}>
          {verb}
        </Button>
      </AlertActions>
    </Alert>
  );
}

/** Central isn't removed: the accounts and the workspaces of every machine live on it. Its change takes them along. */
function CentralStaysDialog({ link, onClose, onChange }: { link: EnvLink; onClose: () => void; onChange: () => void }) {
  return (
    <Alert
      open
      onDismiss={onClose}
      title="Change Central first"
      description={`${link.name} is your Central, so your accounts are on it. Pick another machine to keep them, then remove this one.`}
    >
      <AlertActions>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" onClick={onChange}>
          Change Central
        </Button>
      </AlertActions>
    </Alert>
  );
}

/** The app's confirmation, with the one thing removing also decides: whether ~/.crew goes too. */
function RemoveDialog({
  link,
  workspaces,
  onClose,
  onRemove,
}: {
  link: EnvLink;
  workspaces: number;
  onClose: () => void;
  onRemove: (wipe: boolean) => Promise<void>;
}) {
  const [wipe, setWipe] = useState(false);
  // Read when it runs: the confirmation stays the same object while the switch moves.
  const wiping = useRef(false);
  const [confirm] = useState<Confirm>(() => ({
    title: `Remove ${link.name}?`,
    // What stays, then what goes.
    description: `Files on ${link.name} stay.${
      workspaces === 1 ? " Its workspace is removed." : workspaces > 1 ? ` Its ${workspaces} workspaces are removed.` : ""
    }`,
    action: "Remove",
    onConfirm: () =>
      onRemove(wiping.current).catch((reason: unknown) => {
        throw new Error(message(reason));
      }),
  }));
  return (
    <ConfirmDialog confirm={confirm} onAsk={onClose} onClose={onClose}>
      <label className="mx-4 mb-4 flex cursor-pointer items-center gap-4 rounded-xl bg-card px-3.5 py-2.5">
        <span className="flex min-w-0 flex-1 flex-col">
          <span>Delete app data</span>
          <span className="text-[12px] text-text-muted">Sessions, transcripts and routines.</span>
        </span>
        <Switch
          checked={wipe}
          onChange={(next) => {
            wiping.current = next;
            setWipe(next);
          }}
        />
      </label>
    </ConfirmDialog>
  );
}

function LogsDialog({ link, onClose }: { link: EnvLink; onClose: () => void }) {
  const host = remotesHost();
  const local = link.id === LOCAL;
  const now = useNow(30_000);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const body = useRef<HTMLDivElement>(null);

  // Opened from a menu, focus is still back on the page: take it, so Escape reaches the dialog.
  useEffect(() => body.current?.focus(), []);
  // The newest lines are the ones that matter.
  useEffect(() => {
    const el = body.current;
    if (el && text) el.scrollTop = el.scrollHeight;
  }, [text]);

  const read = useCallback(
    () =>
      host?.logs(link.id).then(
        (next) => {
          setError(null);
          setText(next.trim() || "No log lines yet.");
        },
        (reason: unknown) => setError(message(reason)),
      ),
    [host, link.id],
  );
  useEffect(() => void read(), [read]);
  const load = () => {
    setText(null);
    setCopied(false);
    void read();
  };
  const state = standingOf(link, { relay: false, newer: null, alone: false, seen: { online: null, at: null }, now });

  return (
    <Overlay onClose={onClose} width="w-[760px]" label={`${link.name} logs`}>
      <DialogHeader
        onClose={onClose}
        mark={
          <span className="grid size-10 shrink-0 place-items-center rounded-[10px] bg-card">
            <ScrollTextIcon className="size-5 text-icon" />
          </span>
        }
        title={link.name}
        subtitle={
          <span className="flex items-center gap-2">
            Logs
            {state && <Chip tone={state.tone} dot={false}>{state.text}</Chip>}
          </span>
        }
      />
      <div ref={body} tabIndex={-1} className="min-h-40 flex-1 overflow-auto bg-canvas px-4 py-3 outline-none">
        {error ? (
          <p className="text-[12px] text-danger">{error}</p>
        ) : text === null ? (
          <p className="text-[12px] text-text-muted">{local ? "Reading the log…" : "Reading over SSH…"}</p>
        ) : (
          <pre className="font-mono text-[11px] leading-relaxed whitespace-pre-wrap" data-selectable>
            {text}
          </pre>
        )}
      </div>
      <DialogFooter>
        <Button variant="ghost" icon={RefreshCwIcon} onClick={load}>
          Refresh
        </Button>
        <Button
          variant="ghost"
          icon={CopyIcon}
          disabled={!text}
          onClick={() => {
            if (!text) return;
            void navigator.clipboard.writeText(text).then(() => setCopied(true));
          }}
        >
          {copied ? "Copied" : "Copy"}
        </Button>
      </DialogFooter>
    </Overlay>
  );
}

/* ── Text ───────────────────────────────────────────────────────────── */

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** "just now", "5 min ago", "2 h ago", "3 d ago". */
function ago(at: number, now: number): string {
  const seconds = Math.max(Math.round((now - at) / 1000), 0);
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

function memory(total: number, available: number | null | undefined): string {
  if (available == null) return bytes(total);
  return `${bytes(available)} free of ${bytes(total)}`;
}

function bytes(value: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = value;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size >= 10 || index === 0 ? size.toFixed(0) : size.toFixed(1)} ${units[index] ?? "B"}`;
}
