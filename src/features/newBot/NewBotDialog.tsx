import { useEffect } from "react";
import { Button } from "../../kit/Button";
import { Dialog, DialogFoot, DialogTitle } from "../../kit/Dialog";
import { TextField } from "../../kit/Field";
import { FormField } from "../../kit/Form";
import { NO_ASKS } from "../../kit/noAsks";
import { isTaken } from "../../lib/newBot";
import { changeDraft, chooseFor, createBot, dealFaces, fitDraft, leaveNewBot, useBotNames, useMachineOf, useNewBot, useUnable, wentToBot, type BotDraft } from "../../state/newBots";
import { FacePicker } from "./FacePicker";
import { NameField } from "./NameField";
import { RunsWith } from "./RunsWith";

const FORM = "new-bot";
const faceNow = () => document.querySelector(`#${FORM} [data-big-face]`)?.getBoundingClientRect() ?? null;
const toInstructions = () => document.querySelector<HTMLElement>(`#${FORM} textarea`)?.focus();
const create = () => void createBot(faceNow);

/** All there is to say of a bot before it is made. Only its name is needed. Its chat opens once it is. */
export default function NewBotDialog({ open, draft }: { open: boolean; draft: BotDraft }) {
  const { workspaceId, face, hand, name, does, choice } = draft;
  const { making, problem } = useNewBot();
  const envId = useMachineOf(draft);
  const unable = useUnable(envId, choice.provider);
  const taken = isTaken(name, useBotNames(workspaceId).split("\n")) && !making && open;
  useEffect(() => void fitDraft(), [envId, draft.id]);

  return (
    <Dialog
      open={open}
      label="New bot"
      width={480}
      tall={488}
      head={<DialogTitle>New bot</DialogTitle>}
      foot={
        <DialogFoot problem={taken ? "There is already a bot with that name" : problem} notice={unable}>
          <Button small data-leaves="" onClick={leaveNewBot}>
            Cancel
          </Button>
          <Button small look="main" busy={making} disabled={name.trim() === "" || taken} onClick={create}>
            Create
          </Button>
        </DialogFoot>
      }
      onSubmit={create}
      onLeave={leaveNewBot}
      asks={NO_ASKS}
      goesOn={wentToBot}
    >
      <div id={FORM} className="grid grid-cols-[minmax(0,1fr)] gap-5 px-5 pt-4 pb-2.5">
        <FacePicker face={face} hand={hand} disabled={making} onPick={(next) => changeDraft({ face: next })} onDeal={dealFaces}>
          <NameField name={name} wrong={taken} locked={making} onType={(name) => changeDraft({ name })} onDone={toInstructions} />
        </FacePicker>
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
    </Dialog>
  );
}
