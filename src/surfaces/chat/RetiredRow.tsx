import { ProviderIcon } from "../../chrome/ProviderIcon";
import { useProviderStatus } from "../../hooks/useProviderStatus";
import { envOfSession } from "../../lib/client/registry";
import { providerLabel } from "../../lib/providers";
import type { Session } from "../../lib/types";
import { RAISED } from "../settings/ui";
import { ActionWord } from "./ComposerParts";
import { useChatActions } from "./context";

/**
 * Where the composer goes on a session whose provider Crew no longer runs: the
 * chat still reads, nothing new can be sent, and Grok is a click away: a new
 * session with it, or its install when the machine does not have it yet.
 */
export function RetiredRow({ session }: { session: Pick<Session, "id" | "provider" | "worktree"> }) {
  const { startSession, openProvider } = useChatActions();
  const envId = envOfSession(session.id);
  const { providers } = useProviderStatus(envId);
  // Unknown until the machine answers: no action yet, rather than one that changes under the pointer.
  const grok = providers?.find((provider) => provider.id === "grok");
  const name = providerLabel(session.provider);
  return (
    <div className="mx-auto w-full max-w-chat shrink-0 px-6 pb-2">
      <div
        data-retired-row
        role="status"
        title="You can still read this chat, but it can't take new messages."
        className={`flex h-10 min-w-0 items-center gap-2.5 rounded-xl pr-1.5 pl-2.5 text-[12.5px] whitespace-nowrap ${RAISED}`}
      >
        <ProviderIcon provider={session.provider} className="size-4 opacity-70" />
        <span className="min-w-0 truncate font-medium text-text">{name} is no longer available. It's now Grok Build.</span>
        <span className="flex-1" />
        {providers === null ? null : grok?.installed ? (
          startSession && <ActionWord onClick={() => startSession("grok", session.worktree)}>New session with Grok</ActionWord>
        ) : (
          openProvider && <ActionWord onClick={() => openProvider("grok", envId)}>Install Grok Build</ActionWord>
        )}
      </div>
    </div>
  );
}
