import type { FilePlace } from "../../lib/filePlace";
import { openBrowser } from "../../state/browserPages";
import type { TabSide } from "../../state/tabs";

/** Opens a file in the window's browser, which draws what the editor only reads. */
export const openAsPage = (workspaceId: string, side: TabSide, { envId, path }: FilePlace) =>
  void openBrowser(workspaceId, { url: `file://${path.split("/").map(encodeURIComponent).join("/")}`, side, envId });
