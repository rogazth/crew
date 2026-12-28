import { Menu } from "@base-ui/react/menu";
import { useRef, useState, type ReactNode } from "react";
import { Icon } from "../../kit/Icon";
import { MenuItem, MenuLine, MenuPopup } from "../../kit/Menu";
import { findIn } from "../../state/chatFind";
import { useFresh } from "../../state/fresh";
import { DeleteChat, DeleteQuestion, RenameChat } from "../ChatMenu";
import { ChatNaming } from "../ChatNaming";

type OwnTitleProps = { workspaceId: string; sessionId: string; name: string; children: ReactNode };

/** The name of a chat of the person's, over it. What its row in the list opens is here too, and its new name is typed in its place. */
export function OwnTitle({ workspaceId, sessionId, name, children }: OwnTitleProps) {
  const fresh = useFresh(sessionId);
  const [naming, setNaming] = useState(false);
  const [asks, setAsks] = useState(false);
  const root = useRef<Menu.Root.Actions>(null);
  if (naming)
    return (
      <span className="phone-title flex-1">
        <ChatNaming id={sessionId} onLeave={() => setNaming(false)} />
      </span>
    );
  return (
    <Menu.Root modal={false} actionsRef={root} onOpenChange={(open) => open && setAsks(false)}>
      <Menu.Trigger render={<button type="button" className="phone-title" />}>
        {children}
        <Icon name="chevron-down" size={14} className="flex-none text-faint" />
      </Menu.Trigger>
      <MenuPopup label={name} page={asks ? { name: "Delete", onBack: () => setAsks(false) } : undefined}>
        {asks ? (
          <DeleteQuestion id={sessionId} onDone={() => root.current?.close()} />
        ) : (
          <>
            {!fresh && (
              <MenuItem icon="search" onClick={() => findIn(workspaceId, sessionId)}>
                Find in chat
              </MenuItem>
            )}
            <RenameChat onRename={() => setNaming(true)} />
            <MenuLine />
            <DeleteChat onAsk={() => setAsks(true)} />
          </>
        )}
      </MenuPopup>
    </Menu.Root>
  );
}
