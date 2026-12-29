import { Popover } from "@base-ui/react/popover";
import { useEffect, useState } from "react";
import { arrowGrid } from "../../../kit/arrowGrid";
import { Glide } from "../../../kit/Glide";
import { Mark } from "../../../kit/Mark";
import { envOfSession } from "../../../lib/client/registry";
import { tokenCount } from "../../../lib/context";
import { modelLabel } from "../../../lib/models";
import { agentsOn, useAgents } from "../../../state/models";
import { useSessions } from "../../../state/sessions";
import { openMate } from "../mate";
import { Swap } from "../Swap";
import { TalkLight } from "../TalkLight";
import { useSteady } from "../useSteady";
import { doingOf, isAt } from "./team";
import "./mates.css";

/** What the place of one that ends takes to close (mates.css). */
const LEAVES_MS = 320;

/** `gone`: it ended, and its place closes. `late`: it came with the menu open. */
type Place = { id: string; gone: boolean; late: boolean };

/** Who they are, what each is at and on which model, and what it has spent. Each opens as the chat it is. */
export function TeamMenu({ ids }: { ids: readonly string[] }) {
  const places = usePlaces(ids);
  return (
    <div data-fade className="mates">
      <div role="list" aria-label="Subagents" className="mates-list" onKeyDown={arrowGrid}>
        <Glide rows />
        {places.map(({ id, gone, late }) => (
          <div key={id} role="listitem" inert={gone} data-place data-gone={gone || undefined} data-late={late || undefined}>
            <Mate id={id} gone={gone} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Each in the place it had as the menu opened. Who comes goes last. */
function usePlaces(ids: readonly string[]): readonly Place[] {
  const [places, setPlaces] = useState<readonly Place[]>(() => ids.map((id) => ({ id, gone: false, late: false })));
  const known = new Set(places.map(({ id }) => id));
  const came = ids.filter((id) => !known.has(id));
  if (came.length || places.some(({ id, gone }) => gone === ids.includes(id)))
    setPlaces([...places.map((place) => ({ ...place, gone: !ids.includes(place.id) })), ...came.map((id) => ({ id, gone: false, late: true }))]);
  useEffect(() => {
    if (!places.some(({ gone }) => gone)) return;
    const timer = setTimeout(() => setPlaces((held) => held.filter(({ gone }) => !gone)), LEAVES_MS);
    return () => clearTimeout(timer);
  }, [places]);
  return places;
}

/** The value, or the last it had once it `ended`. */
function useLast<T>(value: T, ended: boolean): T {
  const [last, setLast] = useState(value);
  if (!ended && last !== value) setLast(value);
  return ended ? last : value;
}

function Mate({ id, gone }: { id: string; gone: boolean }) {
  const name = useSessions(({ rows }) => rows[id]?.name ?? "");
  const provider = useSessions(({ rows }) => rows[id]?.provider ?? "");
  const model = useSessions(({ rows }) => rows[id]?.model ?? "");
  const tokens = useSessions(({ rows }) => rows[id]?.tokens);
  const at = useLast(useSessions(({ rows }) => isAt(rows[id])), gone);
  const listed = useAgents((state) => agentsOn(state, envOfSession(id)).listed);
  return (
    <Popover.Close data-row data-cover data-mate={gone ? undefined : id} title={name} className="mate" onClick={() => openMate(id)}>
      <span className="mate-line">
        <span className="mate-name">{name}</span>
        {at === "working" && <Doing id={id} gone={gone} />}
        {at === "asks" && <span className="mate-at text-info">Needs you</span>}
        {at === "stopped" && <span className="mate-at text-bad">Stopped</span>}
      </span>
      <span className="mate-line mate-under">
        <span className="mate-model" data-provider={provider}>
          <Mark provider={provider} size={12} />
          <span className="truncate">{modelLabel(provider, model, listed)}</span>
        </span>
        {!!tokens && <span className="mate-spent">{tokenCount(tokens)} tokens</span>}
      </span>
    </Popover.Close>
  );
}

/** The step it is at. Alone, so another step draws nothing else. */
function Doing({ id, gone }: { id: string; gone: boolean }) {
  // Its turn is over just before it is said to have ended.
  const over = useSessions(({ rows }) => !rows[id]?.turn) || gone;
  const doing = useSteady(useLast(useSessions(({ rows }) => doingOf(rows[id]?.turn)), over));
  return (
    <span data-doing className="mate-at">
      <TalkLight>
        <Swap id={doing}>{doing}</Swap>
      </TalkLight>
    </span>
  );
}
