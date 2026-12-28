import type { ReactNode } from "react";
import { FileTileName, TILE_COVER, TILE_LINE, type FileView } from "./FileTile";
import { IconButton } from "./IconButton";
import { Button } from "./Button";

type ComingTileProps = {
  view: FileView;
  name: string;
  cover: ReactNode;
  /** How much of it is there, from 0 to 1. */
  part: number;
  /** Why it did not get there. */
  problem: string | null;
  onAgain: () => void;
  onLeave: () => void;
};

/** A file on its way in, in the place it will have, with how far it is in the place of when it came. */
export function ComingTile({ view, name, cover, part, problem, onAgain, onLeave }: ComingTileProps) {
  const bar = problem === null && (
    <span role="progressbar" aria-label={`Adding ${name}`} aria-valuenow={Math.round(part * 100)} className="block h-1 w-full overflow-hidden rounded-full bg-on">
      <span className="block h-full origin-left rounded-full bg-ink transition-[scale] duration-200 ease-out" style={{ scale: `${part} 1` }} />
    </span>
  );
  const said = problem !== null && (
    <span role="alert" title={problem} className="min-w-0 truncate text-bad">
      {problem}
    </span>
  );
  const again = problem !== null && (
    <Button small className="flex-none" aria-label={`Try again to add ${name}`} onClick={onAgain}>
      Try again
    </Button>
  );
  const leave = <IconButton icon="x" label={problem === null ? `Stop adding ${name}` : `Remove ${name}`} tip={problem === null ? "Stop" : "Remove"} className="size-6" onClick={onLeave} />;
  if (view === "list")
    return (
      <div className={`${TILE_LINE} bg-card pr-2.5! shadow-lift`}>
        <span className="relative block size-8 flex-none overflow-visible opacity-55">{cover}</span>
        <FileTileName name={name} className="flex-1" />
        {said && <span className="hidden min-w-0 flex-1 justify-end text-label @min-[640px]:flex">{said}</span>}
        {bar && <span className="w-24 flex-none">{bar}</span>}
        {again}
        {leave}
      </div>
    );
  return (
    <div className="group/file relative">
      <div className={`${TILE_COVER} bg-frame shadow-[inset_0_0_0_0.5px_var(--line)]`}>
        <span className="relative block size-full overflow-hidden rounded-[10px] bg-card shadow-lift">
          <span className="absolute inset-0 block opacity-55">{cover}</span>
          {again && <span className="absolute inset-0 grid place-items-center bg-[color-mix(in_srgb,var(--card)_70%,transparent)]">{again}</span>}
        </span>
      </div>
      <span className="absolute top-2 right-2 rounded-r2 bg-card shadow-lift">{leave}</span>
      <div className="mt-2 flex flex-col">
        <FileTileName name={name} />
        <span className="flex h-[18px] min-w-0 items-center text-small">{bar || said}</span>
      </div>
    </div>
  );
}
