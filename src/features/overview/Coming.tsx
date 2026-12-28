import { Icon } from "../../kit/Icon";
import { momentOf } from "../../lib/time";
import { BotFace } from "../../state/BotFace";
import { openRoutine } from "../../state/newRoutines";
import { useRoutines } from "../../state/routines";
import { useSessionRoutine } from "../../state/sessionRoutines";
import type { ChatMark } from "./Ask";
import { Rows } from "./Card";

type ComingProps = { workspaceId: string; now: number; Mark: ChatMark };

/** What runs next by itself, and who does it. */
export const Coming = ({ ids, ...rest }: ComingProps & { ids: readonly string[] }) => (
  <Rows label="Coming up">
    {ids.map((id) => (
      <Next key={id} id={id} {...rest} />
    ))}
  </Rows>
);

function Next({ id, workspaceId, now, Mark }: ComingProps & { id: string }) {
  const ofBot = useRoutines((state) => state.rows[id]);
  const other = useSessionRoutine(id);
  const one = ofBot ?? other;
  if (!one) return null;
  const { name, nextRunAt } = one;
  return (
    <div role="listitem" className="flex-none">
      <button type="button" data-stop title={name} onClick={() => openRoutine(workspaceId, id)} className="flex h-11 w-full items-center gap-2.5 rounded-r2 px-2 text-left transition-colors duration-120 hover:bg-hover">
        <span className="grid w-4 flex-none place-items-center text-t2">
          {ofBot ? <BotFace sessionId={ofBot.sessionId} size={20} /> : other?.chat.kind === "session" ? <Mark id={other.chat.sessionId} size={20} /> : <Icon name="new-session" />}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate leading-5 text-t1">{name}</span>
          {nextRunAt && <span className="truncate text-small text-t3">{momentOf(nextRunAt, now)}</span>}
        </span>
      </button>
    </div>
  );
}
