import { ServerIcon } from "lucide-react";
import { useNow } from "../../hooks/useNow";
import { reconnect, type EnvLink } from "../../lib/client/registry";
import { lastSeenText } from "../../lib/envText";
import { RAISED } from "../settings/ui";
import { ActionWord } from "./ComposerParts";

/**
 * Where the composer goes while the session's machine is off: the chat still
 * reads as this window had it, and what was being written waits in its draft.
 */
export function OffRow({ link }: { link: EnvLink }) {
  const now = useNow(60_000);
  const connecting = link.status === "connecting";
  const text = link.mismatch
    ? `${link.name} needs an update before you can write here. Settings, Machines has it.`
    : connecting
      ? `Connecting to ${link.name}…`
      : `${link.name} is off. You can write here when it's back on.`;
  const seen = link.mismatch || connecting ? null : lastSeenText(link, now);
  return (
    <div className="mx-auto w-full max-w-chat shrink-0 px-6 pb-2">
      <div
        data-off-row
        role="status"
        title={text}
        className={`flex h-10 min-w-0 items-center gap-2.5 rounded-xl pr-1.5 pl-2.5 text-[12.5px] whitespace-nowrap ${RAISED}`}
      >
        <ServerIcon className="size-4 shrink-0 text-text-muted" />
        <span className="min-w-0 truncate font-medium text-text">{text}</span>
        {seen && <span className="shrink-0 text-text-muted tabular-nums">{seen}</span>}
        <span className="flex-1" />
        {!link.mismatch && !connecting && <ActionWord onClick={() => reconnect(link.id)}>Try again</ActionWord>}
      </div>
    </div>
  );
}
