import type { IconName } from "../../../kit/Icon";

export type SectionId = "general" | "folders" | "connectors" | "rules" | "machines";

/** What the settings of a workspace have, in the order of their list. */
const SECTIONS: readonly { id: SectionId; name: string; icon: IconName }[] = [
  { id: "general", name: "General", icon: "workspace-settings" },
  { id: "folders", name: "Folders", icon: "folder" },
  { id: "connectors", name: "Connectors", icon: "connectors" },
  { id: "rules", name: "Rules", icon: "rules" },
  { id: "machines", name: "Machines", icon: "server" },
];

/** Home is on every machine, so there is nothing to choose. */
export const sectionsOf = (home: boolean) => SECTIONS.filter(({ id }) => !home || id !== "machines");
export const sectionIn = (home: boolean, id: string | null): SectionId => (sectionsOf(home).find((section) => section.id === id) ?? SECTIONS[0]!).id;
