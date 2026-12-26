import { FileCover } from "../../kit/FileCover";
import { FileTile } from "../../kit/FileTile";
import { useNear } from "../../kit/useNear";
import { envOfSession } from "../../lib/client/registry";
import { kindOf } from "../../lib/library";
import { isSample } from "../../lib/librarySamples";
import type { LibraryFile } from "../../lib/protocol";
import { dayName, timeOfDay } from "../../lib/time";
import { useCover } from "../../state/cover";
import { goIn } from "../../state/profiles";
import { viewPicture } from "../../state/viewer";
import { shownOf } from "./things";

type FileCardProps = { sessionId: string; file: LibraryFile; pictures: readonly LibraryFile[]; /** The day, or the days, it is under. */ on?: string | undefined };

/** A file as what it is. A picture opens in the viewer, and any other in a page of its own. */
export function FileCard({ sessionId, file, pictures, on }: FileCardProps) {
  const [near, ref] = useNear();
  const { name, given, sentAt } = file;
  // What is made up stays in the profile, under its mark.
  const viewed = kindOf(name) === "picture" && !isSample(file);
  const cover = useCover(envOfSession(sessionId), file, near);
  // Under its day, only the hour is still to be said.
  const when = on === "Today" || on === "Yesterday" ? timeOfDay(sentAt) : dayName(sentAt);
  return (
    <div role="listitem" ref={ref} className="flex min-w-0 flex-col gap-2">
      <FileTile
        name={name}
        picture={viewed ? shownOf(sessionId, file).id : undefined}
        cover={<FileCover name={name} {...cover} />}
        line={<span className="truncate">{given ? `From you, ${when.replace(/^(?:Today|Yesterday)/, (word) => word.toLowerCase())}` : when}</span>}
        onOpen={(from) => (viewed ? viewPicture({ picture: shownOf(sessionId, file), from, beside: pictures.map((one) => shownOf(sessionId, one)) }) : goIn(sessionId, { at: "file", id: file.id }))}
      />
    </div>
  );
}
