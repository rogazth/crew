import { Button } from "../kit/Button";
import { Icon } from "../kit/Icon";
import { seenInLine } from "../lib/seen";
import { BotFace } from "../state/BotFace";
import { revokeAccess } from "../state/browserAccess";
import { useHolds } from "../state/browserHolds";
import { useSessions } from "../state/sessions";
import { useShallow } from "zustand/react/shallow";

/** Who uses the person's browser now, each with its Stop, whatever workspace is on screen: what they do may be in another. */
export function BrowserMark({ over = false }: { over?: boolean }) {
  // By session, which is in several pages at times.
  const users = useHolds(useShallow((holds) => [...new Set(Object.values(holds).map(({ machine, sessionId }) => `${machine}\n${sessionId}`))].sort()));
  if (users.length === 0) return null;
  return (
    <div role="group" aria-label="Agents in your browser" data-over={over || undefined} className="flex min-w-0 flex-col data-over:rounded-r3 data-over:bg-pop data-over:p-1 data-over:shadow-float">
      {users.map((user) => (
        <User key={user} user={user} />
      ))}
    </div>
  );
}

function User({ user }: { user: string }) {
  const [envId, sessionId] = user.split("\n") as [string, string];
  const holder = useHolds((holds) => Object.values(holds).find((hold) => hold.sessionId === sessionId && hold.machine === envId)?.holder ?? "");
  const bot = useSessions((state) => state.rows[sessionId]?.kind === "bot");
  const name = seenInLine(holder);
  const words = "is using your browser";
  return (
    <div className="flex h-[30px] min-w-0 items-center gap-2 pl-1.5 text-label text-t2">
      <span className="grid w-4 flex-none place-items-center">{bot ? <BotFace sessionId={sessionId} size={16} /> : <Icon name="web" size={15} />}</span>
      <span role="status" title={`${name} ${words}`} className="flex min-w-0 flex-1 gap-[0.27em] whitespace-nowrap">
        <span className="truncate text-t1">{name}</span>
        <span className="flex-none">{words}</span>
      </span>
      <Button small look="quiet" className="px-1.5!" title="It stops using your browser, and its leave is over" onClick={() => revokeAccess(envId, sessionId)}>
        Stop
      </Button>
    </div>
  );
}
