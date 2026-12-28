import { Button } from "../../../kit/Button";
import { DialogFoot } from "../../../kit/Dialog";
import { nameOf, useDraft } from "./draft";
import type { PageAct } from "./pageAct";

/** Under every question: the way back, and the one way on. A page to add from has its own there, and never what makes the workspace. */
export function Foot({ last, act, onBack, onGo }: { /** It is the last question. */ last: boolean; /** What the page that is open is for; null if it says so itself. */ act: PageAct | null; onBack: () => void; onGo: () => void }) {
  const { step, stage, page, problem, notice, adding, settling } = useDraft();
  const named = useDraft((state) => nameOf(state).trim() !== "");
  const none = useDraft((state) => state.drafts.length === 0 && state.about.trim() === "");
  // Made, and there is something to read before it goes.
  const read = stage === "made" && problem !== null;
  const making = stage === "creating";
  const empty = step === "context" && none;
  const words = read ? "Open" : last ? "Create" : empty ? "Skip" : "Continue";
  // Nothing said makes it no black button: it is passed over quietly, or made all the same.
  const look = read ? "main" : empty ? (last ? "raised" : "quiet") : "main";
  return (
    <DialogFoot
      lined
      problem={problem}
      notice={notice}
      // A page that has its own way on needs none under it.
      gone={(stage === "made" && !read) || (page !== null && !act && adding === 0 && !problem && !notice)}
      start={
        // From a list to add from, the way back is beside its title.
        step !== "name" &&
        !page &&
        !read && (
          <Button small icon="chevron-left" className="pl-1.5!" disabled={making} onClick={onBack}>
            Back
          </Button>
        )
      }
    >
      {page ? (
        act && (
          <Button key={page} small look={act.second ? "raised" : "main"} className="max-w-72" title={act.title} busy={adding > 0} disabled={!act.go} onClick={(event) => event.detail < 2 && act.go?.()}>
            <span className="truncate">{act.words}</span>
          </Button>
        )
      ) : (
        <Button
          // A question that is answered with a press leaves the keys on the way on.
          key={step}
          data-first
          autoFocus={step !== "name"}
          small
          look={look}
          busy={making || adding > 0}
          disabled={!named}
          // What was pressed twice, or is still held down, was meant for the question or the page before.
          aria-disabled={settling || undefined}
          onKeyDown={(event) => event.key === "Enter" && event.repeat && event.preventDefault()}
          onClick={(event) => event.detail < 2 && !settling && onGo()}
        >
          {words}
        </Button>
      )}
    </DialogFoot>
  );
}
