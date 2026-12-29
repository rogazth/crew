import { Icon } from "../../kit/Icon";
import { BotFace } from "../../state/BotFace";
import { findIn } from "../../state/chatFind";
import { useFresh } from "../../state/fresh";
import { newSession } from "../../state/newSessions";
import { openProfile } from "../../state/profiles";
import { useSessions } from "../../state/sessions";
import { activeTab, stripOf, useTabs, type Tab } from "../../state/tabs";
import { TabLead } from "../TabLead";
import { NEW_NAME, useTabNames } from "../tabNames";

/** The row over what is open on a phone: the way back has its place in it (PhoneBack), and a page's title is under it. Only a chat has its name here. */
export function PhoneHead({ workspaceId }: { workspaceId: string }) {
  const tab = useTabs((state) => activeTab(stripOf(state, workspaceId, "middle")));
  const [name] = useTabNames([tab]);
  const bot = useSessions((state) => tab.kind === "session" && state.rows[tab.sessionId]?.kind === "bot");
  return (
    <header className="win-strip phone-head" data-bot={bot || undefined}>
      {tab.kind === "new" && <span className="phone-title">{NEW_NAME}</span>}
      {tab.kind === "session" && (
        <>
          {bot ? <BotTitle workspaceId={workspaceId} sessionId={tab.sessionId} name={name!} /> : <ChatTitle workspaceId={workspaceId} tab={tab} name={name!} />}
          <button type="button" aria-label="New tab" className="phone-new" onClick={() => newSession(workspaceId)}>
            <Icon name="plus" size={20} />
          </button>
        </>
      )}
    </header>
  );
}

/** Who the bot is: its face, awake while it works, and its name hung under it. Both open its settings, where the search of its chat is too. */
function BotTitle({ workspaceId, sessionId, name }: { workspaceId: string; sessionId: string; name: string }) {
  return (
    <button type="button" aria-haspopup="dialog" className="phone-bot" onClick={() => openProfile(workspaceId, sessionId)}>
      <BotFace sessionId={sessionId} size={48} />
      <span className="phone-bot-name">{name}</span>
    </button>
  );
}

function ChatTitle({ workspaceId, tab, name }: { workspaceId: string; tab: Extract<Tab, { kind: "session" }>; name: string }) {
  const fresh = useFresh(tab.sessionId);
  return (
    <>
      <span className="phone-title">
        <span className="grid w-5 flex-none place-items-center text-quiet">
          <TabLead tab={tab} />
        </span>
        <span className="min-w-0 truncate">{name}</span>
      </span>
      {!fresh && (
        <button type="button" aria-label="Find in chat" className="phone-new phone-second" onClick={() => findIn(workspaceId, tab.sessionId)}>
          <Icon name="search" size={20} />
        </button>
      )}
    </>
  );
}
