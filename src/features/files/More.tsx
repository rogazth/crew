import { Menu } from "@base-ui/react/menu";
import { useState } from "react";
import { CopyButton } from "../../kit/CopyButton";
import { IconButton } from "../../kit/IconButton";
import { MenuItem, MenuLine, MenuPopup } from "../../kit/Menu";
import { useMedia } from "../../kit/useMedia";
import { PHONE } from "../../lib/media";
import { rendersAsPage } from "../../lib/browser/files";
import type { FilePlace } from "../../lib/filePlace";
import { fileOf } from "../../lib/paths";
import { browserHost, carryHost, filesHost } from "../../lib/host";
import { kindOf } from "../../lib/library";
import type { FileControls } from "../../state/fileControls";
import { useInLibrary, useLibraryRecord } from "../../state/libraryFile";
import { isHere } from "../../state/machines";
import { KeepItem } from "../library/KeepItem";
import { DownloadItem } from "./DownloadItem";
import { openAsPage } from "./openAsPage";
import { moveTab, type TabSide } from "../../state/tabs";
import { goToFile } from "../../state/workspaceLibrary";

type MoreProps = { workspaceId: string; side: TabSide; tab: string; file: FilePlace; /** What is done in its text, when that shows. */ controls: FileControls | null };

/** The ⋯ beside a file's name. */
export function More({ workspaceId, side, tab, file, controls }: MoreProps) {
  // Only one on this computer can be opened with another of its apps. Asked as the menu opens.
  const [here, setHere] = useState(false);
  // Asked before the menu opens, so nothing in it moves, and again each time.
  const [opened, setOpened] = useState(0);
  const record = useLibraryRecord(workspaceId, file, useInLibrary(workspaceId, file), opened);
  const page = browserHost() !== null && rendersAsPage(file.path);
  const phone = useMedia(PHONE);
  const other = side === "middle" ? "right" : "middle";
  // With the path alone to offer there is no menu.
  if (phone && !controls && !record?.sessionId && !page && !here && record?.kept === undefined && !carryHost()) return <CopyButton text={file.path} label="Copy path" className="-ml-1" />;
  return (
    <Menu.Root
      modal={false}
      onOpenChange={(open) => {
        if (!open) return;
        setOpened((times) => times + 1);
        if (filesHost()) void isHere(file.envId).then(setHere);
      }}
    >
      <Menu.Trigger render={<IconButton icon="more" label="More" className="-ml-1" />} />
      {/* The field it opens has the keys, and not this button. */}
      <MenuPopup>
        {controls && (
          <>
            <MenuItem icon="search" onClick={() => requestAnimationFrame(controls.find)}>
              Find
            </MenuItem>
            <MenuItem icon="edit" onClick={() => requestAnimationFrame(controls.replace)}>
              Replace
            </MenuItem>
            <MenuItem icon="line" onClick={() => requestAnimationFrame(controls.goToLine)}>
              {kindOf(file.path) === "table" ? "Go to row" : "Go to line"}
            </MenuItem>
            <MenuLine />
          </>
        )}
        {record?.sessionId && (
          <MenuItem icon="message" onClick={() => void goToFile(workspaceId, record)}>
            Go to chat
          </MenuItem>
        )}
        <MenuItem icon="copy" onClick={() => void navigator.clipboard.writeText(file.path)}>
          Copy path
        </MenuItem>
        <DownloadItem things={[{ ...file, name: fileOf(file.path), size: null, folder: false }]} />
        {page && (
          <MenuItem icon="web" onClick={() => openAsPage(workspaceId, side, file)}>
            Open as a page
          </MenuItem>
        )}
        {here && (
          <MenuItem icon="folder" onClick={() => void filesHost()!.reveal(file.path)}>
            Show in its folder
          </MenuItem>
        )}
        {/* Only of a file of the Library, whose machine says whether it is kept. */}
        {record?.kept !== undefined && <KeepItem workspaceId={workspaceId} files={[record]} onDone={() => setOpened((times) => times + 1)} />}
        {!phone && (
          <>
            <MenuLine />
            <MenuItem icon="panel" onClick={() => moveTab(workspaceId, tab, other)}>
              {other === "right" ? "Move to the right side" : "Move to the middle"}
            </MenuItem>
          </>
        )}
      </MenuPopup>
    </Menu.Root>
  );
}
