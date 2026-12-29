import type { ThingName } from "../../kit/Thing";
import { openBrowser } from "../../state/browserPages";
import { openFiles } from "../../state/fileTabs";
import { openTerminal, type TabSide } from "../../state/tabs";

type Tool = {
  name: string;
  picture: ThingName;
  /** Opens it on that side, in the place of its new tab. */
  open: (workspaceId: string, side: TabSide) => void;
  /** Left off a phone: that side has no browser of its own, and the page only says so. */
  offPhone?: boolean;
};

/** What a tab can hold that is not of this workspace's chats and places. A computer offers all of them. A phone does not offer the browser. */
export const TOOLS: readonly Tool[] = [
  { name: "Browser", picture: "browser", offPhone: true, open: (workspaceId, side) => void openBrowser(workspaceId, { side }) },
  { name: "Terminal", picture: "terminal", open: (workspaceId, side) => void openTerminal(workspaceId, side) },
  { name: "Files", picture: "files", open: (workspaceId, side) => openFiles(workspaceId, { side }) },
];

/** The ones offered on this side. */
export const toolsOn = (phone: boolean): readonly Tool[] => (phone ? TOOLS.filter((tool) => !tool.offPhone) : TOOLS);
