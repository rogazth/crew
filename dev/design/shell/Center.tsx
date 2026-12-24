import { empty } from "./content";
import { icons } from "./icons";
import { ChatMenu } from "./menus";
import { useShell } from "./store";

/** Where the app's own screen goes. The header is always there; only the flat layout gives it height. */
export function Center() {
  const layout = useShell((s) => s.layout);
  const chat = useShell((s) => s.current);

  return (
    <main className="main">
      <header className="center-head">
        <ChatMenu>
          <button type="button" className="center-title">
            <span className="truncate">{chat}</span>
            <icons.chevronDown size={13} />
          </button>
        </ChatMenu>
        <div className="center-actions">
          <button type="button" className="icon-button" aria-label="Share">
            <icons.share />
          </button>
          <ChatMenu align="end">
            <button type="button" className="icon-button" aria-label="More">
              <icons.more />
            </button>
          </ChatMenu>
        </div>
      </header>
      <div className="center">
        <div className="empty">
          <span className="empty-icon">
            <icons.document size={18} />
          </span>
          <p className="empty-title">Your page goes here</p>
          <p className="empty-text">{empty[layout]}</p>
        </div>
      </div>
    </main>
  );
}
