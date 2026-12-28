import { useDeferredValue, useEffect } from "react";
import { AppGroup, AppRows } from "../../../kit/AppRow";
import { Button } from "../../../kit/Button";
import { Empty } from "../../../kit/Empty";
import { SearchField } from "../../../kit/Field";
import { Filters } from "../../../kit/Filters";
import { Icon } from "../../../kit/Icon";
import { Page, PageHead } from "../../../kit/Page";
import { Select } from "../../../kit/Select";
import { groupsOf, type Show } from "../../../lib/connectorEntries";
import { leftKey } from "../../../lib/left";
import { catalogAgain, moreOfCatalog, useCatalog } from "../../../state/connectorCatalog";
import { showPlace, useConnectorList } from "../../../state/connectorList";
import { machineName } from "../../../state/machines";
import { goInSettings, useSettings } from "../../../state/settings";
import { useBackToWorkspace } from "../back";
import { AgentConnectors } from "./AgentConnectors";
import { useAgentRows } from "./agentRows";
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
    // Another kind, or other words, start from their top.
    <Page label="Connectors" of={leftKey("settings", "connectors", show, text.trim())}>
      <PageHead title="Connectors" {...useBackToWorkspace()}>
        <Places />
        <Button look="main" icon="plus" onClick={() => goInSettings(OWN)}>
          Add your own
        </Button>
      </PageHead>
      {/* It stays over the list, and a little past its sides, for the light of what is under it. */}
      <div className="sticky top-0 z-2 -mx-3 mt-4 flex flex-none flex-wrap items-center gap-x-3 gap-y-2.5 bg-(--surface) px-3 pt-3 pb-3">
        <Filters label="Show" options={SHOWS} value={show} onChange={showOnly} />
        <SearchField
          small
          aria-label="Search connectors"
          placeholder="Search connectors"
          className="basis-full @min-[560px]:ml-auto @min-[560px]:basis-60"
          value={text}
          onClear={() => lookFor("")}
          onChange={(event) => lookFor(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !text) return;
            event.preventDefault();
            lookFor("");
          }}
        />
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
  const none = groups.length === 0;
  const agents = useAgentRows(looked);
  const theirs = rest && show !== "available" ? agents : [];
  return (
    <div className="flex flex-1 flex-col pt-5">
      {groups.map(({ name, entries }) => (
        <AppGroup key={name} name={name}>
          <AppRows label={name}>
            {entries.map((entry) => (
              <ConnectorRow key={entry.key} entry={entry} from={from === entry.key} />
            ))}
          </AppRows>
        </AppGroup>
      ))}
      {catalog && state === "failed" && none && (
        <Empty lead={<Icon name="connectors" />} title="Could not load the connectors">
          <Button onClick={catalogAgain}>Try again</Button>
        </Empty>
      )}
      {catalog && state === "failed" && !none && (
        <div role="status" className="flex items-center gap-3 not-first:mt-8 text-t2">
          Could not load more connectors
          <Button small onClick={catalogAgain}>
            Try again
          </Button>
        </div>
      )}
      {catalog && query === null && state !== "failed" && <Coming />}
      {catalog && more && (
        <Button small className="mt-4 self-center" busy={state === "looking"} onClick={moreOfCatalog}>
          Show more
        </Button>
      )}
      {/* What was looked for may be one of the agents', and then it was found. */}
      {none && settled && !(text.trim() && theirs.length > 0) && state !== "failed" && (
        <div role="status" className={theirs.length > 0 ? "" : "flex flex-1 flex-col"}>
          <Empty of={theirs.length > 0 ? "part" : "room"} lead={<Icon name={text.trim() ? "search" : "connectors"} />} title={saidOfNone(show, text)}>
            {text.trim() ? (
              <Button onClick={() => (show === "all" ? lookFor("") : showOnly("all"))}>{show === "all" ? "Show all" : "Search in all"}</Button>
            ) : (
              <Button onClick={() => showOnly(show === "connected" ? "available" : "all")}>{show === "connected" ? "See what you can connect" : "Show all"}</Button>
            )}
          </Empty>
        </div>
      )}
      <AgentConnectors list={theirs} />
    </div>
  );
}

const saidOfNone = (show: Show, text: string) => (text.trim() ? "Nothing found" : show === "connected" ? "Nothing connected yet" : "Nothing to connect");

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
