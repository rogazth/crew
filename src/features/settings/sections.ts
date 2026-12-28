import { ahead } from "../../kit/ahead";
import type { IconName } from "../../kit/Icon";

type Section = {
  id: string;
  name: string;
  icon: IconName;
  /** Its code, which comes when it is first opened. */
  page: ReturnType<typeof ahead<object>>;
};

/** What Settings has, in the order of its list. One is added here and nowhere else. */
const SECTIONS: readonly [Section, ...Section[]] = [
  { id: "connectors", name: "Connectors", icon: "connectors", page: ahead(() => import("./connectors/Connectors")) },
  { id: "machines", name: "Machines", icon: "server", page: ahead(() => import("./machines/Machines")) },
  { id: "phone", name: "Phone", icon: "phone", page: ahead(() => import("./phone/Phone")) },
  { id: "providers", name: "Providers", icon: "providers", page: ahead(() => import("./providers/Providers")) },
];

/** The same, seen from one workspace: a section of its own settings (features/workspace/settings), which the shell hands them. */
export const FOR_WORKSPACE = {
  connectors: ahead<{ workspaceId: string }>(() => import("./connectors/InWorkspace")),
  machines: ahead<{ workspaceId: string }>(() => import("./machines/InWorkspace")),
};

export const sections = (): readonly Section[] => SECTIONS;
/** The one with that id, or the first. */
export const sectionOf = (id: string | null): Section => SECTIONS.find((section) => section.id === id) ?? SECTIONS[0];
