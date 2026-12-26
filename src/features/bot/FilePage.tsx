import { Empty } from "../../kit/Empty";
import { FileBody } from "../../kit/FileBody";
import { Icon } from "../../kit/Icon";
import { OpenOut } from "../../kit/OpenOut";
import { Page, PageHead } from "../../kit/Page";
import { PreviewMark } from "../../kit/PreviewMark";
import { envOfSession } from "../../lib/client/registry";
import { isSample } from "../../lib/librarySamples";
import { momentOf } from "../../lib/time";
import { kindOf } from "../../lib/library";
import { useOpenOut, useWhole } from "../../state/fileRead";
import { goOut, profileOf, useProfiles } from "../../state/profiles";
import { useSessions } from "../../state/sessions";
import { useWayBack } from "../../state/subviews";
import type { TabSide } from "../../state/tabs";
import { SAMPLE_WHY, useThings } from "./things";

/** One file of the library, to read. */
export function FilePage({ sessionId, side, id }: { sessionId: string; side: TabSide; id: string }) {
  const things = useThings(sessionId);
  const bot = useSessions((state) => state.rows[sessionId]?.name ?? "");
  const inLibrary = useProfiles((state) => profileOf(state, sessionId).way.at(-1)?.at === "library");
  const back = () => goOut(sessionId);
  useWayBack(side, back);
  const file = things && things !== "failed" ? things.files.find((one) => one.id === id) : undefined;
  const env = envOfSession(sessionId);
  const read = useWhole(env, file);
  const open = useOpenOut(env, file?.path ?? "");
  const name = file?.name ?? "File";
  const sample = file !== undefined && isSample(file);
  return (
    <Page label={name} lands>
      <PageHead title={name} back={{ name: inLibrary ? "Library" : bot, go: back }} fact={file && !sample && `${file.given ? "From you" : `From ${bot}`}, ${momentOf(file.sentAt).replace(/^(?:Today|Yesterday)/, (day) => day.toLowerCase())}`}>
        {sample && <PreviewMark why={SAMPLE_WHY} />}
        {file && !sample && open && kindOf(file.name) !== "other" && <OpenOut open={open} />}
      </PageHead>
      {file ? <FileBody name={file.name} {...read} open={sample ? null : open} /> : things !== null && <Empty lead={<Icon name="file" size={20} />} title="This file is no longer kept" />}
    </Page>
  );
}
