// A workspace's icon in its dialog (WorkspaceDialog.tsx): the face heading it. A press (or a drop)
// uploads an image, kept by the daemon that holds the workspace, never in the repo. Once it has one, a press opens
// FaceMenu instead: change it, or remove it and go back to the default, the repo's best image, else the initials.
import { Menu } from "@base-ui/react/menu";
import { ImageIcon, Trash2Icon } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { PANEL, ROW } from "./kit";
import { EditableFace } from "./SettingsDialog";
import { WorkspaceTile } from "./WorkspaceTile";
import { UPLOAD_TYPES, iconOf, pick, problemOf, refresh, snapshot, subscribe, upload } from "../lib/workspaceIcons";
import type { Workspace } from "../lib/types";

/** The face heading the page: a press opens the file picker, an image dropped on it is uploaded. */
export function WorkspaceIconButton({ workspace }: { workspace: Workspace }) {
  useSyncExternalStore(subscribe, snapshot);
  const [over, setOver] = useState(false);
  const { id } = workspace;
  useEffect(() => {
    void refresh(id);
  }, [id]);
  const choice = iconOf(id)?.choice ?? "auto";
  const face = useRef<HTMLSpanElement>(null);
  const [menu, setMenu] = useState(false);
  const choose = () => chooseImage((file) => void upload(id, file));
  return (
    <span ref={face} className="relative shrink-0">
      <EditableFace
        label="Change image"
        size="size-12 rounded-[15px]"
        over={over}
        {...(choice === "auto" ? {} : { expanded: menu })}
        onClick={() => (choice === "auto" ? choose() : setMenu(true))}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          const file = event.dataTransfer.files[0];
          if (file) void upload(id, file);
        }}
      >
        <WorkspaceTile workspace={workspace} size="lg" />
      </EditableFace>
      <FaceMenu anchor={face} open={menu} onOpenChange={setMenu} onChange={choose} onRemove={() => void pick(id, { choice: "auto" })} />
    </span>
  );
}

/** What a face with an image offers when pressed: another image, or none, back to the default. */
export function FaceMenu({
  anchor,
  open,
  onOpenChange,
  onChange,
  onRemove,
}: {
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChange: () => void;
  onRemove: () => void;
}) {
  return (
    <Menu.Root open={open} onOpenChange={onOpenChange}>
      <Menu.Portal>
        <Menu.Positioner anchor={anchor} side="bottom" align="start" sideOffset={6} className="z-50">
          <Menu.Popup className={PANEL}>
            <FaceItem icon={<ImageIcon className="size-4 text-icon" />} onClick={onChange}>
              Change image…
            </FaceItem>
            <FaceItem icon={<Trash2Icon className="size-4 text-icon" />} onClick={onRemove}>
              Remove image
            </FaceItem>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

function FaceItem({ icon, onClick, children }: { icon: ReactNode; onClick: () => void; children: ReactNode }) {
  return (
    <Menu.Item className={`${ROW} text-[13px]`} onClick={onClick}>
      {icon}
      {children}
    </Menu.Item>
  );
}

/** What went wrong with the last upload, said under the heading; nothing when all went well. */
export function WorkspaceIconProblem({ workspace }: { workspace: Workspace }) {
  useSyncExternalStore(subscribe, snapshot);
  const problem = problemOf(workspace.id);
  return problem ? (
    <p role="alert" className="mt-2 text-[12px] text-danger">
      {problem}
    </p>
  ) : null;
}

/** Opens the file picker on an input made for the one pick. */
function chooseImage(take: (file: File) => void) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = UPLOAD_TYPES;
  input.onchange = () => {
    const file = input.files?.[0];
    if (file) take(file);
  };
  input.click();
}
