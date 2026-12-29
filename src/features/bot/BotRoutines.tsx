import { useEffect } from "react";
import { BigCards } from "../../kit/BigCard";
import { Button } from "../../kit/Button";
import { ListPage } from "../../kit/ListPage";
import { Thing } from "../../kit/Thing";
import { useChatMachine, wakeChatMachine } from "../../state/chatMachine";
import { standingOfList } from "../../state/machineLists";
import { discardInProfile, dropRoutine, goToRoutine, leaveRoutine, leaveRoutines, savedRoutine, stayInProfile, typeRoutine, undoRoutine, type Profile } from "../../state/profiles";
import { reloadRoutines, watchRoutines } from "../../state/routines";
import { NEW } from "../../state/subviews";
import { BotCard } from "../routines/RoutineCards";
import { NewRoutinePage, RoutinePage } from "../routines/RoutinePage";
import { useByNext } from "../routines/useByNext";
import { useBotRoutines } from "./useBotRoutines";

/** What a bot does by itself: the list, the one that is open, or one that is being made. */
export function BotRoutines({ profile, name }: { profile: Profile; name: string }) {
  const { workspaceId, sessionId, routine, edit, from } = profile;
  useEffect(() => watchRoutines(workspaceId), [workspaceId]);
  const list = useBotRoutines(workspaceId, sessionId);
  const ids = useByNext(list?.ids ?? []);
  const off = useChatMachine(sessionId);
  const gone = routine !== null && routine !== NEW && list?.state === "ready" && !list.ids.includes(routine);
  useEffect(() => void (gone && dropRoutine()), [gone]);

  // The dialog itself asks before what is typed is let go of.
  const inside = { back: { name: "Routines", go: leaveRoutine }, edit, asking: false, type: typeRoutine, onSaved: savedRoutine, onStay: stayInProfile, onDiscard: discardInProfile };
  if (routine === NEW) return <NewRoutinePage workspaceId={workspaceId} sessionId={sessionId} off={off !== null} {...inside} />;
  if (routine !== null && list?.ids.includes(routine)) return <RoutinePage key={routine} ofBot id={routine} workspaceId={workspaceId} onUndo={undoRoutine} {...inside} />;
  const standing = standingOfList(list && [list]);
  return (
    <ListPage
      title="Routines"
      inside={{ name, go: leaveRoutines }}
      add={
        <Button small={standing === "list"} icon="plus" disabled={off !== null} onClick={() => goToRoutine(NEW)}>
          New routine
        </Button>
      }
      standing={standing}
      lead={<Thing name="routines" size={30} />}
      none="No routines yet"
      off={off}
      back={from !== null}
      onRetry={reloadRoutines}
      onWake={() => wakeChatMachine(sessionId)}
    >
      <BigCards label="Routines">
        {ids.map((id) => (
          <BotCard key={id} id={id} workspaceId={workspaceId} several={false} off={off !== null} ofBot={{ from: from === id, onOpen: () => goToRoutine(id) }} />
        ))}
      </BigCards>
    </ListPage>
  );
}
