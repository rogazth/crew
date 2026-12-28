import { Menu } from "@base-ui/react/menu";
import { useState, type ReactNode } from "react";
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
import { APP_LINE, APP_WAY, logoOf } from "./apps";

const SAID = { opening: null, landing: null, waiting: "Finish in your browser", key: "Asks for a key", failed: "Could not connect" } as const;

type AppLineProps = {
  app: NewApp;
  /** The workspace may have it already: this is for one account more. */
  again: boolean;
  workspaceId: string;
  onSettings: (key: string) => void;
  onStart: () => void;
};

/** An app that is connected with a press, for the workspace of the chat. How it goes is said in its line. */
export function AppLine({ app: { key, name, source, logo, strangers }, again, workspaceId, onSettings, onStart }: AppLineProps) {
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
    <Menu.Item closeOnClick={false} label={name} aria-label={`Connect ${name}`} aria-busy={busy || undefined} className={APP_LINE} onClick={press}>
      <AppPicture name={name} image={logoOf({ connector: name, logo })} />
      <span className={`truncate ${said ? "flex-none" : ""}`}>{name}</span>
      <Stage said={said ?? strangers ?? (again ? "Another account" : null)} bad={stage === "failed"} />
      {busy ? (
        <Spinner />
      ) : waiting ? (
        <GiveUp name={name} onClick={() => leave(key)} />
      ) : (
        <span className={APP_WAY}>{strangers || stage === "key" ? "View" : "Connect"}</span>
      )}
    </Menu.Item>
  );
}

const Stage = ({ said, bad }: { said: string | null; bad: boolean }) => (
  <span role="status" title={said ?? undefined} className={`min-w-0 flex-1 truncate text-label ${bad ? "text-bad" : "text-t3"}`}>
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

const WRONG = { out: "Signed out", failed: "Not answering", waits: "Waiting for another machine" } as const;

/** An account the workspace has and can't use, with what mends it. */
export function LostLine({ envId, account, name }: { envId: string; account: LostAccount; name: ReactNode }) {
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
  const said = flow?.stage === "failed" ? (flow.problem ?? SAID.failed) : waiting ? SAID.waiting : WRONG[standing];
  const way = { out: "Sign in", failed: "Try again", waits: null }[standing];
  const press = () => {
    if (waiting) openPageAgain(key);
    else if (way && !busy) void mend();
  };
  return (
    <Menu.Item closeOnClick={false} label={connector} aria-label={`${way ?? said}: ${connector}, ${who}`} aria-busy={busy || undefined} title={who} className={APP_LINE} onClick={press}>
      <span className="opacity-60">
        <AppPicture name={connector} image={logoOf(account)} />
      </span>
      {name}
      <span role="status" title={said} className={`max-w-36 flex-none truncate text-label ${flow?.stage === "failed" ? "text-bad" : "text-t3"}`}>
        {way && !waiting && flow?.stage !== "failed" ? null : said}
      </span>
      {busy ? <Spinner /> : waiting ? <GiveUp name={connector} onClick={() => leave(key)} /> : way && <span className="flex h-6 flex-none items-center rounded-r2 bg-card px-2 text-label font-medium shadow-lift">{way}</span>}
    </Menu.Item>
  );
}
