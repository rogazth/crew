import { useEffect, useState, type ReactNode } from "react";
import { Card, CardRow } from "../../kit/Card";
import { Icon } from "../../kit/Icon";
import { Page } from "../../kit/Page";
import { Thing } from "../../kit/Thing";
import { useLanding } from "../../kit/useLanding";
import { readFace } from "../../lib/botFace";
import { dealAgain, dealHand, isSame } from "../../lib/newBot";
import { OwnFace } from "../../state/BotFace";
import { useChatMachine } from "../../state/chatMachine";
import { giveFace, useFace } from "../../state/faces";
import { useHasLibrary } from "../../state/machineCan";
import { useMemory, watchMemory } from "../../state/memory";
import { facesIn } from "../../state/newBots";
import { changeProfile, goToMemory, saveName, type Profile } from "../../state/profiles";
import { useRoutines, watchRoutines } from "../../state/routines";
import { FacePicker } from "../newBot/FacePicker";
import { NameField } from "../newBot/NameField";
import { goToLibrary, goToRoutines } from "./go";
import { RunsWith } from "./RunsWith";
import type { Running } from "./useRunning";

type BotFieldsProps = { profile: Profile; /** What it is called now. */ name: string; /** Another has the name that is typed. */ taken: boolean; running: Running };

/** Everything of a bot that is changed here, each at once. What it is for is for the agents, and is not said. */
export function BotFields({ profile: { workspaceId, sessionId, back, name: typed, problem }, name, taken, running }: BotFieldsProps) {
  const locked = useChatMachine(sessionId) !== null;
  return (
    <Page label="Bot">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 pt-1">
        <Face workspaceId={workspaceId} sessionId={sessionId} locked={locked}>
          <NameField
            name={typed ?? name}
            wrong={taken || problem !== null}
            locked={locked}
            onType={(next) => changeProfile({ name: next, problem: null })}
            onDone={() => void saveName(taken)}
            onBlur={() => void saveName(taken)}
            onUndo={typed === null ? null : () => changeProfile({ name: null, problem: null })}
          />
        </Face>
        <RunsWith sessionId={sessionId} running={running} disabled={locked} />
        <Ways workspaceId={workspaceId} sessionId={sessionId} back={back} />
      </div>
    </Page>
  );
}

type FaceProps = { workspaceId: string; sessionId: string; /** Its machine is off, and the face is kept there. */ locked: boolean; children: ReactNode };

function Face({ workspaceId, sessionId, locked, children }: FaceProps) {
  const known = useFace(sessionId);
  const face = known ?? readFace(sessionId, undefined);
  const [dealt, setHand] = useState(() => dealHand(facesIn(workspaceId), [face]));
  // Its own is always among them, also one that came since.
  const hand = dealt.some((held) => isSame(held, face)) ? dealt : [face, ...dealt.slice(1)];
  return (
    <FacePicker face={face} big={<OwnFace sessionId={sessionId} size={92} />} hand={hand} disabled={locked || !known} onPick={(next) => giveFace(sessionId, next)} onDeal={() => setHand(dealAgain(hand, face, facesIn(workspaceId)))}>
      {children}
    </FacePicker>
  );
}

/** What it knows, what it made and what it does by itself. */
function Ways({ workspaceId, sessionId, back }: { workspaceId: string; sessionId: string; back: boolean }) {
  const library = useHasLibrary(workspaceId);
  useEffect(() => watchMemory(sessionId), [sessionId]);
  useEffect(() => watchRoutines(workspaceId), [workspaceId]);
  const memories = useMemory((state) => state.rules[sessionId]?.length);
  const read = useRoutines((state) => state.lists[workspaceId]?.every(({ state }) => state !== "loading") ?? false);
  const mine = useRoutines((state) => (state.lists[workspaceId] ?? []).flatMap(({ ids }) => ids.filter((id) => state.rows[id]?.sessionId === sessionId)).join(" "));
  const ids = mine ? mine.split(" ") : [];
  return (
    <Card role="list" aria-label="What it has">
      <Way name="Memory" lead={<Icon name="thought" size={15} />} count={memories} back={back} onPress={goToMemory} />
      {library && <Way name="Library" lead={<Thing name="library" size={18} />} onPress={() => goToLibrary(workspaceId, sessionId)} />}
      <Way name="Routines" lead={<Thing name="routines" size={18} />} count={read ? ids.length : undefined} onPress={() => goToRoutines(workspaceId, ids)} />
    </Card>
  );
}

function Way({ name, lead, count, back = false, onPress }: { name: string; lead: ReactNode; count?: number | undefined; back?: boolean; onPress: () => void }) {
  const button = useLanding<HTMLButtonElement>(back);
  return (
    <CardRow role="listitem" lead={{ logo: lead }} name={name} press className="[&_[data-way]]:absolute">
      <button ref={button} type="button" data-way aria-label={count === undefined ? name : `${name}, ${count}`} className="inset-0 rounded-r2" onClick={onPress} />
      <span className="text-t3 tabular-nums">{count}</span>
      <Icon name="chevron-right" size={14} className="text-faint" />
    </CardRow>
  );
}
