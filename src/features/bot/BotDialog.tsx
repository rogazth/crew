import { useEffect, useState } from "react";
import { Button } from "../../kit/Button";
import { Dialog, DialogTitle } from "../../kit/Dialog";
import { Empty } from "../../kit/Empty";
import { Icon } from "../../kit/Icon";
import { useMedia } from "../../kit/useMedia";
import { Waiting } from "../../kit/Waiting";
import { PHONE } from "../../lib/media";
import { isTaken } from "../../lib/newBot";
import { useUnlistedChat } from "../../state/chatMachine";
import { wakeMachines } from "../../state/machines";
import { newBot, useBotNames } from "../../state/newBots";
import { changeProfile, closeProfile, discardInProfile, goFromProfile, stayInProfile, stepBack, wentFromProfile, type Profile } from "../../state/profiles";
import { useSessions } from "../../state/sessions";
import { FaceHead, FacePage } from "../face/FacePage";
import { useFacePage } from "../face/useFacePage";
import { BotFields } from "./BotFields";
import { BotRoutines } from "./BotRoutines";
import { Memory } from "./Memory";
import { useFaceEdit } from "./useFaceEdit";
import { useRunning } from "./useRunning";

/** What a bot is called, its face, what it runs with, and the ways to what it knows, what it made and what it does by itself. */
export default function BotDialog({ open, profile }: { open: boolean; profile: Profile }) {
  const { workspaceId, sessionId, at } = profile;
  const known = useSessions((state) => state.rows[sessionId]?.name);
  // Its name is still in the head as it goes.
  const [name, setName] = useState({ of: sessionId, is: known });
  if (name.of !== sessionId || (known !== undefined && known !== name.is)) setName({ of: sessionId, is: known });
  const running = useRunning(sessionId);
  const names = useBotNames(workspaceId).split("\n");
  const taken = profile.name !== null && isTaken(profile.name, names.toSpliced(names.indexOf(known ?? ""), 1));
  const main = known !== undefined && at === "all";
  const { edit, locked } = useFaceEdit(profile);
  const { page, lands } = useFacePage(open, main && profile.facing && !locked);
  const leaveFace = () => changeProfile({ facing: false });
  const phone = useMedia(PHONE);
  // On a phone what is inside it has only its own title and the way back.
  const inside = phone && known !== undefined && at !== "all";
  return (
    <Dialog
      open={open}
      label={name.is ? `${name.is}, settings` : "Bot settings"}
      width={480}
      tall={580}
      steady
      head={page ? <FaceHead {...edit} onBack={leaveFace} /> : inside ? null : <DialogTitle>{name.is ?? "Bot"}</DialogTitle>}
      unmarked={inside}
      foot={null}
      onLeave={(escape) => (!escape ? closeProfile() : page ? leaveFace() : stepBack())}
      // On a phone a memory is written in a drawer over this one (MemoryDrawer), which asks for itself.
      asks={{ on: profile.asking !== null && !(phone && at === "memory" && profile.writing !== null), question: "Discard changes?", onStay: stayInProfile, onDiscard: discardInProfile }}
      goesOn={wentFromProfile}
    >
      {known === undefined ? (
        open && <Unlisted workspaceId={workspaceId} />
      ) : at === "memory" ? (
        <Memory key={sessionId} profile={profile} name={known} />
      ) : at === "routines" ? (
        <BotRoutines key={sessionId} profile={profile} name={known} />
      ) : page ? (
        <FacePage {...edit} />
      ) : (
        <BotFields key={sessionId} profile={profile} name={known} taken={taken} running={running} edit={edit} faceLocked={locked} lands={lands} />
      )}
    </Dialog>
  );
}

/** It is on no list: its machine may not have answered yet. */
function Unlisted({ workspaceId }: { workspaceId: string }) {
  const found = useUnlistedChat(workspaceId);
  // Nothing typed over it has anywhere to go.
  useEffect(() => void (found === "gone" && discardInProfile()), [found]);
  if (found === "soon") return <Waiting />;
  return found === "gone" ? (
    <Empty of="page" lead={<Icon name="profile" />} title="This bot no longer exists">
      <Button icon="plus" onClick={() => goFromProfile(() => newBot(workspaceId))}>
        New bot
      </Button>
    </Empty>
  ) : (
    <Empty of="page" lead={<Icon name="laptop" />} title={found.off}>
      <Button onClick={() => wakeMachines(workspaceId)}>Try again</Button>
    </Empty>
  );
}
