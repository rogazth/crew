import { Menu } from "@base-ui/react/menu";
import { useEffect, useState, type ReactNode } from "react";
import { Icon } from "../../../kit/Icon";
import { MenuFound, MenuHead, MenuSub } from "../../../kit/Menu";
import { PRESS } from "../../../kit/press";
import { Spinner } from "../../../kit/Signal";
import { accountsIn, groupsOf, keyOfConnector, keyOfSource, nameOfServer, type Source } from "../../../lib/connectorEntries";
import type { Account } from "../../../lib/connectors";
import type { App } from "../../../lib/popularApps";
import { lookInCatalog, useCatalog } from "../../../state/connectorCatalog";
import { useFlows } from "../../../state/connecting";
import { useConnectorList } from "../../../state/connectorList";
import { AppName } from "./AppName";
import { AppPicture } from "./AppPicture";
import { APP_LINE, logoOf } from "./apps";
import { AppLine } from "./ConnectApps";
import { Taken } from "./Taken";
import type { Failure } from "./useTurns";
import { matches, MOUSE } from "../../../lib/media";

/** An app that can be connected. `strangers`: not from who makes the app; it is read about first. */
export type NewApp = { key: string; name: string; source: Source; logo: string | null; strangers: string | null };

type AddNewProps = {
  workspaceId: string;
  apps: readonly App[];
  /** Connected already, and not of this workspace. */
  free: readonly Account[];
  /** What each account is of, by its id. */
  keys: Readonly<Record<string, string>>;
  failed: Readonly<Record<string, Failure>>;
  onAdd: (account: Account) => void;
  onSettings: (key: string) => void;
  onOpenChange: (open: boolean) => void;
};

/** What this workspace could have: the accounts that are connected already, and then every app there is to connect. */
export function AddNew({ onOpenChange, ...rest }: AddNewProps) {
  const [typed, setTyped] = useState("");
  return (
    <MenuSub
      level
      picture={<Icon name="plus" size={14} className="text-t3" />}
      name="Add new"
      // The kit's raised button (kit/Button.tsx), which here opens something.
      trigger={`apps-add no-drag flex h-8 flex-none items-center gap-[7px] rounded-r2 px-3 font-medium whitespace-nowrap shadow-lift outline-offset-[1.5px] outline-t3 focus-visible:outline-1 ${PRESS}`}
      find={{ hint: "Search apps", value: typed, onChange: setTyped }}
      className="w-72"
      onOpenChange={(open, details) => {
        // What is pressed in a line of the workspace's leaves this as it is.
        if (!open && details.reason === "outside-press" && (details.event.target as Element | null)?.closest?.("[data-app]")) details.cancel();
        else onOpenChange(open);
      }}
    >
      <Found typed={typed} onType={setTyped} {...rest} />
    </MenuSub>
  );
}

type FoundProps = Omit<AddNewProps, "onOpenChange"> & { typed: string; onType: (typed: string) => void };

