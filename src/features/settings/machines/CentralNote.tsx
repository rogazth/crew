import { useEffect, useRef } from "react";
import { Button } from "../../../kit/Button";
import { Spinner } from "../../../kit/Signal";
import { askCentral, useCentralAsk, useCentralMove, useIsCentral } from "../../../state/centralMove";
import { useMachinesSeen, type MachineNow } from "../../../state/machineList";

/** What the main computer is called. */
export const MAIN = "Main computer";

type Said = { line: string; bad: boolean; going: boolean; does: string; go: () => void };

/** What there is to say of a machine for being the main one, or for being on its way to it. Null of the rest. */
function useSaid({ id, name, standing }: MachineNow): Said | null {
  const central = useIsCentral(id);
  const move = useCentralMove((state) => (state.move && state.move.state !== "done" && (state.move.from === id || state.move.to === id) ? state.move : null));
  const other = useMachinesSeen().find((one) => one.id === (move?.from === id ? move.to : move?.from))?.name ?? "the other one";
  if (move) {
    const leaves = move.from === id;
    const show = () => askCentral(move.to);
    if (move.state === "going") return { line: `Moving ${leaves ? "to" : "here from"} ${other}. Your connectors are paused meanwhile.`, bad: false, going: true, does: "Show", go: show };
    return {
      line: `The move ${leaves ? "to" : "from"} ${other} isn’t finished. Your connectors are paused until it is.`,
      bad: true,
      going: false,
      does: "Try again",
      go: () => {
        useCentralMove.getState().acts?.again();
        show();
      },
    };
  }
  if (!central) return null;
  const off = standing === "off";
  return { line: off ? `While ${name} is off, your connectors are paused` : "Keeps your workspaces and connectors. Leave it on.", bad: off, going: false, does: "Change", go: () => askCentral(null) };
}

/** Under its card in the list. */
export function CentralStrip({ machine }: { machine: MachineNow }) {
  const said = useSaid(machine);
  return said && <Shown said={said} className="flex min-w-0 items-center gap-4 px-3.5 py-[5px] *:[--card:var(--raised)]" />;
}

/** On its page. */
export function CentralNote({ machine }: { machine: MachineNow }) {
  const said = useSaid(machine);
  return said && <Shown said={said} stacked className="mt-7 flex items-center gap-4 rounded-r3 bg-card py-3 pr-3.5 pl-4 shadow-lift *:[--card:var(--raised)]" />;
}

function Shown({ said: { line, bad, going, does, go }, stacked = false, className }: { said: Said; /** The line goes under what it is called, whatever the room. */ stacked?: boolean; className: string }) {
  const button = useAfter();
  // In a release it isn't moved from here.
  const acts = useCentralMove((state) => state.acts !== null);
  return (
    <div role={bad ? "alert" : going ? "status" : "note"} aria-label={MAIN} className={className}>
      {going && <Spinner />}
      <span className={`flex min-w-0 flex-1 flex-col ${stacked ? "" : "gap-x-2 py-1 @min-[620px]:flex-row @min-[620px]:items-baseline @min-[620px]:py-0"}`}>
        <span className={`flex-none font-medium text-t1 ${stacked ? "" : "text-label"}`}>{MAIN}</span>
        <span className={`text-label text-pretty wrap-anywhere ${bad ? "text-bad" : "text-t2"}`}>{line}</span>
      </span>
      {acts && (
        <Button ref={button} small onClick={go}>
          {does}
        </Button>
      )}
    </div>
  );
}

/** Once it is another one, what it was changed from is gone: the new one has the keys. */
function useAfter() {
  const open = useCentralAsk((state) => state.open);
  const at = useRef<HTMLButtonElement>(null);
  const was = useRef(open);
  useEffect(() => {
    if (was.current && !open && useCentralMove.getState().move?.state === "done") at.current?.focus({ preventScroll: true });
    was.current = open;
  }, [open]);
  return at;
}
