import { MenuItem } from "../../kit/Menu";
import type { Carried } from "../../lib/carry";
import { carryHost } from "../../lib/host";
import { download } from "../../state/carry";

/** Copies files to the Downloads of this computer, from whichever machine they are on. */
export function DownloadItem({ things }: { things: readonly Carried[] }) {
  if (!carryHost() || things.length === 0) return null;
  return (
    <MenuItem icon="download" onClick={() => void download(things)}>
      Download
    </MenuItem>
  );
}
