import { FileSheet } from "./FileSheet";
import { FolderArt } from "./FolderArt";
import { Icon } from "./Icon";

/** What is drawn of what is held: the files by their names, as sheets, or a folder, or an image. */
export type DropArt = { files: readonly string[] } | "folder" | "image";

/** Over a place while something is held over it: what letting go of it does, or why it can't be. The place is still guessed under it. */
export function DropHere({ art, says, no, leaves }: { art: DropArt; says: string; no: boolean; leaves: boolean }) {
  return (
    <div className="drop-here" data-no={no || undefined} data-leaves={leaves || undefined}>
      <div className="drop-frame">
        <span className="drop-art">{art === "folder" ? <FolderArt size={64} open={!no} /> : art === "image" ? <Picture /> : <Fan names={art.files} />}</span>
        <p role={no ? "alert" : "status"} className="max-w-80 px-6 text-center font-medium text-balance text-t1">
          {says}
        </p>
      </div>
    </div>
  );
}

const Picture = () => (
  <span className="grid size-14 place-items-center rounded-r3 bg-card text-info shadow-lift">
    <Icon name="image" size={24} />
  </span>
);

/** Three at most, which open as a fan. */
function Fan({ names }: { names: readonly string[] }) {
  const some = names.slice(0, 3);
  return (
    <span className="drop-fan">
      {some.map((name, at) => (
        <span key={at} style={{ "--turn": at - (some.length - 1) / 2 } as React.CSSProperties}>
          <FileSheet name={name} words={null} />
        </span>
      ))}
    </span>
  );
}
