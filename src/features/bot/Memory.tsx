import { Button } from "../../kit/Button";
import { Card } from "../../kit/Card";
import { Note } from "../../kit/Note";
import { memoriesOf } from "../../lib/memory";
import { useChatMachine } from "../../state/chatMachine";
import { useMemory } from "../../state/memory";
import { changeProfile, goIn, profileOf, useProfiles } from "../../state/profiles";
import { MemoryLine, NewMemory } from "./MemoryLine";
import { Part } from "./Part";
import { Starts } from "../../kit/Starts";

/** How many of each the profile shows, and where there is little room. */
const SHOWN = 3;
const FEW = 2;

/** The last of what it was told and of what it learned. */
export function Memory({ sessionId }: { sessionId: string }) {
  const rules = useMemory((state) => state.rules[sessionId]);
  const { told, learned } = memoriesOf(rules ?? []);
  const more = told.length > FEW || learned.length > FEW;
  return (
    <Part name="Memory" add={rules && <AddMemory sessionId={sessionId} />} onAll={more ? () => goIn(sessionId, { at: "memory" }) : null}>
      <Memories sessionId={sessionId} most={SHOWN} />
    </Part>
  );
}

export function AddMemory({ sessionId }: { sessionId: string }) {
  const off = useChatMachine(sessionId) !== null;
  return (
    <Button small icon="plus" disabled={off} aria-label="Add to its memory" onClick={() => changeProfile(sessionId, { query: "", writing: { id: null, text: "" } })}>
      Add
    </Button>
  );
}

/** Beginnings, for who does not know what to tell it. */
const STARTS = [
  { name: "How you like your answers", begin: "When you answer me, " },
  { name: "What you are working on", begin: "I am working on " },
  { name: "People it should know", begin: "The people I talk about most are " },
];

/** What it remembers: what the person told it, and what it learned by itself, which is to check. `most`: only the last ones of each. */
export function Memories({ sessionId, most = Infinity }: { sessionId: string; most?: number }) {
  const rules = useMemory((state) => state.rules[sessionId]);
  const failed = useMemory((state) => state.failed[sessionId] ?? false);
  const query = useProfiles((state) => profileOf(state, sessionId).query);
  const adding = useProfiles((state) => profileOf(state, sessionId).writing?.id === null);
  const off = useChatMachine(sessionId);
  const whole = most === Infinity;
  if (!rules) return failed && !off ? <Note>Its memory could not be read</Note> : null;
  if (rules.length === 0 && !adding)
    return <Starts label="Things to tell it" lines={STARTS.map(({ name, begin }) => ({ name, icon: "plus", go: () => changeProfile(sessionId, { writing: { id: null, text: begin } }) }))} />;

  const { told, learned } = memoriesOf(rules, whole ? query : "");
  if (whole && query && told.length + learned.length === 0 && !adding) return <NothingFound />;
  const both = (told.length > 0 || adding) && learned.length > 0;
  return (
    <div className={`grid grid-cols-[minmax(0,1fr)] items-start gap-x-4 gap-y-5 ${both ? "@min-[680px]:grid-cols-[repeat(2,minmax(0,1fr))]" : ""} ${whole ? "mt-5" : ""}`}>
      {(told.length > 0 || adding) && (
        <Group name="From you">
          {adding && <NewMemory sessionId={sessionId} />}
          {told.slice(0, most).map((rule, at) => (
            <MemoryLine key={rule.id} sessionId={sessionId} rule={rule} last={!whole && at >= FEW} />
          ))}
        </Group>
      )}
      {learned.length > 0 && (
        <Group name="Learned">
          {learned.slice(0, most).map((rule, at) => (
            <MemoryLine key={rule.id} sessionId={sessionId} rule={rule} last={!whole && at >= FEW} />
          ))}
        </Group>
      )}
    </div>
  );
}

function Group({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <section aria-label={name} className="flex min-w-0 flex-col gap-2">
      <h3 className="text-label text-t3">{name}</h3>
      <Card role="list">{children}</Card>
    </section>
  );
}

/** What a search says when nothing has its words. */
export const NothingFound = () => <p className="mt-5 text-t3">Nothing found</p>;
