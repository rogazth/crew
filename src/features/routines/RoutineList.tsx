import { useState } from "react";
import { BigCards } from "../../kit/BigCard";
import { Button } from "../../kit/Button";
import { Empty } from "../../kit/Empty";
import { SearchField } from "../../kit/Field";
import { Icon } from "../../kit/Icon";
import { ListPage } from "../../kit/ListPage";
import { Thing } from "../../kit/Thing";
import { byNext } from "../../lib/routines";
import { useAway } from "../../state/away";
import { wakeMachines } from "../../state/machines";
import { standingOfList } from "../../state/machineLists";
import { newBot } from "../../state/newBots";
import { newRoutine } from "../../state/newRoutines";
import { reloadRoutines, useRoutines } from "../../state/routines";
import { RUN_IN_SESSIONS, sessionRoutineOf, useSessionRoutineIds } from "../../state/sessionRoutines";
import { useSessions } from "../../state/sessions";
import { placeLeft, useSubviews, wasInside } from "../../state/subviews";
import { BotCard, SessionCard } from "./RoutineCards";

/** From here on they are looked for by their words. */
const MANY = 9;

/** What was looked for in each workspace, for coming back from one of them. */
const looked = new Map<string, string>();

const oneOf = (id: string) => useRoutines.getState().rows[id] ?? sessionRoutineOf(id);

/** When it runs next. One that is off does not. */
function whenOf(id: string): number {
  const one = oneOf(id);
  return one?.enabled && one.nextRunAt ? one.nextRunAt : Infinity;
}

/** By its name, by what it does, or by whoever does it. */
function isFound(id: string, query: string): boolean {
  const one = oneOf(id);
  if (!one) return false;
  const chat = "chat" in one ? (one.chat.kind === "new" ? "New session" : one.chat.name) : useSessions.getState().rows[one.sessionId]?.name;
  const words = [one.name, one.prompt, chat].join("\n").toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => words.includes(word));
}

/** Every routine there is, whoever runs it, by when it runs next. */
export function RoutineList({ workspaceId }: { workspaceId: string }) {
  const machines = useRoutines((state) => state.lists[workspaceId]);
  const off = useAway((machines ?? []).filter(({ state }) => state === "off").map(({ envId }) => envId));
  const inSessions = useSessionRoutineIds(workspaceId);
  // With no bot, where only bots run them, the way on is to make one.
  const stuck = useSessions((state) => !RUN_IN_SESSIONS && state.lists[workspaceId]?.bots.length === 0);
  const back = useSubviews((state) => wasInside(state, workspaceId, "routines"));
  const [query, setQuery] = useState(() => (back && looked.get(workspaceId)) || "");
  const [order, setOrder] = useState<string[]>([]);

  const ids = [...(machines ?? []).flatMap((machine) => machine.ids), ...inSessions];
  const now = byNext(order, ids, whenOf);
  if (now.join() !== order.join()) setOrder(now);

  const read = standingOfList(machines);
  const standing = inSessions.length > 0 && (read === "empty" || read === "off") ? "list" : read;
  const several = (machines?.length ?? 0) > 1;
  const listOf = (id: string) => machines?.find((machine) => machine.ids.includes(id));
  const search = ids.length >= MANY;
  const words = search ? query.trim() : "";
  const shown = words ? now.filter((id) => isFound(id, words)) : now;
  const look = (text: string) => {
    looked.set(workspaceId, text);
    setQuery(text);
  };
  return (
    <ListPage
      title="Routines"
      of={placeLeft(workspaceId, "routines")}
      add={
        <Button look="main" icon="plus" onClick={() => (stuck ? newBot(workspaceId) : newRoutine(workspaceId))}>
          {stuck ? "New bot" : "New routine"}
        </Button>
      }
      standing={standing}
      lead={<Thing name="routines" size={30} />}
      none={stuck ? "Routines need a bot to run them" : "No routines yet"}
      off={off}
      back={back}
      onRetry={reloadRoutines}
      onWake={() => wakeMachines(workspaceId)}
    >
      {search && (
        <SearchField
          aria-label="Search routines"
          placeholder="Search"
          className="w-full max-w-72"
          value={query}
          onChange={(event) => look(event.target.value)}
          onClear={() => look("")}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !query) return;
            event.preventDefault();
            look("");
          }}
        />
      )}
      {shown.length === 0 && words && <Empty lead={<Icon name="search" />} title="Nothing found" />}
      <BigCards label="Routines">
        {shown.map((id) => {
          const list = listOf(id);
          return list ? (
            <BotCard key={id} id={id} workspaceId={workspaceId} several={several} off={list.state === "off"} />
          ) : (
            RUN_IN_SESSIONS && <SessionCard key={id} id={id} workspaceId={workspaceId} several={several} />
          );
        })}
      </BigCards>
    </ListPage>
  );
}
