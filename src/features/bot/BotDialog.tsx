import { useEffect, useState } from "react";
import { AskFirst } from "../../kit/AskFirst";
import { Button } from "../../kit/Button";
import { Dialog, DialogFoot, DialogTitle } from "../../kit/Dialog";
import { Empty } from "../../kit/Empty";
import { Icon } from "../../kit/Icon";
import { IconButton } from "../../kit/IconButton";
import { Waiting } from "../../kit/Waiting";
import { failureText } from "../../lib/failure";
import { isTaken } from "../../lib/newBot";
import { deleteBot } from "../../state/botEdit";
import { useChatMachine, useUnlistedChat } from "../../state/chatMachine";
import { wakeMachines } from "../../state/machines";
import { newBot, useBotNames } from "../../state/newBots";
import { placeBot, usePinned } from "../../state/pinned";
import { changeProfile, closeProfile, discardInProfile, goFromProfile, leaveMemory, shutProfile, stayInProfile, wentFromProfile, type Profile } from "../../state/profiles";
import { useSessions } from "../../state/sessions";
import { EditorPreview } from "../face/EditorPreview";
import { FaceHead, FacePage } from "../face/FacePage";
import { useFacePage } from "../face/useFacePage";
import { BotFields } from "./BotFields";
import { goToChat } from "./go";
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
  return (
    <Dialog
      open={open}
      label={name.is ? `${name.is}, settings` : "Bot settings"}
      width={480}
      tall={568}
      steady
      head={page ? <FaceHead {...edit} onBack={leaveFace} /> : <DialogTitle>{name.is ?? "Bot"}</DialogTitle>}
      foot={main && !page && <Foot workspaceId={workspaceId} sessionId={sessionId} name={known} problem={taken ? "There is already a bot with that name" : (profile.problem ?? running.problem)} />}
      onLeave={(escape) => (escape && page ? leaveFace() : escape && at === "memory" ? leaveMemory() : closeProfile())}
      asks={{ on: profile.asking !== null, question: "Discard changes?", onStay: stayInProfile, onDiscard: discardInProfile }}
      goesOn={wentFromProfile}
    >
      <EditorPreview open={open && main && profile.facing && !locked} />
      {known === undefined ? (
        open && <Unlisted workspaceId={workspaceId} />
      ) : at === "memory" ? (
        <Memory key={sessionId} profile={profile} name={known} />
      ) : page ? (
        <FacePage {...edit} />
      ) : (
        <BotFields key={sessionId} profile={profile} name={known} taken={taken} running={running} edit={edit} faceLocked={locked} lands={lands} />
      )}
    </Dialog>
  );
}

function Foot({ workspaceId, sessionId, name, problem }: { workspaceId: string; sessionId: string; name: string; problem: string | null }) {
  const off = useChatMachine(sessionId);
  const pinned = usePinned((state) => state[workspaceId]?.includes(sessionId) ?? false);
  const [failed, setFailed] = useState<string>();
  const remove = async () => {
    try {
      await deleteBot(sessionId);
      shutProfile();
    } catch (failure) {
      setFailed(failureText(failure));
    }
  };
  return (
    <DialogFoot problem={problem} notice={off} start={<AskFirst named icon="delete" label="Delete" question={`Delete ${name}?`} yes="Delete" problem={failed} disabled={off !== null} onYes={remove} />}>
      <IconButton icon={pinned ? "unpin" : "pin"} label={pinned ? "Unpin" : "Pin to top"} onClick={() => void placeBot(workspaceId, sessionId, { pinned: !pinned })} />
      <Button small icon="message" onClick={() => goToChat(workspaceId, sessionId)}>
        Message
      </Button>
    </DialogFoot>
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
