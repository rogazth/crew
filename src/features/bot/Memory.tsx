import { useEffect, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "../../kit/Button";
import { Card } from "../../kit/Card";
import { Empty } from "../../kit/Empty";
import { SearchField } from "../../kit/Field";
import { Icon } from "../../kit/Icon";
import { Page, PageHead } from "../../kit/Page";
import { Starts } from "../../kit/Starts";
import { useMedia } from "../../kit/useMedia";
import { PHONE } from "../../lib/media";
import { memoriesOf } from "../../lib/memory";
import { useChatMachine } from "../../state/chatMachine";
import { useMemory, watchMemory } from "../../state/memory";
import { changeProfile, leaveMemory, write, type Profile } from "../../state/profiles";
import { MemoryDrawer, MemoryLine, NewMemory } from "./MemoryLine";
import { Unread } from "./Unread";

/** Beginnings, for who does not know what to tell it. */
const STARTS = [
  { name: "How you like your answers", begin: "When you answer me, " },
  { name: "What you are working on", begin: "I am working on " },
  { name: "People it should know", begin: "The people I talk about most are " },
];

/** What a bot remembers: what the person told it, and what it learned by itself, which is to check. */
export function Memory({ profile: { sessionId, query, writing }, name }: { profile: Profile; name: string }) {
  useEffect(() => watchMemory(sessionId), [sessionId]);
  const rules = useMemory((state) => state.rules[sessionId]);
  const failed = useMemory((state) => state.failed[sessionId] ?? false);
  const off = useChatMachine(sessionId);
  const phone = useMedia(PHONE);
  const adding = !phone && writing?.id === null;
  const { told, learned } = memoriesOf(rules ?? [], query);
  const some = (rules?.length ?? 0) > 0;
  const undo = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !query) return;
    event.preventDefault();
    event.stopPropagation();
    changeProfile({ query: "" });
  };
  return (
    <>
      <Page label="Memory">
        <PageHead title="Memory" back={{ name, go: leaveMemory }}>
          {rules && (
            <Button small icon="plus" disabled={off !== null} aria-label="Add to its memory" onClick={() => write({ id: null, was: "", text: "" })}>
              Add
            </Button>
          )}
        </PageHead>
        {some && (
          <div className="mt-4">
            <SearchField aria-label="Search its memory" placeholder="Search" value={query} onChange={(event) => changeProfile({ query: event.target.value })} onKeyDown={undo} />
          </div>
        )}
        {!rules ? (
          failed && !off && <Unread sessionId={sessionId} said="Its memory could not be read" />
        ) : !some && !adding ? (
          <Empty of="page" lead={<Icon name="thought" />} title="No memories yet">
            <div className="*:justify-center">
              <Starts label="Things to tell it" disabled={off !== null} lines={STARTS.map(({ name, begin }) => ({ name, icon: "plus", go: () => write({ id: null, was: begin, text: begin }) }))} />
            </div>
          </Empty>
        ) : query && told.length + learned.length === 0 && !adding ? (
          <NothingFound />
        ) : (
          <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-5">
            {(told.length > 0 || adding) && (
              <Group name="From you">
                {adding && <NewMemory sessionId={sessionId} />}
                {told.map((rule) => (
                  <MemoryLine key={rule.id} sessionId={sessionId} rule={rule} />
                ))}
              </Group>
            )}
            {learned.length > 0 && (
              <Group name="Learned">
                {learned.map((rule) => (
                  <MemoryLine key={rule.id} sessionId={sessionId} rule={rule} />
                ))}
              </Group>
            )}
          </div>
        )}
      </Page>
      {phone && <MemoryDrawer sessionId={sessionId} />}
    </>
  );
}

function Group({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section aria-label={name} className="flex min-w-0 flex-col gap-2">
      <h3 className="px-3 text-small font-medium text-quiet">{name}</h3>
      <Card role="list">{children}</Card>
    </section>
  );
}

/** What a search says when nothing has its words. */
const NothingFound = () => (
  <Empty lead={<Icon name="search" />} title="Nothing found">
    <Button onClick={() => changeProfile({ query: "" })}>Show all</Button>
  </Empty>
);
