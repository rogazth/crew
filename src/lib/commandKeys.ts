import type { ChordSpec } from "./keymap";
import { IS_MAC } from "./platform";

/** The keys each command comes with. The ids are the old window's, which people's own bindings name; one may have several. What each does is in shell/shortcuts.ts and shell/pageKeys.ts. */
export const COMMAND_KEYS = {
  "toggle-sidebar": ["Mod+B"],
  "toggle-explorer": [{ key: "b", mod: true, alt: true }],
  "open-palette": ["Mod+K"],
  "open-settings": ["Mod+,"],
  "new-session": ["Mod+N"],
  "open-launcher": ["Mod+T"],
  close: ["Mod+W"],
  "reopen-tab": ["Mod+Shift+T"],
  "open-workspace": ["Mod+O"],
  find: ["Mod+F"],
  search: ["Mod+Shift+F"],
  "find-next": ["Mod+G"],
  "find-prev": ["Mod+Shift+G"],
  // The Control key on a Mac too, as in every browser.
  "next-tab": [{ key: "]", mod: true, shift: true }, "Ctrl+Tab"],
  "prev-tab": [{ key: "[", mod: true, shift: true }, "Ctrl+Shift+Tab"],
  "next-workspace": [{ key: "]", mod: true, alt: true }],
  "prev-workspace": [{ key: "[", mod: true, alt: true }],
  "go-to-notices": ["F8"],
  "browser-focus-address": ["Mod+L"],
  "browser-back": [{ key: "[", mod: true }],
  "browser-forward": [{ key: "]", mod: true }],
  "browser-reload": ["Mod+R"],
  "browser-hard-reload": ["Mod+Shift+R"],
  print: ["Mod+P"],
  // As the Mac's browsers have it, and Ctrl+Shift+I for the rest.
  "browser-devtools": [IS_MAC ? { key: "i", mod: true, alt: true } : "Mod+Shift+I"],
  // The + is the = without Shift on many keyboards.
  "zoom-in": [
    { key: "+", mod: true },
    { key: "=", mod: true },
    { key: "+", mod: true, shift: true },
  ],
  "zoom-out": [{ key: "-", mod: true }],
  "zoom-reset": ["Mod+0"],
} satisfies Record<string, readonly ChordSpec[]>;

export type CommandId = keyof typeof COMMAND_KEYS;
/** One for each of the first nine workspaces. */
export const WORKSPACE_KEYS: readonly string[] = Array.from({ length: 9 }, (_, at) => `Mod+${at + 1}`);
