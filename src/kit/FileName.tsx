import { useContext, type ReactNode } from "react";
import type { FileRef } from "../lib/fileRefs";
import { MarkdownFiles } from "./markdownFiles";

/** Words that may be of a file. */
export function FileName({ of, children }: { of: FileRef | null; children: ReactNode }) {
  const draw = useContext(MarkdownFiles);
  return of && draw ? draw(of, children) : children;
}
