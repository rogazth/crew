import { GitBranchIcon, GlobeIcon, SquareTerminalIcon } from "lucide-react";
import { useEffect, useState, type CSSProperties } from "react";
import { BotAvatar } from "../../chrome/BotAvatar";
import { ProviderIcon } from "../../chrome/ProviderIcon";
import { useBotInk } from "../../hooks/useBotInk";
import { useChatActions } from "./context";
import { mentionKind, type MentionTarget } from "./mentionTarget";
import { useChipTarget } from "./useChipTarget";
import { isTabRef } from "../../lib/tabMentions";
import { siteHost, siteIconUrl } from "../../lib/siteIcons";
import { browserPageGet } from "../../lib/api";
import { parseSnapshot } from "../../lib/browser/snapshot";

/** What stands before a name: a bot's face, a worktree's branch, a tab's site, a session's CLI, or a neutral mark when that is unknown. */
export function AgentMark({ target, className }: { target: Omit<MentionTarget, "name">; className: string }) {
  if (target.kind === "bot" && target.id) return <BotAvatar seed={target.id} bare className={`${className} shrink-0`} />;
  if (target.kind === "worktree") return <GitBranchIcon aria-hidden className={`${className} shrink-0`} />;
  if (target.kind === "tab") {
    const host = siteHost(target.url ?? "");
    if (!host) return <GlobeIcon aria-hidden className={`${className} shrink-0 text-icon`} />;
    return <img src={siteIconUrl(host)} alt="" className={`${className} shrink-0 object-contain`} />;
  }
  if (target.provider) return <ProviderIcon provider={target.provider} className={`${className} shrink-0`} />;
  return <SquareTerminalIcon aria-hidden className={`${className} shrink-0 text-icon`} />;
}

/**
 * An agent named in text, the one look for it everywhere: a reply, your bubble, a beat, a
 * letter's line (the composer's chip draws the same markup, `.crew-mention`, outside React).
 * Its mark and its name, in ink; a bot's name in its face's color. No box at rest; one that
 * opens it (`onOpen`) shows a soft fill on hover, which its own padding has room for.
 */
export function Mention({
  target,
  onOpen,
  gone,
  hint,
}: {
  target: MentionTarget;
  onOpen?: (() => void) | undefined;
  /** What it named is not there to open, and why: it draws quieter. */
  gone?: string;
  /** What a click does, on hover, when it is not the obvious. */
  hint?: string;
}) {
  const ink = useBotInk(target.kind === "bot" && target.id ? target.id : "");
  const props = {
    className: "crew-mention",
    "data-kind": target.kind,
    ...(target.id ? { "data-agent-ref": target.id } : {}),
    ...(ink ? { style: { "--mention-ink": ink } as CSSProperties } : {}),
    // What it named is not there to open: it says so on hover.
    ...(gone ? { "data-gone": "", title: gone } : hint ? { title: hint } : {}),
  };
  const body = (
    <>
      <AgentMark target={target} className={target.kind === "bot" ? "crew-mention-face" : "crew-mention-mark"} />
      <span className="crew-mention-name">{target.name}</span>
    </>
  );
  if (!onOpen) return <span {...props}>{body}</span>;
  return (
    <button type="button" {...props} aria-label={`${target.name}, ${target.kind}`} onClick={onOpen}>
      {body}
    </button>
  );
}

/**
 * A `[@Name](crew:id)` link: the mention when the id is known, with the name it has now; the `@Name` it was
 * written with when not. A browser tab keeps the name it was written with, since its page may have moved on.
 */
export function CrewRef({ id, name }: { id: string; name: string }) {
  if (isTabRef(id)) return <TabRef id={id} name={name} />;
  return <AgentRef id={id} name={name} />;
}

function AgentRef({ id, name }: { id: string; name: string }) {
  const target = useChipTarget(id);
  const { openFolder, openSession } = useChatActions();
  if (!target) return <>@{name}</>;
  return (
    <Mention
      target={{ id, name: target.name, kind: mentionKind(target.kind), provider: target.provider }}
      onOpen={() => (target.kind === "worktree" ? openFolder(id) : openSession(id))}
    />
  );
}

/**
 * A tab of the user's browser: a click brings it to the front. Closed, it opens again under the same id, so its
 * history comes back with it: from the strip's closed tabs, else from the stack crewd saved for it. Only a tab
 * with neither (closed long ago, or before it ever loaded a page) stays a quiet chip.
 */
function TabRef({ id, name }: { id: string; name: string }) {
  const { browserTabs, closedTabs, openTab } = useChatActions();
  const open = browserTabs?.find((one) => one.id === id);
  const closed = open ? undefined : closedTabs?.find((one) => one.id === id);
  const saved = useSavedPage(id, !open && !closed && !!openTab);
  const target: MentionTarget = { id, name, kind: "tab", url: open?.url ?? closed?.url ?? saved?.url };
  if (open && openTab) return <Mention target={target} onOpen={() => openTab(id)} />;
  if (closed && openTab) return <Mention target={target} onOpen={() => openTab(id)} hint="Closed: open it again" />;
  if (saved && openTab) return <Mention target={target} onOpen={() => openTab(id, saved)} hint="Closed: open it again" />;
  return <Mention target={target} gone="This tab was closed and can't be opened again" />;
}

/** The stacks already asked for, by tab id: a closed tab's does not change, and many chips may name one. */
const savedPages = new Map<string, Promise<{ url: string; title: string } | null>>();

/** The page crewd saved for a closed tab, its active entry, when `wanted`; null when there is none, or until it is read. */
function useSavedPage(id: string, wanted: boolean): { url: string; title: string } | null {
  const [page, setPage] = useState<{ id: string; page: { url: string; title: string } | null } | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let asked = savedPages.get(id);
    if (!asked) {
      asked = browserPageGet(id).then(
        (row) => {
          const stack = row && parseSnapshot(row.entriesJson, row.activeIndex);
          const entry = stack?.entries[stack.index];
          return entry ? { url: entry.url, title: entry.title } : null;
        },
        () => null,
      );
      savedPages.set(id, asked);
    }
    let live = true;
    void asked.then((found) => live && setPage({ id, page: found }));
    return () => {
      live = false;
    };
  }, [id, wanted]);
  return wanted && page?.id === id ? page.page : null;
}
