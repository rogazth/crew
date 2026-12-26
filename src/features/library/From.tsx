import { BotFace } from "../../state/BotFace";
import { useWorkspaceLibrary, type Entry } from "../../state/workspaceLibrary";

/** Who a file is from: a bot by its face, a chat by its name, or the person. Nothing when all of them are from the same. */
export function From({ workspaceId, file }: { workspaceId: string; file: Entry }) {
  const several = useWorkspaceLibrary((state) => (state[workspaceId]?.sources.length ?? 0) > 1);
  const source = useWorkspaceLibrary((state) => state[workspaceId]?.sources.find((one) => one.id === (file.given ? "you" : file.from)));
  if (!several || !source) return null;
  return (
    <>
      {source.bot && <BotFace sessionId={source.id} size={14} />}
      <span className="truncate">{file.given ? "From you" : source.name}</span>
    </>
  );
}
