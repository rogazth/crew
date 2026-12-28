import { Menu } from "@base-ui/react/menu";
import { useState, type ComponentProps, type ReactNode } from "react";
import { IconButton } from "../../../kit/IconButton";
import { Spinner } from "../../../kit/Signal";
import { whenListed } from "../../../state/appsShown";
import { connect, flowOfAccount, leave, openPageAgain, signInAgain, useFlows } from "../../../state/connecting";
import { reachAgain } from "../../../state/connectorAccounts";
import { connectorOf } from "../../../state/connectorList";
import { readConnectors, type LostAccount } from "../../../state/connectors";
import { useWorkspaces } from "../../../state/workspaces";
import type { NewApp } from "./AddNew";
import { AppPicture } from "./AppPicture";
import { APP_LINE, APP_PART, logoOf, stayBeside } from "./apps";
import { OwnApp } from "./OwnApp";

const SAID = { opening: null, landing: null, waiting: "Finish in your browser", key: "Asks for a key", failed: "Could not connect" } as const;

type AppLineProps = {
  app: NewApp;
  workspaceId: string;
  onSettings: (key: string) => void;
  onStart: () => void;
};

/** An app that is connected with a press, for the workspace of the chat. How it goes is said in its line. */
export function AppLine({ app: { key, name, source, logo, strangers }, workspaceId, onSettings, onStart }: AppLineProps) {
  const flow = useFlows((flows) => flows[key]);
  const several = useWorkspaces((state) => state.list.length > 1);
  /** Pressed, and whoever keeps them has not answered yet, or did not. */
  const [before, setBefore] = useState<"opening" | "failed" | null>(null);
  const start = async () => {
    setBefore("opening");
    const listed = await whenListed();
    setBefore(listed ? null : "failed");
    if (!listed) return;
    onStart();
    connect(source, { workspaces: several ? [workspaceId] : null });
  };
  const stage = flow?.stage ?? before;
  const said = flow?.stage === "failed" ? (flow.problem ?? SAID.failed) : stage ? SAID[stage] : null;
  const busy = stage === "opening" || stage === "landing";
  const waiting = stage === "waiting";
  const press = () => {
    if (busy) return;
    if (waiting) openPageAgain(key);
    else if (strangers || stage === "key") onSettings(key);
    else void start();
  };
  return (
    <Menu.Item closeOnClick={false} label={name} aria-label={`${strangers ? "View" : "Connect"} ${name}`} aria-busy={busy || undefined} className={APP_LINE} onClick={press}>
      <AppPicture name={name} image={logoOf({ connector: name, logo })} />
      <span className={said ? "max-w-[60%] flex-none truncate" : "min-w-0 flex-1 truncate"}>{name}</span>
      <Stage said={said} bad={stage === "failed"} />
      {busy && <Spinner />}
      {waiting && <GiveUp name={name} onClick={() => leave(key)} />}
    </Menu.Item>
  );
}

const Stage = ({ said, bad }: { said: string | null; bad: boolean }) => (
  <span role="status" title={said ?? undefined} className={said ? `min-w-0 flex-1 truncate text-label ${bad ? "text-bad" : "text-t3"}` : "contents"}>
    {said}
  </span>
);

/** Its line opens the page again: this one lets go of it. */
const GiveUp = ({ name, onClick }: { name: string; onClick: () => void }) => (
  <IconButton
    icon="x"
    label={`Cancel ${name}`}
    tabIndex={-1}
    className="-mr-1 size-6!"
    onClick={(event) => {
      event.stopPropagation();
      onClick();
    }}
  />
);

const WRONG = { out: null, failed: null, waits: "Waiting for another machine" } as const;

type LostLineProps = { envId: string; account: LostAccount; failed: ReactNode } & Pick<ComponentProps<typeof OwnApp>, "twice" | "beside" | "className" | "onRemove" | "onAnimationEnd" | "ref">;

/** An account the workspace has and can't use, with what mends it. */
export function LostLine({ envId, account, failed, ...rest }: LostLineProps) {
  const { id, connector, who, standing } = account;
  const key = flowOfAccount(id);
  const flow = useFlows((flows) => flows[key]);
  const [asking, setAsking] = useState(false);
  const mend = async () => {
    setAsking(true);
    const held = (await whenListed()) ? connectorOf(id)?.accounts.find((one) => one.id === id) : undefined;
    if (held && standing === "out") signInAgain(held);
    else if (held) await reachAgain(held);
    if (standing === "failed") await readConnectors(envId);
    setAsking(false);
  };
  const waiting = flow?.stage === "waiting";
  const busy = asking || flow?.stage === "opening" || flow?.stage === "landing";
  const problem = flow?.stage === "failed" ? (flow.problem ?? SAID.failed) : null;
  const way = waiting ? SAID.waiting : { out: "Sign in", failed: "Try again", waits: null }[standing];
  const press = () => {
    if (waiting) openPageAgain(key);
    else if (!busy) void mend();
  };
  return (
    <OwnApp account={account} off {...rest} {...(waiting && { x: { label: `Cancel ${connector}`, onPress: () => leave(key) } })}>
      {failed ?? (
        <span role="status" title={problem ?? undefined} className={`max-w-24 flex-none truncate text-label ${problem ? "text-bad" : "text-t3"}`}>
          {problem ?? (way ? null : WRONG[standing])}
        </span>
      )}
      {busy ? (
        <Spinner />
      ) : (
        way && (
          <Menu.Item
            closeOnClick={false}
            label={way}
            aria-label={`${way}: ${connector}, ${who}`}
            className={`${APP_PART} h-6 px-2 text-label font-medium ${waiting ? "text-t2 hover:bg-on data-highlighted:bg-on" : "bg-card shadow-lift hover:bg-[color-mix(in_srgb,var(--card),var(--t1)_6%)] data-highlighted:bg-[color-mix(in_srgb,var(--card),var(--t1)_6%)]"}`}
            {...stayBeside(rest.beside, press)}
          >
            {way}
          </Menu.Item>
        )
      )}
    </OwnApp>
  );
}
