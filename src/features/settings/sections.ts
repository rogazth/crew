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
const SECTIONS: readonly [Section, ...Section[]] = [{ id: "connectors", name: "Connectors", icon: "connectors", page: ahead(() => import("./connectors/Connectors")) }];

export const sections = (): readonly Section[] => SECTIONS;
/** The one with that id, or the first. */
export const sectionOf = (id: string | null): Section => SECTIONS.find((section) => section.id === id) ?? SECTIONS[0];
