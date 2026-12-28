import { Menu } from "@base-ui/react/menu";
import { useEffect, useRef, useState } from "react";
import { followHeight } from "../../../kit/followHeight";
import { Glide } from "../../../kit/Glide";
import { Icon } from "../../../kit/Icon";
import { useHasLogo } from "../../../kit/lostLogos";
import { MenuHead } from "../../../kit/Menu";
import { LIST } from "../../../kit/popup";
import type { Account } from "../../../lib/connectors";
import { appsFor, type App } from "../../../lib/popularApps";
import { showApps } from "../../../state/appsShown";
import { keeperOf, useConnectors, type Accounts, type LostAccount } from "../../../state/connectors";
import { pageOf } from "../../../state/newSessions";
import { AddNew, CouldNot } from "./AddNew";
import { AppName } from "./AppName";
import { AppPicture } from "./AppPicture";
import { AppsFan, type Card } from "./AppsFan";
import { APP_PART, isIn, logoOf, stayBeside } from "./apps";
import { LostLine } from "./ConnectApps";
import { OwnApp } from "./OwnApp";
import { Taken } from "./Taken";
import type { Turns } from "./useTurns";
import { matches, MOUSE } from "../../../lib/media";

const NONE: Accounts = { list: [], lost: [], keys: {}, problem: null };

type AppsMenuProps = {
  sessionId: string;
  envId: string;
  workspaceId: string;
  apps: readonly App[];
  turns: Turns;
  /** To Settings, or to the page of one there. */
  onSettings: (key?: string) => void;
};

/** The apps this workspace uses, and beside them, what it could. */
export default function AppsMenu({ sessionId, envId, workspaceId, apps, turns: { wanted, turn, failed }, onSettings }: AppsMenuProps) {
  const accounts = useConnectors((state) => state[keeperOf(envId)]) ?? NONE;
  const all: (Account | LostAccount)[] = [...accounts.list, ...accounts.lost].sort(byName);
  const isOn = (account: Account) => isIn(account, workspaceId, wanted);
  const here = all.filter(isOn);
  // Those that are there already: any other makes its room as it comes.
  const [still, setStill] = useState<ReadonlySet<string>>(() => new Set(here.map(({ id }) => id)));
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => showApps(envId), [envId]);

  const hasLogo = useHasLogo();
  const empty = here.length === 0;
  const rows = empty ? [] : all.filter((account) => isOn(account) || leaving.has(account.id));
  const isTwice = ({ id, connector }: Account) => rows.some((other) => other.id !== id && other.connector === connector);
  const missing = all.filter((account) => !isOn(account));
  const remove = (account: Account) => {
    const next = here[here.indexOf(account) + 1];
    // With the last one there is no list for it to leave.
    setLeaving((now) => (here.length > 1 ? new Set([...now, account.id]) : new Set()));
    setStill((now) => new Set([...now].filter((id) => id !== account.id)));
    void turn(account, false);
    if (!adding) requestAnimationFrame(() => light(place.current, next && `[data-app="${CSS.escape(next.id)}"] [data-x]`));
  };

  return (
    // It grows upward: its foot is what stays.
    <div ref={place} data-fan="" className="apps-menu flex flex-col justify-end overflow-hidden transition-[height] duration-200 ease-out">
      <div ref={followHeight} className="relative flex flex-none flex-col gap-px">
        {/* While what is beside is open the lit line is there. Here lines come over the one that was, which the menu knows by its number. */}
        {!adding && <Glide />}
        {empty ? (
          <div className="flex flex-col pb-1.5 text-center">
            <AppsFan cards={cardsOf(all, apps, sessionId).filter(({ logo }) => hasLogo(logo))} />
            <span className="px-2.5 font-medium">{all.length > 0 ? "Bring your apps in" : "Connect your first app"}</span>
          </div>
        ) : (
          <>
            <div className="flex flex-none items-center justify-between pr-1.5">
              <MenuHead>Apps in this workspace</MenuHead>
              <Menu.Item
                aria-label="Manage connectors"
                data-tip="Manage connectors"
                className={`${APP_PART} size-6 text-t3 hover:bg-on hover:text-t1 data-highlighted:bg-on data-highlighted:text-t1`}
                {...stayBeside(adding, () => onSettings())}
              >
                <Icon name="settings" size={14} />
              </Menu.Item>
            </div>
            <div className={`${LIST} max-h-[min(388px,calc(var(--available-height)-92px))]!`}>
              {rows.map((account) => {
                if (!isOn(account))
                  return (
                    <Taken key={account.id} onGone={() => setLeaving((now) => new Set([...now].filter((id) => id !== account.id)))}>
                      <AppPicture name={account.connector} image={logoOf(account)} />
                      <AppName account={account} twice={isTwice(account)} />
                    </Taken>
                  );
                const comes = !still.has(account.id);
                const problem = failed[account.id];
                const said = problem && !problem.on ? <CouldNot {...problem} /> : null;
                const row = {
                  twice: isTwice(account),
                  beside: adding,
                  onRemove: () => remove(account),
                  ...(comes && { className: "apps-came overflow-hidden", ref: bringIn, onAnimationEnd: () => setStill((now) => new Set([...now, account.id])) }),
                };
                return "standing" in account ? (
                  <LostLine key={account.id} envId={envId} account={account} failed={said} {...row} />
                ) : (
                  <OwnApp key={account.id} account={account} {...row}>
                    {said}
                  </OwnApp>
                );
              })}
            </div>
          </>
        )}
        {/* One place for both states: what is beside is the same one as it goes from one to the other. */}
        {/* Not one of the lines: no light goes to it. */}
        <div data-fans="" className="mt-1.5 mb-1 flex-none">
          <AddNew
            workspaceId={workspaceId}
            apps={apps}
            free={missing}
            keys={accounts.keys}
            failed={failed}
            onAdd={(account) => void turn(account, true)}
            onSettings={onSettings}
            onOpenChange={(open) => {
              setAdding(open);
              if (!open) requestAnimationFrame(() => lightAgain(place.current));
            }}
          />
        </div>
      </div>
    </div>
  );
}

