import { kindOf } from "../lib/library";
import { FileSheet } from "./FileSheet";

type FileCoverProps = {
  name: string;
  /** The address of its picture, for one that is a picture. Undefined until it comes, and null when it can't. */
  picture?: string | null | undefined;
  /** Its first words, for one that has them. The same. */
  words?: string | null | undefined;
  /** In a row. */
  small?: boolean;
};

/** A file small, as what it is: its picture, which fills what it is in, or its sheet, in the middle of it. */
export function FileCover({ name, picture, words, small = false }: FileCoverProps) {
  if (kindOf(name) === "picture" && picture !== null)
    return picture ? <img src={picture} alt="" draggable={false} className="size-full object-cover transition-opacity duration-160 starting:opacity-0" /> : null;
  return (
    <span className="grid size-full place-items-center">
      <FileSheet name={name} words={words} small={small} />
    </span>
  );
}
