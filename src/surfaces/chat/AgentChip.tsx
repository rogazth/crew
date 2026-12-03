import { GitBranchIcon } from "lucide-react";
import { BotAvatar } from "../../chrome/BotAvatar";
import { ProviderIcon } from "../../chrome/ProviderIcon";
import { useChatActions } from "./context";
import { useChipTarget, type ChipTarget } from "./useChipTarget";

/** The pill for a bot, a session or a worktree; it opens that session or that folder. */
export function AgentChip({ target }: { target: ChipTarget }) {
  const { openFolder, openSession } = useChatActions();
  return (
    <button
      type="button"
      onClick={() => (target.kind === "worktree" ? openFolder(target.id) : openSession(target.id))}
      title={`${target.kind} ${target.id}`}
      className="crew-file-ref"
      data-agent-ref={target.id}
    >
      {target.kind === "worktree" ? (
        <GitBranchIcon className="size-3 self-center" aria-hidden />
      ) : target.kind === "bot" ? (
        <BotAvatar seed={target.id} bare className="size-3.5 self-center" />
      ) : (
        <ProviderIcon provider={target.provider} className="size-3 self-center" />
      )}
      <span className="crew-file-ref-name">{target.name}</span>
    </button>
  );
}

/** A `[@Name](crew:id)` link: the chip when the id is known, the `@Name` it was written with when not. */
export function CrewRef({ id, name }: { id: string; name: string }) {
  const target = useChipTarget(id);
  return target ? <AgentChip target={target} /> : <>@{name}</>;
}
