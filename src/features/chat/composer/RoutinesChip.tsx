import { Popover } from "@base-ui/react/popover";
import { Glide } from "../../../kit/Glide";
import { Icon } from "../../../kit/Icon";
import { Lead } from "../../../kit/Menu";
import { ITEM, LINE, LIST } from "../../../kit/popup";
import { isRunning } from "../../../lib/routines";
import { momentOf } from "../../../lib/time";
import { newRoutineIn, openRoutine } from "../../../state/newRoutines";
import { useRoutinesOfSession, type SessionRoutine } from "../../../state/sessionRoutines";
import { TrayMenu } from "./TrayMenu";

const saidOf = (one: SessionRoutine) => (isRunning(one.runs) ? "Running now" : one.enabled && one.nextRunAt ? momentOf(one.nextRunAt) : "Paused");

/** The routines that go on with this session, by when they run next. Nothing at all while it has none. */
export function RoutinesChip({ sessionId }: { sessionId: string }) {
  const mine = useRoutinesOfSession(sessionId);
  const [first, ...rest] = mine.toSorted((a, b) => (a.nextRunAt ?? Infinity) - (b.nextRunAt ?? Infinity) || 0);
  if (!first) return null;
  return (
    <TrayMenu label="Routines" picture={<Icon name="routines" size={14} />} said={<span className="truncate @max-[420px]/chat:hidden">{saidOf(first)}</span>}>
      <div className={LIST}>
        <Glide rows />
        {[first, ...rest].map((one) => (
          <Popover.Close key={one.id} data-row title={one.name} className={ITEM} onClick={() => openRoutine(one.workspaceId, one.id)}>
            <Lead>
              <Icon name="routines" size={15} />
            </Lead>
            <span className="min-w-0 flex-1 truncate">{one.name}</span>
            <span className="flex-none pl-3 text-label text-t3">{saidOf(one)}</span>
          </Popover.Close>
        ))}
      </div>
      <div className={LINE} />
      <Popover.Close className={`${ITEM} hover:bg-hover`} onClick={() => newRoutineIn(sessionId)}>
        <Lead>
          <Icon name="plus" size={15} />
        </Lead>
        New routine
      </Popover.Close>
    </TrayMenu>
  );
}
