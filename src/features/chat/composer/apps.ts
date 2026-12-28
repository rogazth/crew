import type { MouseEvent } from "react";
import { appLogo } from "../../../kit/appLogos";
import type { Account } from "../../../lib/connectors";
import { crewHost } from "../../../lib/host";
import { iconSrc } from "../../../lib/icons";

/** What comes with Crew is there at once; the rest, from the app's own copy of it. */
export const logoOf = ({ connector, logo }: Pick<Account, "connector" | "logo">) => appLogo(connector) ?? (logo && iconSrc(logo, crewHost() !== undefined));

/** `wanted`: what was asked for and is not kept yet, by the account's id. */
export const isIn = ({ id, workspaces }: Pick<Account, "id" | "workspaces">, workspaceId: string, wanted: Readonly<Record<string, boolean>>) => wanted[id] ?? (workspaces === null || workspaces.includes(workspaceId));

/** A line of an app in a menu, with room for its logo on its tile. */
export const APP_LINE = "group/item relative flex h-9 flex-none items-center gap-2.5 rounded-r2 pr-2.5 pl-1.5 text-left outline-none";

/** On a part of a line that is pressed by itself. The light of the menu is for whole lines. */
export const APP_PART = "no-drag grid flex-none place-items-center rounded-r2 outline-none transition-colors duration-120";

type Handled = MouseEvent & { preventBaseUIHandler: () => void };

/** A press on a part of a line, which does not take the keys from what is open beside the menu. */
export const stayBeside = (beside: boolean, onPress: () => void) => ({
  onMouseDown: (event: MouseEvent) => beside && event.preventDefault(),
  onMouseMove: (event: Handled) => beside && event.preventBaseUIHandler(),
  onClick: (event: Handled) => {
    if (beside) event.preventBaseUIHandler();
    onPress();
  },
});