function Found({ typed, onType, workspaceId, apps, free, keys, failed, onAdd, onSettings }: FoundProps) {
  const connectors = useConnectorList((list) => list.connectors);
  const builtins = useConnectorList((list) => list.builtins);
  const listed = useConnectorList((list) => list.state);
  const flows = useFlows();
  const { servers, query, state } = useCatalog();
  const wanted = typed.trim();
  useEffect(() => {
    if (listed === "ready") lookInCatalog(wanted);
  }, [listed, wanted]);

  /** How many accounts there are of an app. */
  const countOf = (key: string) =>
    new Set([...Object.keys(keys).filter((id) => keys[id] === key), ...connectors.filter((one) => keyOfConnector(one) === key).flatMap((one) => accountsIn(one).map(({ id }) => id))]).size;
  // How many there were when one more was begun, and what was looked for when its line went.
  const [begun, setBegun] = useState<Record<string, number>>(() => Object.fromEntries(Object.keys(flows).map((key) => [key, countOf(key)])));
  const [gone, setGone] = useState<Record<string, string>>({});
  const [taken, setTaken] = useState<readonly Account[]>([]);

  const has = (...texts: string[]) => texts.some((text) => text.toLowerCase().includes(wanted.toLowerCase()));
  const own = [...free, ...taken.filter(({ id }) => !free.some((one) => one.id === id))].filter(({ connector, who }) => has(connector, who)).sort(byName);
  // The best known are there at once, before the catalog has answered.
  const known: NewApp[] = apps.filter(({ name }) => has(name)).map((app) => ({ ...app, logo: null, strangers: null }));
  const answered = (query ?? "") === wanted;
  const found = answered ? servers : servers.filter((server) => has(nameOfServer(server)));
  const held = Object.fromEntries(connectors.map((one) => [keyOfConnector(one), "free" as const]));
  const rest: NewApp[] = groupsOf({ connectors, builtins, servers: found }, { show: "available", query: wanted, found: wanted !== "", held })
    .flatMap(({ entries }) => entries)
    // Found by one of its accounts, it is that account that was looked for.
    .filter(({ key, name, source }) => key === keyOfSource(source) && !known.some((app) => app.key === key) && (!(key in held) || has(name)))
    .map(({ key, name, source, logo, trusted, maker }) => ({ key, name, source, logo, strangers: trusted ? null : maker }));
  const isDone = (key: string) => countOf(key) > (begun[key] ?? Infinity);
  // One that has an account is there for another only when it is looked for.
  const more = [...known, ...rest].filter(({ key }) => ((isDone(key) && !(key in gone)) || (wanted ? gone[key] !== wanted : countOf(key) === 0 || key in flows)));

  const add = (account: Account) => {
    setTaken((now) => [...now, account]);
    onAdd(account);
    // What was looked for is all there: the rest is next.
    if (own.length + more.length === 1) onType("");
  };
  const none = state === "failed" || listed === "failed" ? "Could not load the apps" : answered && state === "ready" ? "Nothing found" : null;
  return (
    // As high with few as with many: what is typed does not move the field.
    <MenuFound className="h-[min(332px,calc(var(--available-height)-52px))]">
      <Head words="Already connected" shown={own.length > 0} leaving={!own.some((account) => free.includes(account))} />
      {own.map((account) => {
        const line = (
          <>
            <AppPicture name={account.connector} image={logoOf(account)} />
            <AppName account={account} twice={own.some((other) => other.id !== account.id && other.connector === account.connector)} />
            {failed[account.id]?.on && <CouldNot {...failed[account.id]!} />}
          </>
        );
        if (!free.includes(account))
          return (
            <TakenHere key={account.id} onGone={() => setTaken((now) => now.filter(({ id }) => id !== account.id))}>
              {line}
            </TakenHere>
          );
        return (
          <Menu.Item key={account.id} closeOnClick={false} label={account.connector} aria-label={`Add ${account.connector}, ${account.who}`} title={account.who} className={APP_LINE} onClick={() => add(account)}>
            {line}
          </Menu.Item>
        );
      })}
      <Head words="All apps" shown={more.length > 0} leaving={more.every(({ key }) => isDone(key) && !(key in gone))} />
      {more.map((app) =>
        isDone(app.key) && !(app.key in gone) ? (
          <TakenHere key={app.key} onGone={() => setGone((now) => ({ ...now, [app.key]: wanted }))}>
            <AppPicture name={app.name} image={logoOf({ connector: app.name, logo: app.logo })} />
            <span className="truncate">{app.name}</span>
          </TakenHere>
        ) : (
          <AppLine
            key={app.key}
            app={app}
            workspaceId={workspaceId}
            onSettings={onSettings}
            onStart={() => {
              setBegun((now) => ({ ...now, [app.key]: countOf(app.key) }));
              setGone((now) => Object.fromEntries(Object.entries(now).filter(([key]) => key !== app.key)));
            }}
          />
        ),
      )}
      {own.length + more.length === 0 && (
        <span role="status" className="grid flex-1 place-items-center text-t3">
          {none ?? <Spinner />}
        </span>
      )}
    </MenuFound>
  );
}

const byName = (a: Account, b: Account) => a.connector.localeCompare(b.connector) || a.who.localeCompare(b.who);

/** It leaves with the last of its lines. */
const Head = ({ words, shown, leaving }: { words: string; shown: boolean; leaving: boolean }) =>
  shown && (
    <div className={`flex h-[27px] flex-none flex-col overflow-hidden ${leaving ? "apps-taken" : ""}`}>
      <MenuHead>{words}</MenuHead>
    </div>
  );

/** What could not be saved, in the line it is about. */
export const CouldNot = ({ on, why }: Failure) => (
  <span role="alert" title={why} className="flex-none text-label text-bad">
    {on ? "Could not add" : "Could not remove"}
  </span>
);

/** A line that is of the workspace now: the keys are on the one that takes its place. */
function TakenHere(props: { onGone: () => void; children: ReactNode }) {
  return (
    <span ref={lightNext} className="contents">
      <Taken {...props} />
    </span>
  );
}

function lightNext(gone: HTMLElement | null) {
  const list = gone?.parentElement;
  if (!gone || !list || (matches(MOUSE) && list.querySelector("[data-highlighted]:hover"))) return;
  const lines = [...list.querySelectorAll("[role=menuitem]")];
  const next = lines.find((line) => gone.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING) ?? lines.at(-1);
  // The list lights what the pointer moves over, and has no other way to be told.
  requestAnimationFrame(() => next?.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })));
}
