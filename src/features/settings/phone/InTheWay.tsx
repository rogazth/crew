import { useEffect, type ReactNode } from "react";
import { Button } from "../../../kit/Button";
import { CommandLine } from "../../../kit/CommandLine";
import { WaitLine } from "../../../kit/WaitLine";
import type { PhoneNeed } from "../../../lib/protocol";
import { askCentral, useCentralFree } from "../../../state/centralMove";
import { LOCAL } from "../../../lib/client/registry";
import { NOBODY } from "../../../state/looks";
import { isHere } from "../../../state/machines";
import { allowPhone, forThisPress, turnPhoneOn } from "../../../state/phone";
import { goInSettings } from "../../../state/settings";
import { Drawing } from "../drawings/Drawing";
import { TailscaleMark } from "../network/TailscaleMark";
import { useElsewhere } from "../network/useElsewhere";
import { wayOf } from "./fix";
import { useWhere } from "./where";

/** The one thing there is to do now. Done, wherever that is, it goes on by itself. */
export function Needed({ needs, envId, busy, problem }: { needs: Exclude<PhoneNeed, { kind: "https" }>; envId: string; busy: boolean; problem: string | null }) {
  const { fix, ...said } = wayOf(needs, envId, useWhere(envId));
  useAsked(needs.kind === "permission" && needs.ask === "dialog", envId);
  return (
    <InTheWay {...said} problem={problem}>
      {needs.kind === "permission" && needs.ask === "terminal" && <CommandLine>{needs.command}</CommandLine>}
      {fix ? <Press {...fix} busy={busy} /> : <Awaited text={needs.kind === "page" ? "Waiting for it to start" : "Waiting for Tailscale"} />}
    </InTheWay>
  );
}

/** The system's own question to let the person change Tailscale comes up by itself, once for each «Show code», if it is on this screen that it does. It
 *  says what for and takes their password, or their no; then there is the button. */
function useAsked(asks: boolean, envId: string) {
  useEffect(() => {
    if (!asks) return;
    let left = false;
    void (envId === NOBODY ? Promise.resolve(true) : isHere(LOCAL).then((is) => is && envId === LOCAL)).then((here) => {
      if (here && !left && forThisPress("permission")) void allowPhone(envId);
    });
    return () => void (left = true);
  }, [asks, envId]);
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
    <InTheWay words={`Your main machine, ${name}, is off.`} then="Your phone goes through it.">
      {free ? (
        <Button data-first look="main" onClick={change}>
          Change main machine
        </Button>
      ) : (
        <Awaited text={`Waiting for ${name}`} />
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

/** In the middle of where the button was, and nothing under its words. */
const Awaited = ({ text }: { text: string }) => (
  <span className="-mb-1.5 flex h-8 w-full items-center justify-center">
    <WaitLine text={text} />
  </span>
);

type PressProps = { does: string; marked?: boolean; go: () => unknown; outside: boolean; /** What is awaited once it is pressed, where that takes a while. */ waits?: string; busy: boolean };

function Press({ does, marked = false, go, outside, waits, busy }: PressProps) {
  const [awaited, open] = useElsewhere(does);
  if (waits && (awaited || busy)) return <Awaited text={waits} />;
  return (
    <Button data-first look="main" busy={busy} onClick={() => (outside ? open(go) : go())}>
      {marked && <TailscaleMark />}
      {does}
    </Button>
  );
}
