import { Menu } from "@base-ui/react/menu";
import type { ReactNode } from "react";
import { Button } from "../../kit/Button";
import { Glide } from "../../kit/Glide";
import { Icon } from "../../kit/Icon";
import { Lead, MenuLine, MenuPopup } from "../../kit/Menu";
import { ITEM, LIST } from "../../kit/popup";
import { WorkspaceLine } from "../../kit/WorkspaceLine";
import { ALL, HERE, lookFor, lookOf, useSearch, useSeveralWorkspaces } from "../../state/search";
import { useSessions } from "../../state/sessions";
import { useWorkspaceLook } from "../../state/workspaceRows";
import type { ChatMark } from "./Search";

const NAMES: Record<string, string> = { [HERE]: "This workspace", [ALL]: "All workspaces" };

/** Where it looks: this workspace, every one, or one of the chats it was found in. */
export function Scopes({ workspaceId, Mark }: { workspaceId: string; Mark: ChatMark }) {
  const scope = useSearch((state) => lookOf(state, workspaceId).scope);
  const chats = useSearch((state) => lookOf(state, workspaceId).chats);
  const several = useSeveralWorkspaces();
  const here = useWorkspaceLook(workspaceId);
  const name = useSessions((state) => NAMES[scope] ?? state.rows[scope]?.name ?? "Chat");
  const places = several ? [HERE, ALL] : [HERE];
  if (!several && chats.length < 2 && scope === HERE) return null;
  // The chat it looks in was all there was found, and no longer is: one place to go, and no list for it.
  if (places.length + chats.length === 1)
    return (
      <Button small look="quiet" aria-label="Look in this workspace" data-tip="Look in this workspace" className="-mr-2.5 max-w-48 min-w-0 flex-initial!" onClick={() => lookFor(workspaceId, { scope: HERE }, true)}>
        <span className="min-w-0 truncate">{name}</span>
        <Icon name="x" size={14} className="flex-none text-t3" />
      </Button>
    );
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger render={<Button small look="quiet" aria-label={`Look in: ${name}`} className="-mr-2.5 max-w-48 min-w-0 flex-initial!" />}>
        <span className="min-w-0 truncate">{name}</span>
        <Icon name="chevron-down" size={14} className="flex-none text-t3" />
      </Menu.Trigger>
      <MenuPopup align="end">
        <Menu.RadioGroup aria-label="Look in" value={scope} onValueChange={(scope: string) => lookFor(workspaceId, { scope }, true)} className={LIST}>
          <Glide />
          {places.map((id) => (
            <Item key={id} id={id}>
              <WorkspaceLine workspace={id === ALL ? null : here} name={NAMES[id]!} size={16} />
            </Item>
          ))}
          {chats.length > 0 && <MenuLine />}
          {chats.map((id) => (
            <Item key={id} id={id}>
              <Lead>
                <Mark id={id} size={16} />
              </Lead>
              <ChatName id={id} />
            </Item>
          ))}
        </Menu.RadioGroup>
      </MenuPopup>
    </Menu.Root>
  );
}

function Item({ id, children }: { id: string; children: ReactNode }) {
  return (
    <Menu.RadioItem value={id} closeOnClick data-fill="one" className={ITEM}>
      {children}
    </Menu.RadioItem>
  );
}

const ChatName = ({ id }: { id: string }) => <span className="min-w-0 flex-1 truncate">{useSessions((state) => state.rows[id]?.name ?? "")}</span>;
