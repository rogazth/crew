import { useEffect } from "react";
import { Button } from "../../kit/Button";
import { Empty } from "../../kit/Empty";
import { Thing } from "../../kit/Thing";
import { browserHost } from "../../lib/host";
import { focusField, whereIs } from "../../state/browserControls";
import { loadAnyway, useWaiting } from "../../state/browserLoaded";
import { usePages } from "../../state/browserPages";
import { Bar } from "./Bar";
import { Blank } from "./Blank";
import { takesKeys } from "../../state/takesKeys";
import "../../kit/webIcons";
import "./browser.css";

/** A tab of the browser: its bar, and the place its page is laid over (PageLayer). */
export default function BrowserPage({ workspaceId, pageId }: { workspaceId: string; pageId: string }) {
  if (!browserHost()) return <Empty lead={<Thing name="browser" size={30} />} title="Pages open in the desktop app" />;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Bar id={pageId} workspaceId={workspaceId} />
      <div className="pg-area" style={{ anchorName: `--page-${pageId}` }}>
        <Under id={pageId} workspaceId={workspaceId} />
      </div>
    </div>
  );
}

/** What is there while no page is. */
function Under({ id, workspaceId }: { id: string; workspaceId: string }) {
  const blank = usePages((pages) => !pages[id]?.url);
  const waits = useWaiting((state) => state[id]);
  useEffect(() => {
    if (blank && takesKeys(whereIs(id)?.side)) focusField(id);
  }, [id, blank]);
  if (blank) return <Blank id={id} workspaceId={workspaceId} />;
  if (!waits) return null;
  return (
    <Empty lead={<Thing name="browser" size={30} />} title="The app closed while this page was open">
      <Button onClick={() => loadAnyway(id)}>
        Open it again
      </Button>
    </Empty>
  );
}
