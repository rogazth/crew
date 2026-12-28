import { Menu } from "@base-ui/react/menu";
import { Children, Suspense, useEffect, useState, type ReactNode } from "react";
import { ahead, useAhead } from "../../../kit/ahead";
import { appLogo } from "../../../kit/appLogos";
import { Chip } from "../../../kit/Chip";
import { Logo } from "../../../kit/Logo";
import { MenuPopup } from "../../../kit/Menu";
import { envOfSession } from "../../../lib/client/registry";
import type { Account } from "../../../lib/connectors";
import { appsFor, popularApps, type App } from "../../../lib/popularApps";
import { keepConnectors, keeperOf, readConnectors, useConnectors } from "../../../state/connectors";
import { toField } from "../../../state/fieldFocus";
import { pageOf } from "../../../state/newSessions";
import { readPopularApps, usePopularApps } from "../../../state/popularApps";
import { useSessions } from "../../../state/sessions";
import { goInSettings, openSettings } from "../../../state/settings";
import { isIn, logoOf } from "./apps";

/** How many logos the tray shows. */
const SHOWN = 3;
const NONE: Account[] = [];
/** While whoever keeps the accounts has not said which it builds in, or can't be asked. */
const KNOWN = popularApps([]);
const MENU = ahead(() => import("./AppsMenu"));

/** The apps the chat's workspace uses, or with none, those there are to use. It opens to change them. */
export function ConnectorsChip({ sessionId }: { sessionId: string }) {
  const env = envOfSession(sessionId);
  const workspaceId = useSessions((state) => state.rows[sessionId]?.workspaceId ?? "");
  const accounts = useConnectors((state) => state[keeperOf(env)]?.list) ?? NONE;
  const lost = useConnectors((state) => state[keeperOf(env)]?.lost.length) ?? 0;
  const read = useConnectors((state) => state[keeperOf(env)] !== undefined);
  const away = useConnectors((state) => Boolean(state[keeperOf(env)]?.problem));
  const apps = usePopularApps(env);
  const [open, setOpen] = useState(false);
  // While it is open it stays what it was: what is over it does not move.
  const [held, setHeld] = useState<Account[] | null>(null);
  useEffect(() => {
    keepConnectors(env);
    readPopularApps(env);
  }, [env]);
  useAhead(MENU);
  const manage = (inside: string | null = null) => {
    // Back from there, the keys are in the field, where the person was writing.
    toField(sessionId);
    openSettings("connectors", env);
    if (inside) goInSettings(inside);
  };

  const { shown } = appsFor(pageOf(sessionId), apps ?? KNOWN);
  const said = held ?? accounts;
  const used = said.filter((account) => isIn(account, workspaceId));
  // With none on here, those there are to turn on. Two accounts of an app are one logo.
  const from = used.length > 0 ? used : said;
  const each = from.filter(({ connector }, at) => from.findIndex((other) => other.connector === connector) === at);
  const words = used.length > 0 ? undefined : "Connect apps";
  const more = words ? 0 : each.length - SHOWN;
  const face = (
    <Said words={words}>
      {said.length > 0 ? each.slice(0, SHOWN).map(({ id, connector, logo }) => <Logo key={id} name={connector} image={logoOf({ connector, logo })} size={16} />) : logosOf(shown)}
      {more > 0 && <span className="text-label font-medium">+{more}</span>}
    </Said>
  );

  if (accounts.length === 0 && lost === 0 && !held) {
    // They are kept where nothing can be connected from here: that page says where.
    if (away)
      return (
        <Chip picture={null} className="flex-initial" onClick={() => manage()}>
          {face}
        </Chip>
      );
    // Its place is kept: what else is in the tray does not give way as it comes.
    if (!read || !apps)
      return (
        <Chip picture={null} className="invisible flex-initial">
          {face}
        </Chip>
      );
  }
  const label = words ?? "Connectors";
  return (
    <Menu.Root
      open={open}
      modal={false}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) return;
        setHeld(accounts);
        // What it was may be old: another window, or an agent, changed it since.
        void readConnectors(env).then(() => setHeld((was) => was && (useConnectors.getState()[keeperOf(env)]?.list ?? NONE)));
      }}
      onOpenChangeComplete={(next) => next || setHeld(null)}
    >
      <Menu.Trigger render={<Chip aria-label={label} data-tip={label} picture={null} className="flex-initial" />}>{face}</Menu.Trigger>
      <MenuPopup label={label} side="top" align="end" stays className="w-72">
        <Suspense fallback={<span className="h-40" />}>
          <MENU.Part
            sessionId={sessionId}
            envId={env}
            workspaceId={workspaceId}
            apps={apps ?? KNOWN}
            onSettings={(key) => {
              setOpen(false);
              manage(key);
            }}
          />
        </Suspense>
      </MenuPopup>
    </Menu.Root>
  );
}

const logosOf = (apps: readonly App[]) => apps.map(({ key, name }) => <Logo key={key} name={name} image={appLogo(name)} size={16} />);

/** The logos, and before them the words that go first where there is no room. With no logo the words stay: the chip would say nothing. */
function Said({ words, children }: { words: string | undefined; children: ReactNode }) {
  const logos = Children.toArray(children).length > 0;
  return (
    <>
      {words && <span className={`truncate ${logos ? "write-apps-words mr-1" : ""}`}>{words}</span>}
      {logos && <span className="flex flex-none items-center gap-[7px]">{children}</span>}
    </>
  );
}
