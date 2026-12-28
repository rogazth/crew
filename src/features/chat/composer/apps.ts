import { appLogo } from "../../../kit/appLogos";
import type { Account } from "../../../lib/connectors";
import { crewHost } from "../../../lib/host";
import { iconSrc } from "../../../lib/icons";

/** What comes with Crew is there at once; the rest, from the app's own copy of it. */
export const logoOf = ({ connector, logo }: Pick<Account, "connector" | "logo">) => appLogo(connector) ?? (logo && iconSrc(logo, crewHost() !== undefined));

export const isIn = ({ workspaces }: Pick<Account, "workspaces">, workspaceId: string) => workspaces === null || workspaces.includes(workspaceId);

/** A line of an app in a menu, with room for its logo on its tile. */
export const APP_LINE = "group/item relative flex h-9 flex-none items-center gap-2.5 rounded-r2 pr-2.5 pl-1.5 text-left outline-none";

/** What a press on such a line does, at its end: it is always there, and stands out in the one that is lit. */
export const APP_WAY = "flex-none text-label font-medium text-t3 transition-colors duration-120 group-data-highlighted/item:text-t1";
