import { useState, useSyncExternalStore } from "react";
import { Card, CardRow } from "../../../kit/Card";
import { CopyButton } from "../../../kit/CopyButton";
import { Icon } from "../../../kit/Icon";
import { Page, PageHead, PagePart } from "../../../kit/Page";
import { linkOf, LOCAL, subscribeLinks } from "../../../lib/client/registry";
import { openLicenses, openUrl } from "../../../lib/host";
import { leftKey } from "../../../lib/left";
import { REPO_URL } from "../../../lib/releases";
import { useUpdate } from "../../../state/update";
import { useBackToWorkspace } from "../back";
import { buildLine, buildText, reportUrl } from "./report";
import { VersionRow } from "./VersionRow";
import { WhatsNew } from "./WhatsNew";

/** Of the app itself; on a phone, or a page, of the machine it is a window of. */
function useVersion(): string | null {
  const app = useUpdate((state) => state.app);
  const theirs = useSyncExternalStore(subscribeLinks, () => linkOf(LOCAL)?.version ?? null);
  return app?.version ?? theirs;
}

/** Which version this is and what came with each, and where to go with a doubt or a problem. */
export default function About() {
  const app = useUpdate((state) => state.app);
  const version = useVersion();
  return (
    <Page label="About" of={leftKey("settings", "about")} lands>
      <PageHead title="About" {...useBackToWorkspace()} />
      <div className="flex flex-col gap-4 pt-7">
        <Card>
          {version && <VersionRow version={version} />}
          {app && (
            <CardRow name="Build details" fact={buildLine(app)}>
              <CopyButton label="Copy build details" className="-mr-1" text={buildText({ version, app })} />
            </CardRow>
          )}
        </Card>
        <WhatsNew version={version} />
        <PagePart name="Help">
          <Card>
            <Way name="Documentation" onOpen={() => void openUrl(`${REPO_URL}#readme`)} />
            <Way name="GitHub" onOpen={() => void openUrl(REPO_URL)} />
            <Way name="Report a problem" onOpen={() => void openUrl(reportUrl({ version, app }))} />
            {app && <Licenses />}
          </Card>
        </PagePart>
      </div>
    </Page>
  );
}

/** All of the row opens something outside the app. */
function Way({ name, onOpen, problem }: { name: string; onOpen: () => void; problem?: string | null }) {
  return (
    <CardRow name={name} fact={problem} bad press>
      <button type="button" aria-label={name} className="absolute inset-0 rounded-r2 outline-none" onClick={onOpen} />
      <Icon name="external" size={14} className="text-t3" />
    </CardRow>
  );
}

function Licenses() {
  const [isMissing, setMissing] = useState(false);
  return <Way name="Licenses" problem={isMissing ? "The file couldn’t be opened" : null} onOpen={() => void openLicenses().then((problem) => setMissing(problem !== ""), () => setMissing(true))} />;
}
