import { useEffect, useState, type ReactNode } from "react";
import { AppRow, AppRows, AppTile } from "../../../kit/AppRow";
import { Button } from "../../../kit/Button";
import { CopyButton } from "../../../kit/CopyButton";
import { Dialog, DialogTitle } from "../../../kit/Dialog";
import { Icon } from "../../../kit/Icon";
import { IconButton } from "../../../kit/IconButton";
import { StepStage } from "../../../kit/Steps";
import { LOCAL } from "../../../lib/client/registry";
import { PROVIDERS, providerName } from "../../../lib/models";
import { useMissingProviders } from "../../../state/installed";
import { machineName } from "../../../state/machines";
import { hasSeveral, useProviders, type SignInWay } from "../../../state/providerAccounts";
import { FlowLine } from "../flow/FlowLine";
import { ProviderTile } from "./ProviderTile";
import { SignInState } from "./SignInState";

const none = { on: false, question: "", onStay: () => {}, onDiscard: () => {} };
/** The one that has no sign in of its own page. */
const COMMAND = "opencode auth login";

/** One of the installs asked for: it goes, or why it could not be done. */
type Install = { goes: boolean; problem: string | null };

/** The one way to have another account: of a provider that has none, or one more of a provider that takes several. One is picked, put on this machine
 *  if none has it, and signed in to. */
export function AddProvider({ open, onClose }: { open: boolean; onClose: () => void }) {
  const accounts = useProviders((state) => state.accounts);
  const flows = useProviders((state) => state.flows);
  const ways = useProviders((state) => state.ways)!;
  const missing = useMissingProviders();
  const [picked, setPicked] = useState<string | null>(null);
  const [installs, setInstalls] = useState<Record<string, Install>>({});
  const [lands, setLands] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  const goTo = (id: string | null) => {
    setPicked(id);
    setLands(false);
  };
  // It goes as it was last, and comes from its first step.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) goTo(null);
  }

  useEffect(() => {
    if (!open || picked === null) return;
    const stop = useProviders.subscribe((now, before) => {
      if (now.flows[picked] || !before.flows[picked]) return;
      // It ends well by going from its last stage to none. Given up, one that began as it was picked goes back to the rest.
      if (before.flows[picked].stage === "landing") onClose();
      else if (now.ways!.waysOf(picked).length === 1) setPicked(null);
    });
    return () => {
      stop();
      useProviders.getState().ways?.leave(picked);
    };
  }, [open, picked, onClose]);

  const has = (id: string) => accounts.some(({ provider }) => provider === id);
  const isMissing = (id: string) => missing.includes(id) && !has(id);
  const offered = PROVIDERS.filter(({ id }) => !has(id) || hasSeveral(id)).toSorted((a, b) => Number(isMissing(a.id)) - Number(isMissing(b.id)));
  const install = async (id: string) => {
    const say = (one: Install) => setInstalls((now) => ({ ...now, [id]: one }));
    say({ goes: true, problem: null });
    say({ goes: false, problem: await ways.install(id) });
  };
  const pick = (id: string) => {
    goTo(id);
    const each = ways.waysOf(id);
    if (!isMissing(id) && each.length === 1) ways.signIn({ provider: id }, each[0]!);
  };

  const signs = picked !== null && !isMissing(picked);
  const each = picked === null ? [] : ways.waysOf(picked);
  const name = picked === null ? "" : providerName(picked);
  const stage = picked === null ? undefined : flows[picked]?.stage;
  // Its last stage stays until the dialog is gone.
  if (stage !== undefined && lands !== (stage === "landing")) setLands(!lands);
  const now = picked === null ? "pick" : !signs ? "install" : stage || lands ? "flow" : each.length === 0 ? "command" : "ways";
  const [was, setWas] = useState(now);
  if (open && was !== now) setWas(now);
  const step = open ? now : was;
  return (
    <Dialog
      open={open}
      label="Add provider"
      width={440}
      tall={340}
      head={
        <div className="flex min-w-0 items-center gap-1.5">
          {picked !== null && step !== "flow" && <IconButton icon="back" label="Back" className="-ml-1.5" onClick={() => goTo(null)} />}
          <DialogTitle>{picked === null ? "Add provider" : signs ? `Sign in to ${name}` : `Install ${name}`}</DialogTitle>
        </div>
      }
      foot={null}
      onLeave={onClose}
      asks={none}
      goesOn={() => false}
    >
      <StepStage of={picked === null ? "pick" : "sign"} back={picked === null}>
        <div className="@container px-5 pt-3 pb-4">
          {step === "pick" && (
            <AppRows label="Providers" wide>
              {offered.map(({ id, name }) => (
                <AppRow
                  key={id}
                  logo={<ProviderTile id={id} />}
                  name={name}
                  line={has(id) ? "Another account" : isMissing(id) ? (installs[id]?.goes ? "Installing" : "Not installed") : null}
                  onOpen={() => pick(id)}
                >
                  <Icon name="chevron-right" className="text-t3" />
                </AppRow>
              ))}
            </AppRows>
          )}
          {step === "install" && <InstallStep name={name} now={installs[picked!]} onInstall={() => void install(picked!)} />}
          {step === "ways" && <WayRows each={each} onWay={(way) => ways.signIn({ provider: picked! }, way)} />}
          {step === "command" && (
            <Said words="Run this in a terminal">
              <span className="flex items-center gap-2 rounded-r2 bg-box py-1.5 pr-1.5 pl-3">
                <code className="min-w-0 flex-1 text-code wrap-anywhere text-t1 select-text">{COMMAND}</code>
                <CopyButton text={COMMAND} label="Copy the command" />
              </span>
            </Said>
          )}
          {step === "flow" && (
            <div className="py-2">{stage ? <SignInState flowKey={picked!} name={name} /> : <FlowLine says="Signing in" />}</div>
          )}
        </div>
      </StepStage>
    </Dialog>
  );
}

const Said = ({ words, children }: { words: string; children: ReactNode }) => (
  <div className="flex flex-col gap-3 pt-1 pb-1">
    <p className="text-t2">{words}</p>
    {children}
  </div>
);

function InstallStep({ name, now, onInstall }: { name: string; now: Install | undefined; onInstall: () => void }) {
  if (now?.goes)
    return (
      <div className="py-2">
        <FlowLine says={`Installing on ${machineName(LOCAL)}`} />
      </div>
    );
  if (now?.problem)
    return (
      <div className="py-2">
        <FlowLine failed says={now.problem}>
          <Button small onClick={onInstall}>
            Try again
          </Button>
        </FlowLine>
      </div>
    );
  return (
    <Said words={`${name} is not installed on any machine`}>
      <Button look="main" className="self-start" onClick={onInstall}>
        Install on {machineName(LOCAL)}
      </Button>
    </Said>
  );
}

const WAYS: Record<SignInWay, { name: string; icon: "web" | "key" }> = {
  browser: { name: "In your browser", icon: "web" },
  key: { name: "With an API key", icon: "key" },
};

const WayRows = ({ each, onWay }: { each: readonly SignInWay[]; onWay: (way: SignInWay) => void }) => (
  <AppRows label="Ways to sign in" wide>
    {each.map((way) => (
      <AppRow
        key={way}
        logo={
          <AppTile>
            <Icon name={WAYS[way].icon} />
          </AppTile>
        }
        name={WAYS[way].name}
        line={null}
        onOpen={() => onWay(way)}
      >
        <Icon name="chevron-right" className="text-t3" />
      </AppRow>
    ))}
  </AppRows>
);
