import { useEffect, useState, type ReactNode } from "react";
import { AskFirst } from "../../kit/AskFirst";
import { Button } from "../../kit/Button";
import { Card, CardRow } from "../../kit/Card";
import { Icon } from "../../kit/Icon";
import { Page } from "../../kit/Page";
import { Thing } from "../../kit/Thing";
import { useLanding } from "../../kit/useLanding";
import { useMedia } from "../../kit/useMedia";
import { failureText } from "../../lib/failure";
import { matches, PHONE } from "../../lib/media";
import { deleteBot } from "../../state/botEdit";
import { useChatMachine } from "../../state/chatMachine";
import { useFrame } from "../../state/frame";
import { useHasWords } from "../../state/fresh";
import { useHasLibrary } from "../../state/machineCan";
import { useMemory, watchMemory } from "../../state/memory";
import { chatWord, onScreenNow } from "../../state/onScreen";
import { placeBot, usePinned } from "../../state/pinned";
import { changeProfile, goToMemory, goToRoutines, saveName, shutProfile, type Profile } from "../../state/profiles";
import { watchRoutines } from "../../state/routines";
import type { FaceEdit } from "../face/edit";
import { FaceField } from "../face/FaceField";
import { NameField } from "../newBot/NameField";
import { goToChat, goToFind, goToLibrary } from "./go";
import { RunsWith } from "./RunsWith";
import { useBotRoutines } from "./useBotRoutines";
import type { Running } from "./useRunning";

type BotFieldsProps = { profile: Profile; /** What it is called now. */ name: string; /** Another has the name that is typed. */ taken: boolean; running: Running; edit: FaceEdit; /** Its face cannot be another now. */ faceLocked: boolean; /** The page of its face was just come back from. */ lands: boolean };

/** Everything of a bot that is changed here, each at once. What it is for is for the agents, and is not said. */
export function BotFields({ profile, name, taken, running, edit, faceLocked, lands }: BotFieldsProps) {
  const { workspaceId, sessionId, back, name: typed, problem } = profile;
  const off = useChatMachine(sessionId);
  const locked = off !== null;
  return (
    <Page label="Bot">
      <div data-flat className="grid grid-cols-[minmax(0,1fr)] gap-5 pt-1">
        <FaceField edit={edit} disabled={faceLocked} lands={lands} onOpen={(facing) => changeProfile({ facing })}>
          <NameField
            name={typed ?? name}
            wrong={taken || problem !== null}
            problem={taken ? "There is already a bot with that name" : problem}
            locked={locked}
            onType={(next) => changeProfile({ name: next, problem: null })}
            onDone={() => void saveName(taken)}
            onBlur={() => void saveName(taken)}
            onUndo={typed === null ? null : () => changeProfile({ name: null, problem: null })}
          />
        </FaceField>
        {off && (
          <p role="status" className="text-label text-t2">
            {off}
          </p>
        )}
        <Ways workspaceId={workspaceId} sessionId={sessionId} back={back} />
        <RunsWith workspaceId={workspaceId} sessionId={sessionId} running={running} disabled={locked} />
        <Acts workspaceId={workspaceId} sessionId={sessionId} name={name} off={locked} />
      </div>
    </Page>
  );
}

/** Its chat is what the window shows under them. A phone with its list over it does not show it. */
const isInSight = (sessionId: string) => onScreenNow().has(chatWord(sessionId)) && !(matches(PHONE) && useFrame.getState().peek === "yes");

/** Its chat, what it knows, what it made and what it does by itself. */
function Ways({ workspaceId, sessionId, back }: { workspaceId: string; sessionId: string; back: Profile["back"] }) {
  const [away] = useState(() => !isInSight(sessionId));
  const library = useHasLibrary(workspaceId);
  // A phone has no key for it, nor room for it over the chat.
  const phone = useMedia(PHONE);
  const words = useHasWords(sessionId);
  useEffect(() => watchMemory(sessionId), [sessionId]);
  useEffect(() => watchRoutines(workspaceId), [workspaceId]);
  const memories = useMemory((state) => state.rules[sessionId]?.length);
  const routines = useBotRoutines(workspaceId, sessionId);
  return (
    <Card role="list" aria-label="What it has">
      {away && <Way name="Message" lead={<Icon name="message" size={15} />} onPress={() => goToChat(workspaceId, sessionId)} />}
      <Way name="Memory" lead={<Icon name="thought" size={15} />} count={memories} back={back === "memory"} onPress={goToMemory} />
      {library && <Way name="Library" lead={<Thing name="library" size={18} />} onPress={() => goToLibrary(workspaceId, sessionId)} />}
      <Way name="Routines" lead={<Thing name="routines" size={18} />} count={routines && routines.state !== "loading" ? routines.ids.length : undefined} back={back === "routines"} onPress={goToRoutines} />
      {phone && words && <Way name="Find in chat" lead={<Icon name="search" size={15} />} onPress={() => goToFind(workspaceId, sessionId)} />}
    </Card>
  );
}

function Way({ name, lead, count, back = false, onPress }: { name: string; lead: ReactNode; count?: number | undefined; back?: boolean; onPress: () => void }) {
  const button = useLanding<HTMLButtonElement>(back);
  return (
    <CardRow role="listitem" lead={{ logo: lead }} name={name} press className="[&_[data-way]]:absolute">
      <button ref={button} type="button" data-way aria-label={count === undefined ? name : `${name}, ${count}`} className="inset-0 rounded-r2" onClick={onPress} />
      <span className="text-t3 tabular-nums">{count}</span>
      <Icon name="chevron-right" size={14} className="-mr-[4.8px] text-faint" />
    </CardRow>
  );
}

/** What is done to all of it. */
function Acts({ workspaceId, sessionId, name, off }: { workspaceId: string; sessionId: string; name: string; off: boolean }) {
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
    <div className="flex gap-2">
      <Button small icon={pinned ? "unpin" : "pin"} onClick={() => void placeBot(workspaceId, sessionId, { pinned: !pinned })}>
        {pinned ? "Unpin" : "Pin to top"}
      </Button>
      <AskFirst named icon="delete" label="Delete" question={`Delete ${name}?`} yes="Delete" problem={failed} disabled={off} onYes={remove} />
    </div>
  );
}
