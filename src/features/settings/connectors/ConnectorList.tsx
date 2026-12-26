import { useDeferredValue, useEffect } from "react";
import { AppGroup, AppRows } from "../../../kit/AppRow";
import { Button } from "../../../kit/Button";
import { SearchField } from "../../../kit/Field";
import { Page, PageHead } from "../../../kit/Page";
import { Segmented } from "../../../kit/Segmented";
import { Select } from "../../../kit/Select";
import { groupsOf, type Show } from "../../../lib/connectorEntries";
import { catalogAgain, moreOfCatalog, useCatalog } from "../../../state/connectorCatalog";
import { showPlace, useConnectorList } from "../../../state/connectorList";
import { machineName } from "../../../state/machines";
import { goInSettings, useSettings } from "../../../state/settings";
import { AgentConnectors } from "./AgentConnectors";
import { ConnectorRow } from "./ConnectorRow";
import { letGo, useHeld } from "./held";
import { OWN } from "./inside";
import { lookFor, showOnly, useLook } from "./look";

const SHOWS: { id: Show; label: string }[] = [
  { id: "all", label: "All" },
  { id: "connected", label: "Connected" },
  { id: "available", label: "Available" },
];

/** Every connector there is: what wants the person, what is connected, and what can be. */
export function ConnectorList() {
  const { show, text } = useLook();
  return (
    <Page label="Connectors">
      <PageHead title="Connectors">
        <Places />
      </PageHead>
      {/* It stays over the list, and a little past its sides, for the light of what is under it. */}
      <div className="sticky top-0 z-2 -mx-3 mt-1 flex flex-none flex-wrap items-center gap-x-3 gap-y-2.5 bg-(--surface) px-3 pt-3 pb-3">
        <Segmented label="Show" options={SHOWS} value={show} onChange={showOnly} />
        <SearchField
          aria-label="Search connectors"
          placeholder="Search connectors"
          className="order-last basis-full @min-[620px]:order-none @min-[620px]:ml-auto @min-[620px]:basis-60"
          value={text}
          onChange={(event) => lookFor(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !text) return;
            event.preventDefault();
            lookFor("");
          }}
        />
        <Button look="main" icon="plus" className="ml-auto @min-[620px]:ml-0" onClick={() => goInSettings(OWN)}>
          Add your own
        </Button>
      </div>
      <Groups />
    </Page>
  );
}

/** Whose they are, for who has some on more than one machine. */
function Places() {
  const places = useConnectorList((list) => list.places);
  const keeper = useConnectorList((list) => list.keeper);
  if (places.length < 2) return null;
  const go = (envId: string) => {
    letGo();
    showPlace(envId);
  };
  return <Select label="Machine" options={places.map((id) => ({ value: id, label: machineName(id) }))} value={keeper} onChange={go} />;
}

function Groups() {
  const { show, text, from } = useLook();
  const connectors = useConnectorList((list) => list.connectors);
  const builtins = useConnectorList((list) => list.builtins);
  const { servers, state, query, more } = useCatalog();
  const held = useHeld();
  const looked = useDeferredValue(text);
  const groups = groupsOf({ connectors, builtins, servers }, { show, query: looked, found: Boolean(query), held });
  useEffect(
    () => () => {
      // What is opened from here is where the keys go on from, back in the list.
      const { inside } = useSettings.getState();
      useLook.setState({ from: inside });
    },
    [],
  );
  const catalog = show !== "connected";
  const settled = state !== "looking" && (query ?? "") === text.trim();
  // What comes after the catalog waits for it, so it does not move once it is there.
  const rest = !catalog || query !== null;
  return (
    <div className="flex flex-1 flex-col pt-2">
      {groups.map(({ name, entries }) => (
        <AppGroup key={name} name={name}>
          <AppRows label={name}>
            {entries.map((entry) => (
              <ConnectorRow key={entry.key} entry={entry} from={from === entry.key} />
            ))}
          </AppRows>
        </AppGroup>
      ))}
      {catalog && state === "failed" && (
        <div role="status" className="flex items-center gap-3 not-first:mt-8 text-t2">
          Could not load more connectors
          <Button small onClick={catalogAgain}>
            Try again
          </Button>
        </div>
      )}
      {catalog && query === null && <Coming />}
      {catalog && more && (
        <Button small className="mt-4 self-center" busy={state === "looking"} onClick={moreOfCatalog}>
          Show more
        </Button>
      )}
      {rest && show !== "available" && <AgentConnectors query={looked} />}
      {groups.length === 0 && settled && state !== "failed" && <p role="status" className="text-t2">{none(show, text)}</p>}
    </div>
  );
}

const none = (show: Show, text: string) => (text.trim() ? "Nothing found" : show === "connected" ? "Nothing connected yet" : "Nothing to connect");

/** Where the popular ones will be, as many lines as they fill at first. */
function Coming() {
  return (
    <div aria-hidden className="grid grid-cols-[minmax(0,1fr)] gap-x-8 opacity-100 transition-opacity delay-150 duration-150 not-first:mt-8 starting:opacity-0 @min-[680px]:grid-cols-[repeat(2,minmax(0,1fr))]">
      {Array.from({ length: 6 }, (_, at) => (
        <span key={at} className="flex h-[58px] items-center gap-3">
          <span className="size-8 flex-none rounded-r2 bg-box" />
          <span className="flex flex-col gap-2">
            <span className="h-2.5 w-24 rounded-r1 bg-box" />
            <span className="h-2.5 w-44 rounded-r1 bg-box" />
          </span>
        </span>
      ))}
    </div>
  );
}
