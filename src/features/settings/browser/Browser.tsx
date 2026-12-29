import { Popover } from "@base-ui/react/popover";
import { useRef, useState } from "react";
import { Button } from "../../../kit/Button";
import { Card, CardRow } from "../../../kit/Card";
import { Page, PageHead, PagePart } from "../../../kit/Page";
import { Select, type Option } from "../../../kit/Select";
import { Switch } from "../../../kit/Switch";
import { SEARCH_ENGINES } from "../../../lib/browser/prefs";
import { leftKey } from "../../../lib/left";
import { letAgentsBrowse, useBrowserForAgents } from "../../../state/browserForAgents";
import { chooseBrowserPrefs, useBrowserPrefs } from "../../../state/browserPrefs";
import { ClearCard } from "../../browser/ClearCard";
import { useBackToWorkspace } from "../back";
import { Sites } from "./Sites";

const ENGINES: readonly Option<string>[] = SEARCH_ENGINES.map(({ label, template }) => ({ value: template, label }));

/** The window's browser: how it searches, what opens in it, who uses it, and what it keeps. */
export default function Browser() {
  const { searchTemplate, openLinksInCrew } = useBrowserPrefs();
  const agents = useBrowserForAgents();
  return (
    <Page label="Browser" of={leftKey("settings", "browser")} lands>
      <PageHead title="Browser" {...useBackToWorkspace()} />
      <div className="flex flex-col gap-4 pt-1">
        <PagePart name="General">
          <Card>
            <CardRow name="Search engine">
              <Select label="Search engine" options={ENGINES} value={searchTemplate} className="w-42 in-data-phone:w-36" onChange={(next) => chooseBrowserPrefs({ searchTemplate: next })} />
            </CardRow>
            <CardRow name="Open links in your default browser">
              <Switch label="Open links in your default browser" on={!openLinksInCrew} onChange={(out) => chooseBrowserPrefs({ openLinksInCrew: !out })} />
            </CardRow>
            <CardRow name="Browsing data">
              <Clear />
            </CardRow>
          </Card>
        </PagePart>
        <PagePart name="Agents">
          <Card>
            <CardRow name="Agents can use your browser" fact="They ask you first">
              <Switch label="Agents can use your browser" on={agents} onChange={(on) => void letAgentsBrowse(on)} />
            </CardRow>
          </Card>
        </PagePart>
        <Sites />
      </div>
    </Page>
  );
}

function Clear() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger ref={button} render={<Button small />}>
        Clear
      </Popover.Trigger>
      <ClearCard anchor={button} onDone={() => setOpen(false)} />
    </Popover.Root>
  );
}
