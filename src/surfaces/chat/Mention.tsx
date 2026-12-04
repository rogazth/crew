import { GitBranchIcon, SquareTerminalIcon } from "lucide-react";
import type { CSSProperties } from "react";
import { BotAvatar } from "../../chrome/BotAvatar";
import { ProviderIcon } from "../../chrome/ProviderIcon";
import { useBotInk } from "../../hooks/useBotInk";
import { useChatActions } from "./context";
import { mentionKind, type MentionTarget } from "./mentionTarget";
import { useChipTarget } from "./useChipTarget";

/** What stands before a name: a bot's face, a worktree's branch, a session's CLI, or a neutral mark when that is unknown. */
export function AgentMark({ target, className }: { target: Omit<MentionTarget, "name">; className: string }) {
  if (target.kind === "bot" && target.id) return <BotAvatar seed={target.id} bare className={`${className} shrink-0`} />;
  if (target.kind === "worktree") return <GitBranchIcon aria-hidden className={`${className} shrink-0`} />;
  if (target.provider) return <ProviderIcon provider={target.provider} className={`${className} shrink-0`} />;
  return <SquareTerminalIcon aria-hidden className={`${className} shrink-0 text-icon`} />;
}

/**
 * An agent named in text, the one look for it everywhere: a reply, your bubble, a beat, a
 * letter's line (the composer's chip draws the same markup, `.crew-mention`, outside React).
 * Its mark and its name, in ink; a bot's name in its face's color. No box at rest; one that
 * opens it (`onOpen`) shows a soft fill on hover, which its own padding has room for.
 */
export function Mention({ target, onOpen }: { target: MentionTarget; onOpen?: (() => void) | undefined }) {
  const ink = useBotInk(target.kind === "bot" && target.id ? target.id : "");
  const props = {
    className: "crew-mention",
    "data-kind": target.kind,
    ...(target.id ? { "data-agent-ref": target.id } : {}),
    ...(ink ? { style: { "--mention-ink": ink } as CSSProperties } : {}),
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

/** A `[@Name](crew:id)` link: the mention when the id is known, with the name it has now; the `@Name` it was written with when not. */
export function CrewRef({ id, name }: { id: string; name: string }) {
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
