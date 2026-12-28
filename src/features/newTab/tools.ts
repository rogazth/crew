import type { ThingName } from "../../kit/Thing";
import { openBrowser } from "../../state/browserPages";
import { openFiles } from "../../state/fileTabs";
import { openTerminal, type TabSide } from "../../state/tabs";

type Tool = {
  name: string;
  picture: ThingName;
  /** Opens it on that side, in the place of its new tab. */
  open: (workspaceId: string, side: TabSide) => void;
  /** It is of use with a thumb on a small screen. */
  onPhone?: boolean;
};

/** What a tab can hold that is not of this workspace's chats and places. Both new tabs offer it. */
export const TOOLS: readonly Tool[] = [
  { name: "Browser", picture: "browser", open: (workspaceId, side) => void openBrowser(workspaceId, { side }) },
  { name: "Terminal", picture: "terminal", open: (workspaceId, side) => void openTerminal(workspaceId, side) },
  { name: "Files", picture: "files", open: (workspaceId, side) => openFiles(workspaceId, { side }), onPhone: true },
];
