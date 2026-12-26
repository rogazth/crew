import type { ReactNode } from "react";
import { FoundLink } from "../../kit/FoundLink";
import type { FileRef } from "../../lib/fileRefs";
import { spotsIn } from "../../state/chatFiles";
import { seekFile } from "../../state/fileProbe";
import { fileMayOpen } from "../../state/fileTabs";
import { openBeside } from "./openBeside";

/** A file a chat writes of. It opens beside, at its line; what is not there is only its words. */
export function FileLink({ sessionId, file: { path, ...at }, children }: { sessionId: string; file: FileRef; children: ReactNode }) {
  return (
    <FoundLink said={path} look={(take) => seekFile(spotsIn(sessionId, path), take)} onNear={fileMayOpen} onOpen={(where) => openBeside(sessionId, where, at)}>
      {children}
    </FoundLink>
  );
}
