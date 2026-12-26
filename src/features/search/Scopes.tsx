import { Menu } from "@base-ui/react/menu";
import type { ReactNode } from "react";
import { Button } from "../../kit/Button";
import { Glide } from "../../kit/Glide";
import { Icon } from "../../kit/Icon";
import { MenuLine, MenuPopup } from "../../kit/Menu";
import { ITEM, LIST } from "../../kit/popup";
import { ALL, HERE, lookFor, lookOf, useSearch, useSeveralWorkspaces } from "../../state/search";
import { useSessions } from "../../state/sessions";
import type { ChatMark } from "./Search";

const NAMES: Record<string, string> = { [HERE]: "This workspace", [ALL]: "All workspaces" };

/** Where it looks: this workspace, every one, or one of the chats it was found in. */
export function Scopes({ workspaceId, Mark }: { workspaceId: string; Mark: ChatMark }) {
  const scope = useSearch((state) => lookOf(state, workspaceId).scope);
  const chats = useSearch((state) => lookOf(state, workspaceId).chats);
  const several = useSeveralWorkspaces();
  const name = useSessions((state) => NAMES[scope] ?? state.rows[scope]?.name ?? "Chat");
  const places = several ? [HERE, ALL] : [HERE];
  if (!several && chats.length < 2 && scope === HERE) return null;
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger render={<Button small look="quiet" aria-label={`Look in: ${name}`} className="max-w-48 min-w-0 flex-initial!" />}>
        <span className="min-w-0 truncate">{name}</span>
        <Icon name="chevron-down" size={14} className="flex-none text-t3" />
      </Menu.Trigger>
      <MenuPopup align="end" className="min-w-48">
        <Menu.RadioGroup aria-label="Look in" value={scope} onValueChange={(scope: string) => lookFor(workspaceId, { scope }, true)} className={LIST}>
          <Glide />
          {places.map((id) => (
            <Item key={id} id={id}>
              {NAMES[id]}
            </Item>
          ))}
          {chats.length > 0 && <MenuLine />}
          {chats.map((id) => (
            <Item key={id} id={id} picture={<Mark id={id} size={16} />}>
              <ChatName id={id} />
            </Item>
          ))}
        </Menu.RadioGroup>
      </MenuPopup>
    </Menu.Root>
  );
}

function Item({ id, picture, children }: { id: string; picture?: ReactNode; children: ReactNode }) {
  return (
    <Menu.RadioItem value={id} closeOnClick className={ITEM}>
      <span className="grid w-5 flex-none place-items-center text-t3">{picture}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <span className="w-4 flex-none">
        <Menu.RadioItemIndicator>
          <Icon name="check" size={15} />
        </Menu.RadioItemIndicator>
      </span>
    </Menu.RadioItem>
  );
}

const ChatName = ({ id }: { id: string }) => useSessions((state) => state.rows[id]?.name ?? "");
