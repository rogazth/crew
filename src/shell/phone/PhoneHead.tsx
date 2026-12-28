import type { ReactNode } from "react";
import { ChoiceMenu } from "../../kit/Choices";
import { Icon } from "../../kit/Icon";
import { findIn } from "../../state/chatFind";
import { useFresh } from "../../state/fresh";
import { newSession } from "../../state/newSessions";
import { openProfile } from "../../state/profiles";
import { useSessions } from "../../state/sessions";
import { activeTab, stripOf, useTabs } from "../../state/tabs";
import { useUnsaid } from "../../state/unsaid";
import { TabLead } from "../TabLead";
import { newName, useTabNames } from "../tabNames";
import { OwnTitle } from "./OwnTitle";

/** The row over what is open on a phone: the way back has its place in it (PhoneBack), and a page's title is under it. Only a chat has its name here. */
export function PhoneHead({ workspaceId }: { workspaceId: string }) {
  const tab = useTabs((state) => activeTab(stripOf(state, workspaceId, "middle")));
  const [name] = useTabNames([tab]);
  return (
    <header className="win-strip phone-head">
      {tab.kind === "new" && <span className="phone-title">{newName()}</span>}
      {tab.kind === "session" && (
        <>
          <ChatTitle workspaceId={workspaceId} sessionId={tab.sessionId} name={name!}>
            <span className="grid w-5 flex-none place-items-center text-quiet">
              <TabLead tab={tab} />
            </span>
            <span className="min-w-0 truncate">{name}</span>
          </ChatTitle>
          <button type="button" aria-label="New session" className="phone-new" onClick={() => newSession(workspaceId)}>
            <Icon name="plus" size={20} />
          </button>
        </>
      )}
    </header>
  );
}

/** The name of the chat, which opens what there is to do with it. With one thing alone, that is a button beside the other. */
function ChatTitle({ workspaceId, sessionId, name, children }: { workspaceId: string; sessionId: string; name: string; children: ReactNode }) {
  const kind = useSessions((state) => state.rows[sessionId]?.kind);
  const bot = kind === "bot";
  const made = useUnsaid((state) => state[sessionId]?.made !== false);
  const fresh = useFresh(sessionId);
  if (kind && !bot && made)
    return (
      <OwnTitle workspaceId={workspaceId} sessionId={sessionId} name={name}>
        {children}
      </OwnTitle>
    );
  const plain = <span className="phone-title">{children}</span>;
  return (
    <ChoiceMenu
      align="start"
      label={name}
      choices={[
        bot && { icon: "profile", label: "Profile", onClick: () => openProfile(workspaceId, sessionId) },
        !fresh && { icon: "search", label: "Find in chat", onClick: () => findIn(workspaceId, sessionId) },
      ]}
      trigger={<button type="button" className="phone-title" />}
      none={plain}
      alone={({ icon, label, onClick }) => (
        <>
          {plain}
          <button type="button" aria-label={label} data-tip={label} className="phone-new phone-second" onClick={onClick}>
            <Icon name={icon} size={20} />
          </button>
        </>
      )}
    >
      {children}
      <Icon name="chevron-down" size={14} className="flex-none text-faint" />
    </ChoiceMenu>
  );
}
