import { useEffect, useState } from "react";
import { Button } from "../../kit/Button";
import { Empty } from "../../kit/Empty";
import { Icon } from "../../kit/Icon";
import { fileView } from "../../lib/browser/files";
import type { FilePlace } from "../../lib/filePlace";
import type { FileProblem } from "../../lib/fileProblem";
import { browserHost, filesHost } from "../../lib/host";
import { rootWith } from "../../state/fileRoots";
import { openFiles } from "../../state/fileTabs";
import { isHere } from "../../state/machines";
import type { TabSide } from "../../state/tabs";
import { openAsPage } from "./openAsPage";
import { problemText } from "./problems";

type ProblemProps = {
  workspaceId: string;
  side: TabSide;
  file: FilePlace;
  problem: FileProblem;
  onAgain: () => void;
  /** Its words are still here, and can be written again. */
  onPutBack?: (() => void) | undefined;
};

/** What stands in the place of a file that can't be shown, with the one thing that helps. */
export function Problem({ workspaceId, side, file, problem, onAgain, onPutBack }: ProblemProps) {
  const [here, setHere] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const { envId, path } = file;
  useEffect(() => {
    let left = false;
    if (filesHost()) void isHere(envId).then((is) => left || setHere(is));
    return () => void (left = true);
  }, [envId]);

  const does = ((): [string, () => void] | null => {
    if (problem.is === "gone" && onPutBack) return ["Put it back", onPutBack];
    if (problem.is === "folder") return rootWith(workspaceId, envId, `${path}/x`) ? ["Show in Files", () => openFiles(workspaceId, { side, folder: file })] : null;
    if (problem.is === "binary" || problem.is === "large") {
      if (browserHost() && fileView(path) === "browser") return ["Open as a page", () => openAsPage(workspaceId, side, file)];
      return here ? ["Open with another app", () => void filesHost()!.openExternal(path).then((said) => setFailed(said || null))] : null;
    }
    return ["Try again", onAgain];
  })();
  return (
    <Empty lead={<Icon name="file" size={20} />} title={problemText(problem)}>
      {does && (
        <Button className="mt-3" onClick={does[1]}>
          {does[0]}
        </Button>
      )}
      {failed && (
        <p role="alert" className="pt-2 text-label text-bad">
          {failed}
        </p>
      )}
    </Empty>
  );
}
