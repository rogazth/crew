import { partsOf, useWorkspaceLibrary, type Entry, type Scope } from "../../state/workspaceLibrary";

/** The bot that made a file, by its name. Null for the person's own and those of a chat, and on the page of that bot's files, where all are. */
export function useMaker(scope: Scope, file: Entry | undefined): string | null {
  const { workspaceId, folder } = partsOf(scope);
  return useWorkspaceLibrary((state) => {
    if (!file || file.given || file.from === folder) return null;
    const source = [scope, workspaceId].flatMap((one) => state[one]?.sources ?? []).find(({ id }) => id === file.from);
    return source?.bot ? source.name : null;
  });
}

export const createdBy = (maker: string, /** After other words. */ mid = false) => `${mid ? "created" : "Created"} by ${maker}`;
