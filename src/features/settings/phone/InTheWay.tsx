import type { ReactNode } from "react";
import { Button } from "../../../kit/Button";
import { CopyButton } from "../../../kit/CopyButton";
import type { PhoneNeed } from "../../../lib/protocol";
import { askCentral, useCentralFree } from "../../../state/centralMove";
import { turnPhoneOn } from "../../../state/phone";
import { goInSettings } from "../../../state/settings";
import { Drawing } from "../drawings/Drawing";
import { TailscaleMark } from "../network/TailscaleMark";
import { useElsewhere } from "../network/useElsewhere";
import { Waiting } from "../network/Waiting";
import { wayOf } from "./fix";
import { useWhere } from "./where";

/** The one thing there is to do now. Done, wherever that is, it goes on by itself. */
export function Needed({ needs, envId, busy, problem }: { needs: PhoneNeed; envId: string; busy: boolean; problem: string | null }) {
  const { fix, ...said } = wayOf(needs, envId, useWhere(envId));
  return (
    <InTheWay {...said} problem={problem}>
      {needs.kind === "permission" && needs.ask === "terminal" && (
        <div className="flex w-full items-center gap-1 rounded-r2 bg-box py-1 pr-1 pl-2.5 text-left">
          <code className="min-w-0 flex-1 font-mono text-label wrap-anywhere text-t1 select-text">
            {/* Never cut inside an option, at its hyphens. */}
            {needs.command.split(/(?<= )/).map((word) => (
              <span key={word} className="inline-block max-w-full whitespace-pre-wrap">
                {word}
              </span>
            ))}
          </code>
          <CopyButton text={needs.command} />
        </div>
      )}
      {fix ? <Press {...fix} busy={busy} /> : <Waiting {...(needs.kind === "page" && { of: "it to start" })} />}
    </InTheWay>
  );
}

/** What went wrong, as it was said. */
export const Failed = ({ problem, envId, busy }: { problem: string; envId: string; busy: boolean }) => (
  <InTheWay problem={problem}>
    <Press does="Try again" go={() => turnPhoneOn(envId)} outside={false} busy={busy} />
  </InTheWay>
);

/** The main computer, `name`, is off: another can be it, where that is changed from here. */
export function MainOff({ name }: { name: string }) {
  const free = useCentralFree();
  const change = () => {
    goInSettings(null);
    askCentral(null);
  };
  return (
    <InTheWay words={`Your main computer, ${name}, is off.`} then="Your phone goes through it.">
      {free ? (
        <Button data-first look="main" onClick={change}>
          Change main computer
        </Button>
      ) : (
        <Waiting of={name} />
      )}
    </InTheWay>
  );
}

type InTheWayProps = { words?: string; /** On a line of its own. */ then?: string; problem?: string | null; children: ReactNode };

const InTheWay = ({ words, then, problem = null, children }: InTheWayProps) => (
  <>
    <Drawing of="unplugged" />
    <div className="mt-5 flex w-full max-w-84 flex-col items-center gap-3 leading-5 text-balance wrap-anywhere">
      {words && (
        <p role="status" className="text-t2 select-text">
          {words} {then && <span className="block">{then}</span>}
        </p>
      )}
      {problem && (
        <p role="alert" className="line-clamp-4 text-bad select-text">
          {problem}
        </p>
      )}
      {children}
    </div>
  </>
);

type PressProps = { does: string; marked?: boolean; go: () => unknown; outside: boolean; busy: boolean };

function Press({ does, marked = false, go, outside, busy }: PressProps) {
  const [awaited, open] = useElsewhere(does);
  return (
    <Button data-first look="main" busy={awaited || busy} onClick={() => (outside ? open(go) : go())}>
      {marked && <TailscaleMark />}
      {does}
    </Button>
  );
}
