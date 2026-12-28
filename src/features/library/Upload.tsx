import { ComingTile } from "../../kit/ComingTile";
import { FileCover } from "../../kit/FileCover";
import type { FileView } from "../../kit/FileTile";
import { letGo, tryAgain, useComing } from "../../state/libraryUploads";

/** A file on its way into what is shown. */
export function Upload({ id, view }: { id: string; view: FileView }) {
  const one = useComing(({ list }) => list.find((held) => held.id === id));
  if (!one) return null;
  const { name, size, sent, problem, picture } = one;
  return (
    <div role="listitem" className="min-w-0 p-1">
      <ComingTile
        view={view}
        name={name}
        cover={<FileCover name={name} small={view === "list"} picture={picture} words={null} />}
        part={size > 0 ? sent / size : 0}
        problem={problem}
        onAgain={() => tryAgain(id)}
        onLeave={() => letGo(id)}
      />
    </div>
  );
}
