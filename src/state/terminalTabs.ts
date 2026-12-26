import { create } from "zustand";

type TerminalTabs = {
  /** What each terminal's tab says, by its id. With none it is "Terminal". */
  titles: Record<string, string>;
  /** Those with something running in them. */
  working: Record<string, true>;
};

/** What the strip draws of a terminal. Whoever runs the terminals writes it. */
export const useTerminalTabs = create<TerminalTabs>()(() => ({ titles: {}, working: {} }));
