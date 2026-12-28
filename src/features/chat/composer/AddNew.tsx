import { Menu } from "@base-ui/react/menu";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { Icon } from "../../../kit/Icon";
import { MenuFound, MenuSub } from "../../../kit/Menu";
import { Spinner } from "../../../kit/Signal";
import { accountsIn, groupsOf, keyOfConnector, keyOfSource, nameOfServer, type Source } from "../../../lib/connectorEntries";
import type { Account } from "../../../lib/connectors";
import type { App } from "../../../lib/popularApps";
import { lookInCatalog, useCatalog } from "../../../state/connectorCatalog";
import { useFlows } from "../../../state/connecting";
import { useConnectorList } from "../../../state/connectorList";
import { AppName } from "./AppName";
import { AppPicture } from "./AppPicture";
import { APP_LINE, APP_WAY, logoOf } from "./apps";
import { AppLine } from "./ConnectApps";

/** An app that can be connected. `strangers`: not from who makes the app; it is read about first. */
export type NewApp = { key: string; name: string; source: Source; logo: string | null; strangers: string | null };

type AddNewProps = {
  workspaceId: string;
  apps: readonly App[];
  /** Connected already, and not of this workspace. */
  free: readonly Account[];
  /** What each account is of, by its id. */
  keys: Readonly<Record<string, string>>;
  button: boolean;
  onAdd: (account: Account) => void;
  onSettings: (key: string) => void;
  onOpenChange: (open: boolean) => void;
};

/** What this workspace could have: the accounts that are connected already, and then every app there is to connect. */
export function AddNew({ button, onOpenChange, ...rest }: AddNewProps) {
  const [typed, setTyped] = useState("");
  return (
    <MenuSub level picture={<Icon name="plus" size={15} />} name="Add new" button={button} find={{ hint: "Search apps", value: typed, onChange: setTyped }} className="w-72" onOpenChange={onOpenChange}>
      <Found typed={typed} onType={setTyped} {...rest} />
    </MenuSub>
  );
}

type FoundProps = Omit<AddNewProps, "onOpenChange" | "button"> & { typed: string; onType: (typed: string) => void };

function Found({ typed, onType, workspaceId, apps, free, keys, onAdd, onSettings }: FoundProps) {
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
    .filter(({ key, source }) => key === keyOfSource(source) && !known.some((app) => app.key === key))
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
      {own.map((account) => {
        const line = (
          <>
            <AppPicture name={account.connector} image={logoOf(account)} />
            <AppName account={account} whose />
            <span className={APP_WAY}>Add</span>
          </>
        );
        if (!free.includes(account))
          return (
            <Taken key={account.id} onGone={() => setTaken((now) => now.filter(({ id }) => id !== account.id))}>
              {line}
            </Taken>
          );
        return (
          <Menu.Item key={account.id} closeOnClick={false} label={account.connector} aria-label={`Add ${account.connector}, ${account.who}`} title={account.who} className={APP_LINE} onClick={() => add(account)}>
            {line}
          </Menu.Item>
        );
      })}
      {more.map((app) =>
        isDone(app.key) && !(app.key in gone) ? (
          <Taken key={app.key} onGone={() => setGone((now) => ({ ...now, [app.key]: wanted }))}>
            <AppPicture name={app.name} image={logoOf({ connector: app.name, logo: app.logo })} />
            <span className="truncate">{app.name}</span>
          </Taken>
        ) : (
          <AppLine
            key={app.key}
            app={app}
            again={countOf(app.key) > 0}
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

/** A line that is of the workspace now. It is nothing to press any more: the keys are on the next. */
function Taken({ onGone, children }: { onGone: () => void; children: ReactNode }) {
  const onStill = useEffectEvent(onGone);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) onStill();
  }, []);
  return (
    <span aria-hidden className={`${APP_LINE} apps-taken overflow-hidden`} onAnimationEnd={onGone}>
      {children}
    </span>
  );
}
