import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "../../kit/Button";
import { CancelEdit } from "../../kit/CancelEdit";
import { EditFoot } from "../../kit/EditFoot";
import { isTaken } from "../../lib/newBot";
import { toField, whileFieldShows } from "../../state/fieldFocus";
import { changeDraft, chooseFor, createBot, dealFaces, fitDraft, goFurther, leaveNewBot, stayInNewBot, useBotNames, useMachineOf, useNewBots, useStanding, useUnable, type BotDraft } from "../../state/newBots";
import { DoesField } from "./DoesField";
import { FacePicker } from "./FacePicker";
import { leftBehind } from "./leftBehind";
import { NameField } from "./NameField";
import { partMove, type PartMove } from "./partMove";
import { RunsWith } from "./RunsWith";

/** The page a bot is made in: who it is, and then what it does. Its chat takes its place. */
export default function NewBot({ workspaceId }: { workspaceId: string }) {
  const draft = useNewBots((state) => state[workspaceId]);
  return draft ? <Draft key={draft.id} workspaceId={workspaceId} draft={draft} /> : null;
}

function Draft({ workspaceId, draft }: { workspaceId: string; draft: BotDraft }) {
  const { id, face, hand, name, does, choice, further = false } = draft;
  const page = useRef<HTMLDivElement>(null);
  const { making, problem, asking } = useStanding(workspaceId);
  const envId = useMachineOf(workspaceId, draft);
  const unable = useUnable(envId, choice.provider);
  const taken = isTaken(name, useBotNames(workspaceId).split("\n")) && !making;
  const ready = name.trim() !== "" && !taken;
  const [facing, setFacing] = useState(false);
  const faces = facing || !further;
  useEffect(() => void fitDraft(workspaceId), [workspaceId, envId]);

  const move = useRef<PartMove | null>(null);
  const was = useRef({ further, faces });
  useLayoutEffect(() => {
    if (was.current.further !== further || was.current.faces !== faces) move.current?.go();
    was.current = { further, faces };
  }, [further, faces]);
  useLayoutEffect(() => {
    move.current = partMove(page.current!.querySelector<HTMLElement>("[data-column]")!);
    return () => move.current?.stop();
  }, []);

  const doesKey = `${id} does`;
  const next = () => {
    if (!ready || making) return;
    goFurther(workspaceId);
    toField(doesKey);
  };
  const create = () => void createBot(workspaceId, () => leftBehind(page.current));
  const press = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return;
    // Not from a menu of it, which floats over the window.
    if (!event.currentTarget.contains(event.target as Node)) return;
    event.preventDefault();
    create();
  };

  return (
    <div
      ref={page}
      role="region"
      aria-label="New bot"
      tabIndex={-1}
      onKeyDown={press}
      // It starts at the same height whatever is in it, so its head stays where it is.
      className="flex min-h-0 flex-1 flex-col overflow-y-auto outline-none [scrollbar-gutter:stable_both-edges] before:flex-[0_0_max(0px,calc(round(down,50%,1px)-290px))] has-data-foot:scroll-pb-22"
    >
      <div data-column className="mx-auto w-full max-w-[512px] flex-none px-4 pt-6 pb-10">
        <h1 className="mb-5 text-center text-dialog font-strong text-t1">New bot</h1>
        <FacePicker
          face={face}
          hand={hand}
          open={faces}
          onOpen={further ? () => setFacing(!facing) : null}
          onPick={(next) => changeDraft(workspaceId, { face: next })}
          onDeal={() => dealFaces(workspaceId)}
        />
        <div data-part className="my-5">
          <NameField
            name={name}
            taken={taken}
            locked={making}
            onType={(name) => changeDraft(workspaceId, { name })}
            onEnter={further ? () => toField(doesKey) : next}
            onField={(field) => whileFieldShows(id, () => field.focus())}
          />
        </div>
        {further && (
          <>
            <div data-part className="mt-6">
              <DoesField does={does} locked={making} onType={(does) => changeDraft(workspaceId, { does })} onField={(field) => whileFieldShows(doesKey, () => field.focus())} />
            </div>
            <div data-part className="mt-5">
              <RunsWith workspaceId={workspaceId} envId={envId} choice={choice} onChoose={(change) => chooseFor(workspaceId, change)} onMachine={(next) => changeDraft(workspaceId, { envId: next })} />
            </div>
          </>
        )}
        <EditFoot stays problem={problem ?? undefined} notice={further ? unable : null} asking={asking}>
          <CancelEdit question="Discard this bot?" asking={asking} onLeave={() => leaveNewBot(workspaceId)} onStay={() => stayInNewBot(workspaceId)} onDiscard={() => leaveNewBot(workspaceId)} />
          {/* The second press of a double one is where Continue was: it makes nothing. */}
          <Button look="main" busy={making} disabled={!ready} onClick={(event) => (further ? event.detail < 2 && create() : next())}>
            {further ? "Create" : "Continue"}
          </Button>
        </EditFoot>
      </div>
    </div>
  );
}
