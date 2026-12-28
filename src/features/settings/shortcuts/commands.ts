import type { CommandId } from "../../../lib/commandKeys";

const NAMES = ["Tabs", "Search", "Workspaces", "Window", "Browser"] as const;
type Group = (typeof NAMES)[number];

/** What the person can do with the keys, by what it is of, in the order it is shown. */
const COMMANDS: Record<CommandId, readonly [Group, string]> = {
  "new-session": ["Tabs", "New session"],
  "open-launcher": ["Tabs", "New tab"],
  close: ["Tabs", "Close tab"],
  "reopen-tab": ["Tabs", "Reopen closed tab"],
  "next-tab": ["Tabs", "Next tab"],
  "prev-tab": ["Tabs", "Previous tab"],
  "open-palette": ["Search", "Search"],
  search: ["Search", "Search in chats and files"],
  find: ["Search", "Find"],
  "find-next": ["Search", "Next match"],
  "find-prev": ["Search", "Previous match"],
  "open-workspace": ["Workspaces", "New workspace"],
  "next-workspace": ["Workspaces", "Next workspace"],
  "prev-workspace": ["Workspaces", "Previous workspace"],
  "toggle-sidebar": ["Window", "Show or hide the sidebar"],
  "toggle-explorer": ["Window", "Show or hide the right side"],
  "open-settings": ["Window", "Settings"],
  "go-to-notices": ["Window", "Go to the notices"],
  "browser-focus-address": ["Browser", "Address"],
  "browser-back": ["Browser", "Back"],
  "browser-forward": ["Browser", "Forward"],
  "browser-reload": ["Browser", "Reload"],
  "browser-hard-reload": ["Browser", "Reload without cache"],
  "zoom-in": ["Browser", "Zoom in"],
  "zoom-out": ["Browser", "Zoom out"],
  "zoom-reset": ["Browser", "Actual size"],
  print: ["Browser", "Print"],
  "browser-devtools": ["Browser", "Developer tools"],
};

export const nameOf = (id: CommandId) => COMMANDS[id][1];
const ids = Object.keys(COMMANDS) as CommandId[];
export const GROUPS = NAMES.map((group) => ({ group, ids: ids.filter((id) => COMMANDS[id][0] === group) }));
