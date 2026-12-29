import { ahead } from "../../kit/ahead";
import type { IconName } from "../../kit/Icon";
import { browserHost } from "../../lib/host";
import { DESIGNS } from "../../lib/pretend";

/** What is of the app itself, and what the agents have. */
type Group = "App" | "Agents";

type Section = {
  id: string;
  group: Group;
  name: string;
  icon: IconName;
  /** Its code, which comes when it is first opened. */
  page: ReturnType<typeof ahead<object>>;
  /** A phone has none of what is in it. */
  notOnPhone?: boolean;
  /** Whether there is any of it here. With none said there is. */
  offered?: () => boolean;
};

/** Only designs until crewd keeps what is chosen in them. */
const DESIGNED: readonly Section[] = DESIGNS
  ? [
      { id: "appearance", group: "App", name: "Appearance", icon: "theme", page: ahead(() => import("./appearance/Appearance.pretend")) },
      { id: "notifications", group: "App", name: "Notifications", icon: "notifications", page: ahead(() => import("./notifications/Notifications.pretend")) },
    ]
  : [];
const DESIGNED_AFTER: readonly Section[] = DESIGNS
  ? [
      { id: "shortcuts", group: "App", name: "Shortcuts", icon: "shortcuts", page: ahead(() => import("./shortcuts/Shortcuts.pretend")), notOnPhone: true },
    ]
  : [];

/** What Settings has, in the order of its list, those of a group together. One is added here and nowhere else. */
const SECTIONS: readonly [...Section[], Section] = [
  ...DESIGNED,
  { id: "browser", group: "App", name: "Browser", icon: "web", page: ahead(() => import("./browser/Browser")), offered: () => browserHost() !== null },
  ...DESIGNED_AFTER,
  { id: "about", group: "App", name: "About", icon: "info", page: ahead(() => import("./about/About")) },
  { id: "providers", group: "Agents", name: "Providers", icon: "providers", page: ahead(() => import("./providers/Providers")) },
  { id: "connectors", group: "Agents", name: "Connectors", icon: "connectors", page: ahead(() => import("./connectors/Connectors")) },
  { id: "usage", group: "Agents", name: "Usage", icon: "usage", page: ahead(() => import("./usage/Usage")) },
  { id: "devices", group: "Agents", name: "Devices", icon: "responsive", page: ahead(() => import("./machines/Devices")) },
];

/** The same, seen from one workspace: a section of its own settings (features/workspace/settings), which the shell hands them. */
export const FOR_WORKSPACE = {
  connectors: ahead<{ workspaceId: string }>(() => import("./connectors/InWorkspace")),
  machines: ahead<{ workspaceId: string }>(() => import("./machines/InWorkspace")),
};

/** Those there are here, by their groups. */
export function sectionGroups(phone: boolean): { group: Group; sections: Section[] }[] {
  const groups: { group: Group; sections: Section[] }[] = [];
  for (const section of SECTIONS) {
    if ((phone && section.notOnPhone) || section.offered?.() === false) continue;
    if (groups.at(-1)?.group !== section.group) groups.push({ group: section.group, sections: [] });
    groups.at(-1)!.sections.push(section);
  }
  return groups;
}
/** The one with that id, or the first. */
export function sectionOf(id: string | null): Section {
  const here = SECTIONS.filter(({ offered }) => offered?.() !== false);
  return here.find((section) => section.id === id) ?? here[0]!;
}
