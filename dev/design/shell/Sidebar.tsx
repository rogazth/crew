import { useState } from "react";
import { type NavItem, news, pages, projects, user, workspace } from "./content";
import { Guide } from "./Guide";
import { icons } from "./icons";
import { BrandMark } from "./marks";
import { UserMenu, WorkspaceMenu } from "./menus";
import { openSearch } from "./Search";
import { closeEdge, openEdge, setCurrent, useShell } from "./store";
import { Tip } from "./Tip";

export function Sidebar() {
  const rail = useShell((s) => s.side === "collapsed" && !s.narrow);

  return (
    <aside className="side">
      <header className="side-head">
        <WorkspaceMenu>
          <button type="button" className="workspace" aria-label={rail ? workspace.name : undefined}>
            <span className="workspace-logo">
              <BrandMark />
            </span>
            <span className="workspace-name truncate">{workspace.name}</span>
            <icons.chevronDown size={13} />
          </button>
        </WorkspaceMenu>
        <Tip label={rail ? "Expand sidebar" : "Collapse sidebar"} side={rail ? "right" : "bottom"}>
          <button type="button" className="icon-button side-toggle" data-closes aria-label={rail ? "Expand sidebar" : "Collapse sidebar"} onClick={() => (rail ? openEdge("side") : closeEdge("side"))}>
            <icons.sidebar />
          </button>
        </Tip>
      </header>

      <Tip label="Search" keys="⌘K" side="right" disabled={!rail}>
        <button type="button" className="search-button" aria-haspopup="dialog" aria-label="Search" onClick={openSearch}>
          <icons.search size={15} />
          <span>Search…</span>
          <kbd className="kbd-outline">⌘K</kbd>
        </button>
      </Tip>

      <nav className="side-nav">
        {pages.map((item) => <NavRow key={item.label} item={item} rail={rail} />)}
        <h2 className="side-label">Projects</h2>
        {projects.map((item) => <NavRow key={item.label} item={item} rail={rail} />)}
      </nav>

      <footer className="side-foot">
        <News />
        <Guide />
        <UserMenu>
          <button type="button" className="user" aria-label={rail ? user.name : undefined}>
            <span className="initials">{user.initials}</span>
            <span className="user-name truncate">{user.name}</span>
            <icons.chevronDown size={13} />
          </button>
        </UserMenu>
      </footer>
    </aside>
  );
}

function NavRow({ item, rail }: { item: NavItem; rail: boolean }) {
  const current = useShell((s) => s.current === item.label);
  return (
    <Tip label={item.label} side="right" disabled={!rail}>
      <button type="button" className="side-item" aria-current={current ? "page" : undefined} aria-label={rail ? item.label : undefined} onClick={() => setCurrent(item.label)}>
        <item.icon />
        <span className="truncate">{item.label}</span>
      </button>
    </Tip>
  );
}

/** One card on top, the next one peeking out behind it. */
function News() {
  const [left, setLeft] = useState(news);
  const [first, second] = left;
  if (!first) return null;

  return (
    <section className="news" aria-label="News">
      {second && (
        <div className="news-card news-back" aria-hidden>
          <span className="news-kicker">New in {workspace.name}</span>
          <icons.close size={13} />
        </div>
      )}
      <div className="news-card">
        <div className="news-top">
          <span className="news-kicker">New in {workspace.name}</span>
          <button type="button" className="news-close" aria-label="Dismiss" onClick={() => setLeft(left.slice(1))}>
            <icons.close size={13} />
          </button>
        </div>
        <h3 className="news-title">{first}</h3>
        <button type="button" className="news-more">
          Full changelog
          <icons.chevronRight size={13} />
        </button>
      </div>
    </section>
  );
}
