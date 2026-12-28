import { FileCover } from "../kit/FileCover";
import { FolderArt } from "../kit/FolderArt";
import { HeldFiles } from "../kit/HeldFiles";
import { namesOf, type Carried } from "../lib/carry";
import { useCarry } from "../state/carry";
import { useCover } from "../state/cover";

/** What the pointer carries (fileDrag.ts). `says`: of where it is now. */
export function FileHeld({ things, says, no, bare }: { things: readonly Carried[]; says: string | null; no: boolean; bare: boolean }) {
  const part = useCarry((state) => (state.late ? state.part : null));
  return <HeldFiles covers={things.slice(0, 3).map((thing) => <Cover key={`${thing.envId}:${thing.path}`} thing={thing} />)} name={namesOf(things)} part={part} says={says} no={no} bare={bare} />;
}

function Cover({ thing: { envId, name, path, at, folder } }: { thing: Carried }) {
  // Only of what a page already draws: nothing is read of a file because it was picked up.
  const cover = useCover(envId, { name, path, sentAt: at ?? undefined }, at !== undefined && !folder);
  if (folder) return <FolderArt size={26} />;
  return <FileCover name={name} small {...(at === undefined ? { picture: null, words: null } : cover)} />;
}
