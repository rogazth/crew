import { Button } from "../../kit/Button";
import { CopyButton } from "../../kit/CopyButton";
import { Empty } from "../../kit/Empty";
import { FileBody } from "../../kit/FileBody";
import { Icon } from "../../kit/Icon";
import { OpenOut } from "../../kit/OpenOut";
import { Page, PageHead } from "../../kit/Page";
import { PreviewMark } from "../../kit/PreviewMark";
import { kindOf } from "../../lib/library";
import { isSample } from "../../lib/librarySamples";
import { momentOf } from "../../lib/time";
import { useOpenOut, useWhole } from "../../state/fileRead";
import { goBack, useWayBack } from "../../state/subviews";
import type { TabSide } from "../../state/tabs";
import { goToFile, useWorkspaceLibrary } from "../../state/workspaceLibrary";
import { SAMPLE_WHY } from "./Files";

/** One file of the library, to read. */
export function FilePage({ workspaceId, side, fileKey }: { workspaceId: string; side: TabSide; fileKey: string }) {
  const file = useWorkspaceLibrary((state) => state[workspaceId]?.entries[fileKey]);
  const source = useWorkspaceLibrary((state) => (file ? state[workspaceId]?.sources.find((one) => one.id === file.from)?.name : undefined));
  const back = () => goBack(workspaceId, "library");
  useWayBack(side, back);
  const env = file?.envId ?? "";
  // One that is gone is not asked for.
  const read = useWhole(env, file?.missing ? undefined : file);
  const open = useOpenOut(env, file?.path ?? "");
  const sample = file !== undefined && isSample(file);
  const who = file?.given ? "From you" : source && `From ${source}`;
  const when = file && momentOf(file.sentAt).replace(/^(?:Today|Yesterday)/, (day) => (who ? day.toLowerCase() : day));
  return (
    <Page label={file?.name ?? "File"} lands>
      <PageHead title={file?.name ?? "File"} back={{ name: "Library", go: back }} fact={file && !sample && (who ? `${who}, ${when}` : when)}>
        {sample && <PreviewMark why={SAMPLE_WHY} />}
        {file && !sample && (
          <>
            {file.sessionId && (
              <Button small icon="message" aria-label="Go to chat" title="Go to chat" onClick={() => void goToFile(workspaceId, file)}>
                {/* With little room the title has it. */}
                <span className="@max-[480px]:hidden">Go to chat</span>
              </Button>
            )}
            <CopyButton text={file.path} label="Copy path" />
            {/* One that can't be shown has it under its line. */}
            {!file.missing && open && kindOf(file.name) !== "other" && <OpenOut open={open} small />}
          </>
        )}
      </PageHead>
      {!file ? (
        <Empty lead={<Icon name="file" size={20} />} title="This file is no longer kept" />
      ) : file.missing ? (
        <Empty lead={<Icon name="file" size={20} />} title="This file is no longer there" />
      ) : (
        <FileBody name={file.name} {...read} open={sample ? null : open} />
      )}
    </Page>
  );
}
