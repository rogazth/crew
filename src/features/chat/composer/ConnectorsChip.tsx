import { Menu } from "@base-ui/react/menu";
import { Suspense, useEffect, useRef, useState } from "react";
import { ahead, useAhead } from "../../../kit/ahead";
import { appLogo } from "../../../kit/appLogos";
import { Chip } from "../../../kit/Chip";
import { heldAt } from "../../../kit/heldAt";
import { Logo } from "../../../kit/Logo";
import { useHasLogo } from "../../../kit/lostLogos";
import { MenuPopup } from "../../../kit/Menu";
import { envOfSession } from "../../../lib/client/registry";
import type { Account } from "../../../lib/connectors";
import { appsFor, popularApps } from "../../../lib/popularApps";
import { keepConnectors, keeperOf, readConnectors, useConnectors } from "../../../state/connectors";
import { toField } from "../../../state/fieldFocus";
import { pageOf } from "../../../state/newSessions";
import { readPopularApps, usePopularApps } from "../../../state/popularApps";
import { useSessions } from "../../../state/sessions";
import { goInSettings, openSettings } from "../../../state/settings";
import { isIn, logoOf } from "./apps";
import "./apps.css";
import { followWidth } from "./logoRow";
import { useTurns } from "./useTurns";

/** How many logos the tray shows. */
const SHOWN = 3;
/** Its words are never cut, on a phone either, where the buttons of the tray have a least width of their own. */
const LOOK = { picture: null, "aria-label": "Apps", className: "apps-chip flex-initial", style: { minWidth: "min-content" } };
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
  // What it says changes with what is done in its menu, which stays where it opened.
  const chip = useRef<HTMLButtonElement>(null);
  const [place, setPlace] = useState<ReturnType<typeof heldAt>>();
  const turns = useTurns(env, workspaceId);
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

  const hasLogo = useHasLogo();
  const { shown } = appsFor(pageOf(sessionId), apps ?? KNOWN);
  const used = accounts.filter((account) => isIn(account, workspaceId, turns.wanted));
  // With none on here, those there are to turn on. Two accounts of an app are one logo.
  const from = used.length > 0 ? used : accounts;
  // One with no logo is only in the menu, where its name is.
  const each = from
    .filter(({ connector }, at) => from.findIndex((other) => other.connector === connector) === at)
    .map(({ id, connector, logo }) => ({ key: id, name: connector, image: logoOf({ connector, logo }) }))
    .filter(({ image }) => hasLogo(image));
  const more = used.length > 0 ? each.length - SHOWN : 0;
  const face = (
    <Said more={more}>
      {accounts.length > 0
        ? each.slice(0, SHOWN)
        : shown.map(({ key, name }) => ({ key, name, image: appLogo(name) }))}
    </Said>
  );

  if (accounts.length === 0 && lost === 0 && !open) {
    // They are kept where nothing can be connected from here: that page says where.
    if (away)
      return (
        <Chip {...LOOK} onClick={() => manage()}>
          {face}
        </Chip>
      );
    // Its place is kept: what else is in the tray does not give way as it comes.
    if (!read || !apps)
      return (
        <Chip {...LOOK} className="invisible flex-initial">
          {face}
        </Chip>
      );
  }
  return (
    <Menu.Root
      open={open}
      modal={false}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) return;
        if (chip.current) setPlace(heldAt(chip.current));
        turns.forget();
        // What is known may be old: another window, or an agent, changed it since.
        void readConnectors(env);
      }}
    >
      <Menu.Trigger ref={chip} render={<Chip {...LOOK} />}>{face}</Menu.Trigger>
      <MenuPopup label="Apps" side="top" align="end" stays anchor={place} className="w-72">
        <Suspense fallback={<span className="h-40" />}>
          <MENU.Part
            sessionId={sessionId}
            envId={env}
            workspaceId={workspaceId}
            apps={apps ?? KNOWN}
            turns={turns}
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

type SaidProps = { more: number; children: readonly { key: string; name: string; image: string | null }[] };

/** The word, and the logos after it, if any: with no room for them side by side they go one over another (apps.css). */
const Said = ({ more, children }: SaidProps) => (
  <>
    <span className="flex-none">Apps</span>
    <span ref={followWidth} hidden={children.length === 0} className="apps-logos" style={{ gridTemplateColumns: `${"minmax(11px, 23px) ".repeat(Math.max(children.length - 1, 0))}16px auto` }}>
      {children.map(({ key, name, image }) => (
        <span key={key} className="apps-logo">
          <Logo name={name} image={image} size={16} />
        </span>
      ))}
      {more > 0 && <span className="pl-1.5 text-label leading-4 font-medium">+{more}</span>}
    </span>
  </>
);
