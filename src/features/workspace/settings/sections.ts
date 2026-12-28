import type { ahead } from "../../../kit/ahead";
import type { IconName } from "../../../kit/Icon";

export type SectionId = "general" | "context" | "connectors" | "rules" | "machines";

/** Those that are drawn by whoever has them for the whole app. */
export type Shared = Record<"connectors" | "machines", ReturnType<typeof ahead<{ workspaceId: string }>>>;

/** What the settings of a workspace have, in the order of their list. */
const SECTIONS: readonly { id: SectionId; name: string; icon: IconName }[] = [
  { id: "general", name: "General", icon: "workspace-settings" },
  { id: "context", name: "Context", icon: "context" },
  { id: "connectors", name: "Connectors", icon: "connectors" },
  { id: "rules", name: "Rules", icon: "rules" },
  { id: "machines", name: "Machines", icon: "server" },
];

/** Home has no name or picture to change, and it is on every machine. */
export const sectionsOf = (home: boolean) => SECTIONS.filter(({ id }) => !home || (id !== "general" && id !== "machines"));
export const sectionIn = (home: boolean, id: string | null): SectionId => (sectionsOf(home).find((section) => section.id === id) ?? sectionsOf(home)[0]!).id;
