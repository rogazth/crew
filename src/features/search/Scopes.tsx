import { Menu } from "@base-ui/react/menu";
import type { ReactNode } from "react";
import { Button } from "../../kit/Button";
import { Glide } from "../../kit/Glide";
import { Icon } from "../../kit/Icon";
import { lettersFor } from "../../kit/initials";
import { Lead, MenuLine, MenuPopup } from "../../kit/Menu";
import { ITEM, LIST } from "../../kit/popup";
import { Tile } from "../../kit/Tile";
import { ALL, HERE, lookFor, lookOf, useSearch, useSeveralWorkspaces } from "../../state/search";
import { useSessions } from "../../state/sessions";
import { useWorkspaces } from "../../state/workspaces";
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
      <Menu.Trigger render={<Button small look="quiet" aria-label={`Look in: ${name}`} className="-mr-2.5 max-w-48 min-w-0 flex-initial!" />}>
        <span className="min-w-0 truncate">{name}</span>
        <Icon name="chevron-down" size={14} className="flex-none text-t3" />
      </Menu.Trigger>
      <MenuPopup align="end">
        <Menu.RadioGroup aria-label="Look in" value={scope} onValueChange={(scope: string) => lookFor(workspaceId, { scope }, true)} className={LIST}>
          <Glide />
          {places.map((id) => (
            // With the chats' faces under them these have their own: alone, their words say it all.
            <Item key={id} id={id} picture={chats.length > 0 && (id === ALL ? <Icon name="workspace" size={15} /> : <Here workspaceId={workspaceId} />)}>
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
      <Lead>{picture}</Lead>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <span className="w-3.5 flex-none">
        <Menu.RadioItemIndicator>
          <Icon name="check" size={14} />
        </Menu.RadioItemIndicator>
      </span>
    </Menu.RadioItem>
  );
}

/** The workspace's own picture. */
function Here({ workspaceId }: { workspaceId: string }) {
  const workspace = useWorkspaces((state) => state.list.find(({ id }) => id === workspaceId));
  const icon = useWorkspaces((state) => state.icons[workspaceId]);
  return (
    <Tile size={16} image={icon?.image} fill={icon?.choice === "upload"}>
      {workspace?.home ? <Icon name="home" size={10} /> : lettersFor(workspace?.name ?? "", 16)}
    </Tile>
  );
}

const ChatName = ({ id }: { id: string }) => useSessions((state) => state.rows[id]?.name ?? "");
