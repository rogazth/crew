// The connect dialog, the same small frame as a connector's: opened by Install,
// it starts the sign-in at once, one row that moves through its stages, then
// goes to the connector's page. A server that refuses Crew's sign-in says so
// here, in the daemon's words. A built-in whose siblings have an account
// signed in first offers it ("Continue as …"), so a second Google app asks
// Google only for its own access. With more than one workspace, which ones
// it's for is asked first (workspaces.tsx).
import { AlertCircleIcon, GlobeIcon, PlusIcon, UserRoundIcon, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../../chrome/kit";
import { Dialog, DialogFooter, DialogGroup, DialogHeader, DialogRow } from "./dialog";
import { hostOf, ui } from "./lib";
import { brandOf, brandOfServer, type Brand } from "./brand";
import { ServiceMark } from "./mark";
import { accountOfFlow, actions, cancelFlow, connectorOf, familyIdentities, getState, subscribeConnectors, useIntegrations, type FlowStage, type Source } from "./store";
import { CONTINUE_SIGN_IN } from "../../../lib/signInPage";
import { InstallWorkspacesDialog } from "./workspaces";
import { showFailure } from "../../../hooks/useSessions";

const STAGE: Record<Exclude<FlowStage, "done" | "failed">, string> = {
  opening: "Opening sign-in…",
  waiting: CONTINUE_SIGN_IN,
  redeeming: "Finishing sign-in…",
};

function Glyph({ icon: Icon, tone = "text-icon" }: { icon: LucideIcon; tone?: string }) {
  return (
    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-surface shadow-[0_0_0_1px_var(--color-hairline)]">
      <Icon className={`size-4 ${tone}`} />
    </span>
  );
}

/** What the sheet shows before the connector exists: the registry's entry, or the URL typed. */
function brandOfSource(source: Source): Brand {
  if (source.kind === "registry") return brandOfServer(source.server);
  if (source.kind === "builtin") return { id: source.builtin.id, name: source.builtin.name, publisher: "Built in", logo: source.builtin.iconUrl };
  const host = hostOf(source.url);
  return { id: source.url, name: source.name ?? host, publisher: host, logo: null };
}

export function ConnectDialog({ source }: { source: Source }) {
  const s = useIntegrations();
  // A built-in asks which account first when its siblings have one it hasn't; picked, it signs in as that one.
  const offered = source.kind === "builtin" && source.loginHint === undefined ? familyIdentities(s, source.builtin) : [];
  const [choice] = useState(offered);
  if (source.workspaces === undefined && s.workspaces.length > 1) return <InstallWorkspacesDialog source={source} brand={brandOfSource(source)} />;
  if (choice.length > 0 && source.kind === "builtin") return <ChooseAccount source={source} identities={choice} />;
  return <Connecting source={source} />;
}

/** "Continue as …" for each account a sibling has, and a fresh sign-in. */
function ChooseAccount({ source, identities }: { source: Source & { kind: "builtin" }; identities: string[] }) {
  const brand = brandOfSource(source);
  const go = (loginHint: string | null) => ui.open({ kind: "connect", source: { ...source, loginHint } });
  const adding = !!connectorOf(useIntegrations(), `builtin:${source.builtin.id}`);
  const title = adding ? `Add an account to ${brand.name}` : `Install ${brand.name}`;
  return (
    <Dialog label={title}>
      <DialogHeader mark={<ServiceMark brand={brand} size={40} />} title={title} subtitle="Built in" />
      <DialogGroup title="Choose an account">
        {identities.map((identity) => (
          <button
            key={identity}
            type="button"
            onClick={() => go(identity)}
            className="-mx-3 block w-[calc(100%+1.5rem)] px-3 text-left outline-none transition-colors first:rounded-t-xl hover:bg-hover focus-visible:bg-hover"
          >
            <DialogRow icon={<Glyph icon={UserRoundIcon} />} title={`Continue as ${identity}`} subtitle={`Allow access to ${brand.name}`} />
          </button>
        ))}
        <button
          type="button"
          onClick={() => go(null)}
          className="flex h-12 w-full items-center gap-1.5 border-t border-hairline text-left text-text-muted outline-none transition-colors hover:text-text focus-visible:text-text"
        >
          <PlusIcon className="size-4" />
          Use another account
        </button>
      </DialogGroup>
      <DialogFooter>
        <Button variant="ghost" onClick={ui.close}>
          Cancel
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/** For a sign-in whose sheet was closed: nothing else says why it failed. */
function announceFailure(flowId: number, name: string) {
  const find = () => getState().flows.find((f) => f.id === flowId);
  if (find()?.stage === "failed") return;
  let stop: (() => void) | null = null;
  const watch = () => {
    const flow = find();
    if (flow && flow.stage !== "done" && flow.stage !== "failed") return;
    stop?.();
    if (flow?.stage === "failed") showFailure(`Couldn’t sign in to ${name}`, flow.error);
  };
  stop = subscribeConnectors(watch);
  watch();
}

function Connecting({ source }: { source: Source }) {
  const s = useIntegrations();
  const [made, setMade] = useState<{ connectorId: string; flowId: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const connector = connectorOf(s, made?.connectorId);
  const brand = connector ? brandOf(connector) : brandOfSource(source);
  const flow = s.flows.find((f) => f.id === made?.flowId);
  const account = accountOfFlow(s, made?.flowId);
  const connected = account?.state === "connected" && (!flow || flow.stage === "done") ? account : null;
  const stage: FlowStage = connected ? "done" : error || flow?.stage === "failed" ? "failed" : (flow?.stage ?? "opening");
  const why = error ?? flow?.error;
  // Closed mid-way, the sign-in goes on, and its tile shows it. Failed, nothing lands: stay where the install began.
  const close = () => (!made ? ui.close() : stage === "failed" ? ui.drop(made.connectorId) : ui.land(made.connectorId));
  // The sheet can close (Escape, the backdrop) while the daemon is still answering.
  const shown = useRef(true);
  const followed = useRef<{ connectorId: string; flowId: number } | null>(null);
  const name = brandOfSource(source).name;
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
      if (!followed.current) return;
      ui.show(followed.current.connectorId);
      announceFailure(followed.current.flowId, name);
    };
  }, [name]);
  // Given up on, nothing lands: the store takes back a connector installed for it.
  const cancel = () => {
    if (!made) return;
    followed.current = null;
    cancelFlow(made.flowId);
    ui.drop(made.connectorId);
  };
  const start = async () => {
    setError(null);
    try {
      const next = await actions.installAndConnect(source);
      if (!shown.current) return announceFailure(next.flowId, name);
      if (next.installed) ui.hide(next.connectorId);
      followed.current = { connectorId: next.connectorId, flowId: next.flowId };
      setMade(followed.current);
    } catch (failure) {
      if (shown.current) setError(failure instanceof Error ? failure.message : String(failure));
      else showFailure(`Couldn’t install ${name}`, failure);
    }
  };
  // Install already asked: the sign-in opens with the sheet, once (StrictMode mounts twice).
  const began = useRef(false);
  useEffect(() => {
    if (began.current) return;
    began.current = true;
    void start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Signed in, the sheet has nothing left to say: on to the connector's page.
  useEffect(() => {
    if (stage === "done" && made) ui.land(made.connectorId);
  }, [stage, made]);
  const title = `Install ${brand.name}`;
  return (
    <Dialog label={title}>
      <DialogHeader mark={<ServiceMark brand={brand} size={40} />} title={title} subtitle={brand.publisher} />

      {(stage === "opening" || stage === "waiting" || stage === "redeeming") && (
        <DialogGroup>
          <DialogRow icon={<Glyph icon={GlobeIcon} tone="text-info" />} title={<span className="crew-shimmer">{STAGE[stage]}</span>} />
        </DialogGroup>
      )}

      {stage === "failed" && (
        <DialogGroup>
          <DialogRow icon={<Glyph icon={AlertCircleIcon} tone="text-danger" />} title="Couldn’t sign in" subtitle={why} />
        </DialogGroup>
      )}

      <DialogFooter>
        {stage === "waiting" && (
          <Button variant="ghost" onClick={cancel}>
            Cancel sign-in
          </Button>
        )}
        {(stage === "opening" || stage === "waiting" || stage === "redeeming") && (
          <Button variant="ghost" onClick={close}>
            Close
          </Button>
        )}
        {stage === "failed" && (
          <>
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void start()}>
              Try again
            </Button>
          </>
        )}
      </DialogFooter>
    </Dialog>
  );
}
