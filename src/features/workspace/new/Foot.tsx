import { Button } from "../../../kit/Button";
import { CancelEdit } from "../../../kit/CancelEdit";
import { useGithub } from "../pages/github";
import { discardDraft, leaveDraft, nameOf, stayInDraft, useDraft, type Step } from "./draft";

/** Under every question, in the same place: the way back, how far one is, and the one way on. */
export function Foot({ asks, onBack, onGo }: { /** Whether the question about connectors is one of them. */ asks: boolean; onBack: () => void; onGo: () => void }) {
  const steps: Step[] = asks ? ["name", "files", "connectors"] : ["name", "files"];
  const { step, stage, page, problem, notice, asking, adding } = useDraft();
  const named = useDraft((state) => nameOf(state).trim() !== "");
  const none = useDraft((state) => state.drafts.length === 0);
  // Connecting GitHub is then what the page is about.
  const unlinked = useGithub((state) => !state.old && state.answer?.status.state !== "ready");
  const said = problem ?? notice;
  // Made, and there is something to read before it goes.
  const read = stage === "made" && problem !== null;
  const making = stage !== "draft" && !read;
  const last = steps.at(-1) === step;
  const empty = step === "files" && none;
  const words = read ? "Open" : last ? "Create" : empty ? "Skip" : "Continue";
  // Nothing chosen makes it no black button: it is passed over quietly, or made all the same.
  const look = empty ? (last ? "raised" : "quiet") : page === "github" && unlinked ? "raised" : "main";
  return (
    <footer className="flex-none pt-3">
      {/* Its room is always there. */}
      <p role={problem ? "alert" : "status"} title={said ?? undefined} className={`line-clamp-2 h-8 text-label wrap-anywhere ${problem ? "text-bad" : "text-t2"}`}>
        {said}
      </p>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center pt-2">
        <span className="flex justify-self-start">
          {!read &&
            // Closing it from any question asks, where the way out is.
            (step === "name" || asking ? (
              <CancelEdit align="start" question="Discard this workspace?" asking={asking} onLeave={leaveDraft} onStay={stayInDraft} onDiscard={discardDraft} />
            ) : (
              <Button look="quiet" disabled={making} onClick={onBack}>
                Back
              </Button>
            ))}
        </span>
        <span role="img" aria-label={`Question ${steps.indexOf(step) + 1} of ${steps.length}`} className="flex items-center gap-1.5">
          {steps.map((one) => (
            <i key={one} className={`h-1.5 rounded-full transition-[width,background-color] duration-200 ease-out ${one === step ? "w-4 bg-t2" : "w-1.5 bg-faint"}`} />
          ))}
        </span>
        <span className="flex justify-self-end">
          <Button
            // A question that is answered with a press leaves the keys on the way on.
            key={`${step}${page ?? ""}`}
            autoFocus={step !== "name" && !page}
            look={look}
            busy={making || (adding > 0 && !page)}
            disabled={!named}
            onClick={onGo}
          >
            {words}
          </Button>
        </span>
      </div>
    </footer>
  );
}
