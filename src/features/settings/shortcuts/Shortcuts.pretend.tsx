import { useState } from "react";
import { Button } from "../../../kit/Button";
import { Card, CardRow } from "../../../kit/Card";
import { Empty } from "../../../kit/Empty";
import { SearchField } from "../../../kit/Field";
import { Icon } from "../../../kit/Icon";
import { Page, PageHead, PagePart } from "../../../kit/Page";
import { capsOf } from "../../../lib/chords";
import { WORKSPACE_KEYS, type CommandId } from "../../../lib/commandKeys";
import { leftKey } from "../../../lib/left";
import { IS_MAC } from "../../../lib/platform";
import { keysOf, putAllBack, useKeyChoices, type KeyChoices } from "../../../state/keyChoices.pretend";
import { useBackToWorkspace } from "../back";
import { GROUPS, nameOf } from "./commands";
import { KeysOf, ShortcutRow } from "./ShortcutRow.pretend";

/** One for each, which are not chosen. */
const NTH = "Go to workspace 1 to 9";
const NTH_KEYS = [WORKSPACE_KEYS[0]!, WORKSPACE_KEYS.at(-1)!];

/** Its name says it, or its keys do, written together or apart. */
function says(looked: string, name: string, keys: KeyChoices[CommandId] = []) {
  const caps = keys.map((one) => capsOf(one, IS_MAC));
  return [name, ...caps.flatMap((one) => [one.join(""), one.join("+"), one.join(" ")])].some((one) => one.toLowerCase().includes(looked));
}

/** What the app does with the keys, and the keys it does it with. What is changed is acted out. */
export default function Shortcuts() {
  const choices = useKeyChoices((state) => state.choices);
  const [text, setText] = useState("");
  const looked = text.trim().toLowerCase();
  const found = GROUPS.map(({ group, ids }) => {
    const all = group.toLowerCase() === looked;
    return { group, ids: ids.filter((id) => all || says(looked, nameOf(id), keysOf(choices, id))), nth: group === "Workspaces" && (all || says(looked, NTH, WORKSPACE_KEYS)) };
  }).filter(({ ids, nth }) => ids.length > 0 || nth);
  return (
    <Page label="Shortcuts" of={leftKey("settings", "shortcuts", looked)} lands>
      <PageHead title="Shortcuts" {...useBackToWorkspace()}>
        {Object.keys(choices).length > 0 && (
          <Button
            onClick={({ currentTarget }) => {
              // It goes, and the page has the keys.
              currentTarget.closest<HTMLElement>("[role=region]")?.focus({ preventScroll: true });
              putAllBack();
            }}
          >
            Reset all
          </Button>
        )}
      </PageHead>
      {/* It stays over the list, and a little past its sides, for the light of what is under it. */}
      <div className="sticky top-0 z-2 [[data-phone]_&]:static -mx-3 mt-4 flex flex-none bg-(--surface) px-3 pt-3 pb-3">
        <SearchField
          small
          aria-label="Search shortcuts"
          placeholder="Search shortcuts"
          className="w-full"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !text) return;
            event.preventDefault();
            setText("");
          }}
        />
      </div>
      {found.length === 0 && <Empty lead={<Icon name="search" />} title="No shortcut found" />}
      <div className="-mt-3 flex flex-col gap-4">
        {found.map(({ group, ids, nth }) => (
          <PagePart key={group} name={group}>
            <Card role="list" aria-label={group}>
              {ids.map((id) => (
                <ShortcutRow key={id} id={id} />
              ))}
              {nth && (
                <CardRow role="listitem" name={NTH}>
                  <KeysOf keys={NTH_KEYS} joined="to" />
                </CardRow>
              )}
            </Card>
          </PagePart>
        ))}
      </div>
    </Page>
  );
}
