import { useEffect } from "react";
import { Button } from "../../kit/Button";
import { Dialog, DialogFoot, DialogTitle } from "../../kit/Dialog";
import { TextField } from "../../kit/Field";
import { FormField } from "../../kit/Form";
import { NO_ASKS } from "../../kit/noAsks";
import type { Face } from "../../lib/botFace";
import { isTaken } from "../../lib/newBot";
import { BigFace } from "../../state/BotFace";
import { changeDraft, chooseFor, createBot, fitDraft, leaveNewBot, useBotNames, useMachineOf, useNewBot, useUnable, wentToBot, type BotDraft } from "../../state/newBots";
import { EditorPreview } from "../face/EditorPreview";
import { FaceField } from "../face/FaceField";
import { FaceHead, FacePage } from "../face/FacePage";
import { useFacePage } from "../face/useFacePage";
import { NameField } from "./NameField";
import { RunsWith } from "./RunsWith";

const FORM = "new-bot";
const faceNow = () => document.querySelector(`#${FORM} [data-big-face]`)?.getBoundingClientRect() ?? null;
const toInstructions = () => document.querySelector<HTMLElement>(`#${FORM} textarea`)?.focus();
const create = () => void createBot(faceNow);

/** All there is to say of a bot before it is made. Only its name is needed. Its chat opens once it is. */
export default function NewBotDialog({ open, draft }: { open: boolean; draft: BotDraft }) {
  const { workspaceId, face, was, facing, name, does, choice } = draft;
  const { making, problem } = useNewBot();
  const envId = useMachineOf(draft);
  const unable = useUnable(envId, choice.provider);
  const taken = isTaken(name, useBotNames(workspaceId).split("\n")) && !making && open;
  useEffect(() => void fitDraft(), [envId, draft.id]);

  const edit = { face, was, big: (size: number) => <BigFace face={face} size={size} />, onChange: (face: Face) => changeDraft({ face }) };
  const { page, lands } = useFacePage(open, facing);
  const leaveFace = () => changeDraft({ facing: false });
  return (
    <Dialog
      open={open}
      label="New bot"
      width={480}
      tall={488}
      head={page ? <FaceHead {...edit} onBack={leaveFace} /> : <DialogTitle>New bot</DialogTitle>}
      foot={
        <DialogFoot gone={page} problem={taken ? "There is already a bot with that name" : problem} notice={unable}>
          <Button small data-leaves="" onClick={leaveNewBot}>
            Cancel
          </Button>
          <Button small look="main" busy={making} disabled={name.trim() === "" || taken} onClick={create}>
            Create
          </Button>
        </DialogFoot>
      }
      {...(!page && { onSubmit: create })}
      onLeave={(escape) => (escape && page ? leaveFace() : leaveNewBot())}
      asks={NO_ASKS}
      goesOn={wentToBot}
    >
      <EditorPreview open={open && facing} />
      {page ? (
        <FacePage {...edit} />
      ) : (
        <div id={FORM} className="grid grid-cols-[minmax(0,1fr)] gap-5 px-5 pt-4 pb-2.5">
          <FaceField edit={edit} open={open && facing} disabled={making} lands={lands} onOpen={(facing) => changeDraft({ facing })}>
            <NameField name={name} wrong={taken} locked={making} onType={(name) => changeDraft({ name })} onDone={toInstructions} />
          </FaceField>
          <FormField name="Instructions">
            <TextField
              className="max-h-46 min-h-18 [scrollbar-width:none]"
              placeholder="What should this bot do?"
              value={does}
              readOnly={making}
              onChange={(event) => changeDraft({ does: event.target.value })}
            />
          </FormField>
          <RunsWith workspaceId={workspaceId} envId={envId} choice={choice} disabled={making} onChoose={chooseFor} onMachine={(next) => changeDraft({ envId: next })} />
        </div>
      )}
    </Dialog>
  );
}
