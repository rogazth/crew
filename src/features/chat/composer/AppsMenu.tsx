import { Menu } from "@base-ui/react/menu";
import { useEffect, useRef, useState } from "react";
import { followHeight } from "../../../kit/followHeight";
import { Glide } from "../../../kit/Glide";
import { MenuHead, MenuItem, MenuLine } from "../../../kit/Menu";
import { LIST } from "../../../kit/popup";
import { SwitchLook } from "../../../kit/Switch";
import type { Account } from "../../../lib/connectors";
import { appsFor, type App } from "../../../lib/popularApps";
import { showApps } from "../../../state/appsShown";
import { sayProblem } from "../../../state/composer";
import { turnAccount } from "../../../state/composerConnectors";
import { keeperOf, useConnectors, type Accounts, type LostAccount } from "../../../state/connectors";
import { pageOf } from "../../../state/newSessions";
import { AddNew } from "./AddNew";
import { AppName } from "./AppName";
import { AppPicture } from "./AppPicture";
import { AppsFan, type Card } from "./AppsFan";
import { APP_LINE, isIn, logoOf } from "./apps";
import { LostLine } from "./ConnectApps";

const NONE: Accounts = { list: [], lost: [], keys: {}, problem: null };

type AppsMenuProps = {
  sessionId: string;
  envId: string;
  workspaceId: string;
  apps: readonly App[];
  /** To Settings, or to the page of one there. */
  onSettings: (key?: string) => void;
};

/** The apps this workspace uses, and beside them, what it could. */
export default function AppsMenu({ sessionId, envId, workspaceId, apps, onSettings }: AppsMenuProps) {
  const accounts = useConnectors((state) => state[keeperOf(envId)]) ?? NONE;
  // What was asked for, until it is done.
  const [wanted, setWanted] = useState<Record<string, boolean>>({});
  const isOn = (account: Account) => wanted[account.id] ?? isIn(account, workspaceId);
  const [first] = useState(() => idsOf(accounts.list.filter(isOn)));
  // What is turned off stays, to be turned on again, until the menu is closed.
  const [had, setHad] = useState(first);
  const [adding, setAdding] = useState(false);
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => showApps(envId), [envId]);

  const turn = async (account: Account) => {
    const on = !isOn(account);
    setWanted((held) => ({ ...held, [account.id]: on }));
    if (!on) setHad((held) => new Set([...held, account.id]));
    try {
      await turnAccount(envId, workspaceId, account.id, on);
    } catch (failure) {
      sayProblem(sessionId, failure);
    }
    setWanted((held) => Object.fromEntries(Object.entries(held).filter(([id]) => id !== account.id)));
  };

  const here = accounts.list.filter((account) => had.has(account.id) || isOn(account));
  const rows: (Account | LostAccount)[] = [...here, ...accounts.lost.filter((account) => isIn(account, workspaceId))].sort(byName);
  const isTwice = ({ id, connector }: Account | LostAccount) => rows.some((other) => other.id !== id && other.connector === connector);
  const empty = rows.length === 0;
  // While what is beside is open the lit line is there. Here lines come over the one that was, which the menu knows by its number.
  const light = !adding && <Glide />;

  return (
    // It grows upward: its foot is what stays.
    <div ref={place} className="flex flex-col justify-end overflow-hidden transition-[height] duration-200 ease-out">
      <div ref={followHeight} className="relative flex flex-none flex-col gap-px">
        {light}
        {empty ? (
          <div className="flex flex-col text-center">
            <AppsFan cards={cardsOf(accounts.list, appsFor(pageOf(sessionId), apps))} />
            <span className="px-2.5 font-medium">{accounts.list.length > 0 ? "Bring your apps in" : "Connect your first app"}</span>
          </div>
        ) : (
          <>
            <MenuHead>Apps in this workspace</MenuHead>
            <div className={`${LIST} max-h-[min(388px,calc(var(--available-height)-136px))]!`}>
              {light}
              {rows.map((account) =>
                "standing" in account ? (
                  <LostLine key={account.id} envId={envId} account={account} name={<AppName account={account} whose={isTwice(account)} />} />
                ) : (
                  <Menu.CheckboxItem
                    key={account.id}
                    ref={first.has(account.id) ? undefined : bringIn}
                    checked={isOn(account)}
                    label={account.connector}
                    aria-label={`${account.connector}, ${account.who}`}
                    title={account.who}
                    className={APP_LINE}
                    onCheckedChange={() => void turn(account)}
                  >
                    <AppPicture name={account.connector} image={logoOf(account)} />
                    <AppName account={account} whose={isTwice(account)} />
                    <SwitchLook on={isOn(account)} />
                  </Menu.CheckboxItem>
                ),
              )}
            </div>
            <MenuLine />
          </>
        )}
        {/* One place for both states: what is beside is the same one as it goes from one to the other. */}
        <div className={empty ? "flex justify-center pt-3 pb-4" : "contents"}>
          <AddNew
            workspaceId={workspaceId}
            apps={apps}
            free={accounts.list.filter((account) => !here.includes(account))}
            keys={accounts.keys}
            button={empty}
            onAdd={(account) => void turn(account)}
            onSettings={onSettings}
            onOpenChange={(open) => {
              setAdding(open);
              if (!open) requestAnimationFrame(() => lightAgain(place.current));
            }}
          />
        </div>
        {!empty && (
          <MenuItem icon="settings" onClick={() => onSettings()}>
            Manage connectors
          </MenuItem>
        )}
      </div>
    </div>
  );
}

/** Back from what was beside, its line is lit, unless the pointer is on another. */
function lightAgain(place: HTMLElement | null) {
  const menu = place?.closest<HTMLElement>("[role=menu][data-open]");
  const { activeElement } = document;
  if (!menu || menu.querySelector("[data-highlighted]:hover") || !(menu.contains(activeElement) || activeElement === document.body)) return;
  menu.focus({ preventScroll: true });
  menu.querySelector<HTMLElement>("[aria-haspopup]")?.focus({ preventScroll: true });
}

/** In a long list, one that comes is brought into sight. Only its list scrolls: the menu is still growing. */
function bringIn(line: HTMLElement | null) {
  const list = line?.parentElement;
  if (!line || !list) return;
  list.scrollTop = Math.min(line.offsetTop, Math.max(list.scrollTop, line.offsetTop + line.offsetHeight - list.clientHeight));
}

const idsOf = (accounts: readonly Account[]): ReadonlySet<string> => new Set(accounts.map(({ id }) => id));
const byName = (a: Account, b: Account) => a.connector.localeCompare(b.connector) || a.who.localeCompare(b.who);
const oncePerApp = (accounts: readonly Account[]) => accounts.filter(({ connector }, at) => accounts.findIndex((other) => other.connector === connector) === at);

/** The person's own first. With few, the best known make up the hand. */
function cardsOf(accounts: readonly Account[], { shown, offered }: { shown: readonly App[]; offered: readonly App[] }): Card[] {
  const own = oncePerApp(accounts).map(({ connector, logo }) => ({ name: connector, logo: logoOf({ connector, logo }) }));
  const known = [...new Set([...shown, ...offered])].map(({ name }) => ({ name, logo: logoOf({ connector: name, logo: null }) }));
  return [...own, ...known.filter(({ name }) => !own.some((one) => one.name === name))];
}
