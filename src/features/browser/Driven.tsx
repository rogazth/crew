import { useEffect, useRef, useState, type DragEvent, type MouseEvent, type ReactNode, type SyntheticEvent } from "react";
import { Button } from "../../kit/Button";
import { Icon } from "../../kit/Icon";
import { Mark } from "../../kit/Mark";
import type { HoldAct } from "../../lib/browser/bridge";
import { seenInLine } from "../../lib/seen";
import { browserHost } from "../../lib/host";
import { BotFace } from "../../state/BotFace";
import { followHand } from "../../state/browserHands";
import { controlsOf } from "../../state/browserControls";
import { isDriven, useHolds, useLeftRunning } from "../../state/browserHolds";
import { useSessions } from "../../state/sessions";

/** How long the bar says how to use the page, to who tried to. */
const SAID_MS = 2600;

/** What the bar was pressed for is done, and it goes or is another: one who pressed it with the keys goes on in the page, which is theirs. */
function goOnIn(id: string, { detail }: MouseEvent) {
  if (detail > 0) return;
  const stop = useHolds.subscribe(() => {
    if (isDriven(id)) return;
    stop();
    requestAnimationFrame(() => document.activeElement === document.body && controlsOf(id)?.focus());
  });
}

/**
 * A page an agent has: a thin edge, where the agent is in it and what it does there, and a bar at its foot with who it is. The person watches; what they press does not reach
 * the page until they take it. It is the window's, over the page and out of its reach: it lies over whatever the page draws, and nothing in a page,
 * nor who drives it, can press it. The page keeps its size: what the agent aims at would move with it.
 */
export function Driven({ id }: { id: string }) {
  const hold = useHolds((holds) => holds[id]);
  const [tried, setTried] = useState<"no" | "now" | "before">("no");
  useEffect(() => {
    if (tried !== "now") return;
    const over = setTimeout(() => setTried("before"), SAID_MS);
    return () => clearTimeout(over);
  }, [tried]);
  const left = useLeftRunning((pages) => pages[id]);
  const say = (act: HoldAct) => (press: MouseEvent) => {
    setTried("no");
    if (act === "take" || act === "stop") goOnIn(id, press);
    void browserHost()?.hold?.(`browser:${id}`, act);
  };
  const reload = (
    <Button small look="quiet" className="px-1.5!" onClick={say("reload")}>
      Reload
    </Button>
  );
  if (left && left.state !== "left")
    return (
      <>
        <div className="pg-shut" {...kept} />
        {left.state === "loads" ? (
          <DrivenBar id={hold?.sessionId ?? null} words="Reloading">
            {null}
          </DrivenBar>
        ) : (
          <DrivenBar id={hold?.sessionId ?? null} words={`Reload to be sure nothing of ${seenInLine(left.name)}’s keeps running`} tall>
            <Button small look="quiet" className="px-1.5!" onClick={say("keep")}>
              Not now
            </Button>
            {reload}
          </DrivenBar>
        )}
      </>
    );
  if (left && (!hold?.acting || hold.control))
    return (
      <DrivenBar id={hold?.sessionId ?? null} words={`A script of ${seenInLine(left.name)}’s may still read what you write here`} tall>
        {reload}
        {hold?.control && (
          <Button small look="quiet" className="px-1.5!" onClick={say("back")}>
            Hand back
          </Button>
        )}
      </DrivenBar>
    );
  if (!hold) return null;
  const { sessionId, holder, control, acting } = hold;
  const stop = (
    <Button small look="quiet" className="px-1.5!" title="It stops using this page, and the page stays" onClick={say("stop")}>
      Stop
    </Button>
  );
  if (control)
    return (
      <DrivenBar id={sessionId} words="You have control">
        <Button small look="quiet" className="px-1.5!" onClick={say("back")}>
          Hand back
        </Button>
        {stop}
      </DrivenBar>
    );
  if (!acting)
    return (
      <DrivenBar id={sessionId} name={seenInLine(holder)} words="is reading this page">
        {stop}
      </DrivenBar>
    );
  return (
    <>
      <div className="pg-driven" data-driven {...kept} onPointerDown={() => tried === "no" && setTried("now")}>
        <div className="pg-box">
          <Hand key={sessionId} id={id} />
        </div>
      </div>
      <DrivenBar id={sessionId} name={seenInLine(holder)} instead="Take control to use it" says={tried === "now"}>
        <Button small look="quiet" className="px-1.5!" onClick={say("take")}>
          Take control
        </Button>
        {stop}
      </DrivenBar>
    </>
  );
}

const swallow = (event: SyntheticEvent) => event.preventDefault();
/** Nothing dropped on it goes to the page, nor to the chat beside. */
const refuse = (event: DragEvent) => {
  event.preventDefault();
  event.stopPropagation();
  event.dataTransfer.dropEffect = "none";
};
/** The keys stay where they are when it is pressed. */
const kept = { onMouseDown: swallow, onContextMenu: swallow, onDragOver: refuse, onDrop: refuse };

type DrivenBarProps = {
  /** Whose face it has. */
  id: string | null;
  /** What gives way when there is little room. */
  name?: string;
  /** None where what it does is said in the page itself. */
  words?: string;
  /** What it says for a moment in their place. Both have the same room, so nothing moves. */
  instead?: string;
  says?: boolean;
  /** Its words are read whole, on two lines where there is no room. */
  tall?: boolean;
  children: ReactNode;
};

function DrivenBar({ id, name, words, instead, says = false, tall = false, children }: DrivenBarProps) {
  return (
    <div role="group" aria-label="Who uses this page" onMouseDown={swallow} data-tall={tall || undefined} className="pg-hold">
      <span className="flex flex-none">{id ? <Who id={id} size={17} /> : <Icon name="alert" size={16} />}</span>
      <span role="status" className="grid min-w-0 flex-1 text-t1">
        <span title={name} data-off={says || undefined} aria-hidden={says} className="pg-hold-words">
          {name && <span className="truncate">{name}</span>}
          {words && <span className={tall ? "" : "flex-none"}>{words}</span>}
        </span>
        {instead && (
          <span data-off={!says || undefined} aria-hidden={!says} className="pg-hold-words">
            {instead}
          </span>
        )}
      </span>
      <span className="flex flex-none">{children}</span>
    </div>
  );
}

/** Its pointer, with what it does by it. It goes from place to place by itself (browserHands.ts). */
function Hand({ id }: { id: string }) {
  const hand = useRef<HTMLSpanElement>(null);
  const words = useRef<HTMLSpanElement>(null);
  useEffect(() => followHand(id, hand.current!, words.current!), [id]);
  return (
    <span ref={hand} aria-hidden className="pg-hand">
      <svg width="18" height="20" viewBox="0 0 18 20">
        <path d="M2 1.6 15.4 9.4 9.2 11 6.2 17z" strokeWidth="1.6" strokeLinejoin="round" />
      </svg>
      <span ref={words} className="pg-does" />
    </span>
  );
}

/** A bot's face, or the mark of what a session runs on. */
function Who({ id, size }: { id: string; size: number }) {
  const kind = useSessions((state) => state.rows[id]?.kind);
  const provider = useSessions((state) => state.rows[id]?.provider);
  if (kind === "bot") return <BotFace sessionId={id} size={size} />;
  return provider ? <Mark provider={provider} /> : <Icon name="bot" size={16} />;
}
