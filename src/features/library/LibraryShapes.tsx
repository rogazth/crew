import { FileShapes } from "../../kit/FileTile";
import { FolderShapes } from "../../kit/FolderCard";
import { Page, PageHead } from "../../kit/Page";
import { PartLabel } from "../../kit/PartLabel";
import { useLibraryLook } from "../../state/libraryLook";
import { subviewOf, useSubviews } from "../../state/subviews";

/** What stands for the Library while its code is on its way, laid out as the page will be (Files.tsx). It is in the first load. */
export function LibraryShapes({ workspaceId }: { workspaceId: string }) {
  const view = useLibraryLook((state) => state.view);
  // A folder or a file that was left open is shaped by what it turns out to be.
  const inside = useSubviews((state) => subviewOf(state, workspaceId, "library").id !== null);
  if (inside) return null;
  return (
    <Page label="Library">
      <PageHead title="Library" />
      <div className="mt-7 flex flex-1 flex-col gap-4">
        <section className="flex flex-col gap-3">
          <PartLabel name="Folders" beside={null} />
          <FolderShapes />
        </section>
        <section className="mt-5 flex flex-col gap-3">
          <PartLabel name="Files" />
          <span aria-hidden className="h-8 w-52 rounded-r2 bg-box transition-opacity delay-150 duration-150 starting:opacity-0" />
          <div className="mt-1">
            <FileShapes view={view} />
          </div>
        </section>
      </div>
    </Page>
  );
}
