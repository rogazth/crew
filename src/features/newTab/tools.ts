import type { IconName } from "../../kit/Icon";
import { openBrowser } from "../../state/browserPages";
import { openFiles } from "../../state/fileTabs";
import { openTerminal } from "../../state/tabs";

type Tool = {
  name: string;
  icon: IconName;
  /** Opens it in the right side. Without this it is listed, disabled: give it one when its surface is built. */
  open?: (workspaceId: string) => void;
};

/** What a tab can hold that is not of this workspace's chats and places. */
export const TOOLS: readonly Tool[] = [
  { name: "Browser", icon: "web", open: (workspaceId) => void openBrowser(workspaceId, { side: "right" }) },
  { name: "Files", icon: "folder", open: (workspaceId) => openFiles(workspaceId) },
  { name: "Terminal", icon: "command", open: (workspaceId) => void openTerminal(workspaceId, "right") },
];
