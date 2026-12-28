import { ahead } from "../../kit/ahead";
import type { IconName } from "../../kit/Icon";
import { PRETENDS } from "../../lib/pretend";

type Section = {
  id: string;
  name: string;
  icon: IconName;
  /** Its code, which comes when it is first opened. */
  page: ReturnType<typeof ahead<object>>;
  /** It starts another group of the list, with a space over it. */
  apart?: boolean;
  /** A phone has none of what is in it. */
  notOnPhone?: boolean;
};

/** Acted out until crewd keeps what is chosen in them. */
const ACTED: readonly Section[] = PRETENDS
  ? [
      { id: "appearance", name: "Appearance", icon: "theme", page: ahead(() => import("./appearance/Appearance.pretend")), apart: true },
      { id: "notifications", name: "Notifications", icon: "notifications", page: ahead(() => import("./notifications/Notifications.pretend")) },
      { id: "shortcuts", name: "Shortcuts", icon: "shortcuts", page: ahead(() => import("./shortcuts/Shortcuts.pretend")), notOnPhone: true },
    ]
  : [];

/** What Settings has, in the order of its list. One is added here and nowhere else. */
const SECTIONS: readonly [Section, ...Section[]] = [
  { id: "connectors", name: "Connectors", icon: "connectors", page: ahead(() => import("./connectors/Connectors")) },
  { id: "devices", name: "Devices", icon: "responsive", page: ahead(() => import("./machines/Devices")) },
  { id: "providers", name: "Providers", icon: "providers", page: ahead(() => import("./providers/Providers")) },
  ...ACTED,
];

/** The same, seen from one workspace: a section of its own settings (features/workspace/settings), which the shell hands them. */
export const FOR_WORKSPACE = {
  connectors: ahead<{ workspaceId: string }>(() => import("./connectors/InWorkspace")),
  machines: ahead<{ workspaceId: string }>(() => import("./machines/InWorkspace")),
};

export const sections = (phone: boolean): readonly Section[] => (phone ? SECTIONS.filter(({ notOnPhone }) => !notOnPhone) : SECTIONS);
/** The one with that id, or the first. */
export const sectionOf = (id: string | null): Section => SECTIONS.find((section) => section.id === id) ?? SECTIONS[0];
