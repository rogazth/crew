import { useState } from "react";
import { ButtonGroup, GroupButton } from "../../kit/ButtonGroup";
import { MenuItem } from "../../kit/Menu";
import { More } from "../../kit/More";
import { failureText } from "../../lib/failure";
import { isTaken } from "../../lib/newBot";
import { changeBot, deleteBot } from "../../state/botEdit";
import { useChatMachine } from "../../state/chatMachine";
import { useBotNames } from "../../state/newBots";
import { placeBot, usePinned } from "../../state/pinned";
import { talkTo } from "../../state/profiles";
import { useSessions } from "../../state/sessions";
import { FaceButton } from "./FaceButton";
import { InPlace } from "./InPlace";

type WhoProps = { workspaceId: string; sessionId: string };

/** Its face, its name and what it does, each changed where it is, and the way to its chat. */
export function Who({ workspaceId, sessionId }: WhoProps) {
  const name = useSessions((state) => state.rows[sessionId]?.name ?? "");
  const does = useSessions((state) => state.rows[sessionId]?.description ?? "");
  const names = useBotNames(workspaceId).split("\n");
  const off = useChatMachine(sessionId);
  const others = names.toSpliced(names.indexOf(name), 1);
  return (
    <header className="flex flex-none flex-col gap-2 @min-[560px]:flex-row @min-[560px]:items-start @min-[560px]:gap-3.5">
      <div className="flex items-start justify-between @min-[560px]:contents">
        <FaceButton sessionId={sessionId} />
        <div className="flex flex-none @min-[560px]:order-last">
          <Acts workspaceId={workspaceId} sessionId={sessionId} name={name} off={off !== null} />
        </div>
      </div>
      <div className="min-w-0 flex-1 @min-[560px]:pt-3">
        <InPlace
          label="Name"
          value={name}
          locked={off !== null}
          needed
          className="text-dialog font-strong text-ellipsis"
          wrong={(typed) => (isTaken(typed, others) ? "There is already a bot with that name" : null)}
          onSave={(next) => changeBot(sessionId, { name: next })}
        />
        <InPlace label="What it does" value={does} placeholder="What does it do?" long locked={off !== null} className="leading-5" onSave={(next) => changeBot(sessionId, { description: next })} />
        {off && <p className="pt-1 text-label text-t3">{off}</p>}
      </div>
    </header>
  );
}

function Acts({ workspaceId, sessionId, name, off }: WhoProps & { name: string; off: boolean }) {
  const pinned = usePinned((state) => state[workspaceId]?.includes(sessionId) ?? false);
  const [problem, setProblem] = useState<string>();
  const remove = async () => {
    setProblem(undefined);
    await deleteBot(sessionId).catch((failure: unknown) => setProblem(failureText(failure)));
  };
  return (
    <ButtonGroup>
      <GroupButton icon="message" onClick={() => talkTo(workspaceId, sessionId)}>
        Message
      </GroupButton>
      <More of={name} problem={problem} disabled={off} onRemove={remove}>
        <MenuItem icon={pinned ? "unpin" : "pin"} onClick={() => void placeBot(workspaceId, sessionId, { pinned: !pinned })}>
          {pinned ? "Unpin" : "Pin to top"}
        </MenuItem>
      </More>
    </ButtonGroup>
  );
}