/** The keys go to that line, or to the one that adds. */
function light(place: HTMLElement | null, line = "[aria-haspopup]") {
  const menu = place?.closest<HTMLElement>("[role=menu][data-open]");
  if (!menu) return;
  menu.focus({ preventScroll: true });
  menu.querySelector<HTMLElement>(line)?.focus({ preventScroll: true });
}

/** Back from what was beside, its line is lit, unless the pointer is on another. */
function lightAgain(place: HTMLElement | null) {
  const { activeElement } = document;
  const menu = place?.closest("[role=menu]");
  if ((matches(MOUSE) && menu?.querySelector("[data-highlighted]:hover")) || !(menu?.contains(activeElement) || activeElement === document.body)) return;
  light(place);
}

/** In a long list, one that comes is brought into sight. Only its list scrolls: the menu is still growing. */
function bringIn(line: HTMLElement | null) {
  const list = line?.parentElement;
  if (!line || !list) return;
  const follow = () => {
    list.scrollTop = Math.min(line.offsetTop, Math.max(list.scrollTop, line.offsetTop + line.offsetHeight - list.clientHeight));
  };
  follow();
  line.addEventListener("animationend", follow, { once: true });
}

const byName = (a: Account, b: Account) => a.connector.localeCompare(b.connector) || a.who.localeCompare(b.who);

/** The person's own first. With few, the best known make up the hand. */
function cardsOf(accounts: readonly Account[], apps: readonly App[], sessionId: string): Card[] {
  const { shown, offered } = appsFor(pageOf(sessionId), apps);
  const own = accounts.filter(({ connector }, at) => accounts.findIndex((other) => other.connector === connector) === at).map(({ connector, logo }) => ({ name: connector, logo: logoOf({ connector, logo }) }));
  const known = [...new Set([...shown, ...offered])].map(({ name }) => ({ name, logo: logoOf({ connector: name, logo: null }) }));
  return [...own, ...known.filter(({ name }) => !own.some((one) => one.name === name))];
}
