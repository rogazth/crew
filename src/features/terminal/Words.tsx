import { Button } from "../../kit/Button";
import { FootLine } from "../../kit/FootLine";
import { IconButton } from "../../kit/IconButton";
import { errorSaid } from "../../lib/services";
import { withoutHidden } from "../../lib/terminalText";
import type { Unsent } from "../../lib/terminalTyped";
import { closeTerminal, stopAsking, useAsking, type Asking } from "../../state/terminalClosing";
import { useStages, type Stage } from "../../state/terminals";
import type { TabSide } from "../../state/tabs";
import { letBe, openLeft, useLeft } from "../../state/terminalsLeft";
import { useOffMachine } from "./offMachine";
import { say, useSaid } from "./said";
import type { TerminalView } from "./view";

type WordsProps = { id: string; view: TerminalView; workspaceId: string; side: TabSide };

/** What is to be said over a terminal now: one thing, the most pressing. */
export function Words({ id, view, workspaceId, side }: WordsProps) {
  const asking = useAsking((all) => all[id]);
  const { paste, bringing, problem, unsent, copied } = useSaid(id, (said) => said);
  const left = useLeft((all) => all[id]);
  const stage = useStages((stages) => stages[id]);
  const off = useOffMachine(id);
  const back = () => view.term.focus();
  const stay = () => (stopAsking(id), back());
  const dropPaste = () => (say(id, { paste: null }), back());
  const dismiss = () => (say(id, { problem: null }), back());

  if (asking)
    return (
      <FootLine busy={asking.is === "looking"} text={closingText(asking)} onEscape={stay}>
        {/* The keys come to the answer that ends nothing. */}
        <Button small look="quiet" autoFocus onClick={stay}>
          Cancel
        </Button>
        <Button small onClick={() => closeTerminal(workspaceId, side, id)}>
          Close
        </Button>
      </FootLine>
    );
  if (paste?.hidden)
    return (
      <FootLine text="Hidden letters" onEscape={dropPaste}>
        <Button small look="quiet" onClick={() => view.pasteLines(paste.text)}>
          Keep
        </Button>
        <Button small autoFocus onClick={() => view.pasteLines(withoutHidden(paste.text))}>
          Remove
        </Button>
        <IconButton icon="x" label="Do not paste" onClick={dropPaste} />
      </FootLine>
    );
  if (paste)
    return (
      <FootLine icon="command" text={`Paste ${paste.lines} lines?`} onEscape={dropPaste}>
        <Button small look="quiet" onClick={dropPaste}>
          Cancel
        </Button>
        <Button small autoFocus onClick={() => view.pasteNow(paste.text)}>
          Paste
        </Button>
      </FootLine>
    );
  if (bringing)
    return (
      <FootLine icon="attach" text={`Bringing ${bringing.name}`}>
        <Button small look="quiet" onClick={() => (bringing.stop(), back())}>
          Cancel
        </Button>
      </FootLine>
    );
  if (problem)
    return (
      <FootLine bad text={problem} onEscape={dismiss}>
        <IconButton icon="x" label="Dismiss" onClick={dismiss} />
      </FootLine>
    );
  if (unsent)
    return (
      <FootLine bad text={unsentText(unsent)}>
        <IconButton icon="x" label="Dismiss" onClick={() => (say(id, { unsent: null }), back())} />
      </FootLine>
    );
  if (off) return <FootLine icon="laptop" text={off} />;
  if (stage && stage.is !== "up" && stage.is !== "opening") return <Over stage={stage} onAgain={() => view.again()} />;
  if (left)
    return (
      <FootLine icon="command" text={left.length === 1 ? "1 terminal is still running here" : `${left.length} terminals are still running here`}>
        <Button small onClick={() => openLeft(workspaceId, side, id)}>
          Open
        </Button>
        <IconButton icon="x" label="Leave them running" onClick={() => (letBe(id), back())} />
      </FootLine>
    );
  if (copied !== null) return <FootLine icon="copy" text={copied === 1 ? "The program copied 1 character" : `The program copied ${copied.toLocaleString("en-US")} characters`} />;
  return null;
}

function Over({ stage, onAgain }: { stage: Stage; onAgain: () => void }) {
  if (stage.is === "making") return <FootLine icon="folder" text="Getting this workspace’s folder ready" />;
  if (stage.is === "away") return <FootLine icon="laptop" text="Can’t reach its machine" />;
  const text = stage.is === "failed" ? stage.problem : stage.is === "ended" ? endedText(stage.code) : "Ended by a restart";
  const bad = stage.is === "failed" || (stage.is === "ended" && Boolean(stage.code));
  return (
    <FootLine bad={bad} text={text}>
      <Button small onClick={onAgain}>
        {stage.is === "failed" ? "Try again" : "Start"}
      </Button>
    </FootLine>
  );
}

function closingText(asking: Asking): string {
  if (asking.is === "looking") return "Checking what runs";
  if (asking.program) return `${asking.program} is still running`;
  return asking.sure ? "Something is still running" : "Something may still be running";
}

function unsentText({ words, maybe }: Unsent): string {
  if (words !== null) return `The connection was lost, and this may not have arrived: ${words}`;
  return maybe ? "The connection was lost, and what you typed last may not have arrived" : "The connection was lost, and what you typed was not sent";
}

const endedText = (code: number | null) => (code === null ? "It was stopped" : code === 0 ? "Ended" : errorSaid(code));
