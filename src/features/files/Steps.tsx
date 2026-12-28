import { Menu } from "@base-ui/react/menu";
import { Fragment, useSyncExternalStore } from "react";
import { FileIcon } from "../../kit/FileIcon";
import { IconButton } from "../../kit/IconButton";
import { MenuItem, MenuPopup } from "../../kit/Menu";
import { sayCut } from "../../kit/sayCut";
import { subscribeLinks } from "../../lib/client/registry";
import type { FilePlace } from "../../lib/filePlace";
import { stepsTo, type Step } from "../../lib/fileRoots";
import { fileOf } from "../../lib/paths";
import { carries } from "../../state/carry";
import { useRootWith } from "../../state/fileRoots";
import { openFiles } from "../../state/fileTabs";
import { useInLibrary } from "../../state/libraryFile";
import { homeOn } from "../../state/machines";
import { openPlace, type TabSide } from "../../state/tabs";

const slash = <span className="flex-none text-faint">/</span>;

/** Where a file is, each step a way to its folder. The ones in the middle of a long way are in a menu, and all of them where there is little room. */
export function Steps({ workspaceId, side, file }: { workspaceId: string; side: TabSide; file: FilePlace }) {
  const { envId, path } = file;
  const root = useRootWith(workspaceId, envId, path);
  const home = useSyncExternalStore(subscribeLinks, () => homeOn(envId));
  const steps = stepsTo(path, root, home);
  // In none of the workspace's folders, there is no tree to go to: its way is only said.
  const go = root ? (folder: string) => openFiles(workspaceId, { side, folder: { envId, path: folder } }) : null;
  const some = steps.length > 3 ? [null, ...steps.slice(-2)] : steps;
  const files = root ? { name: "Files", path: root } : null;
  const current = (
    <span className="flex min-w-12 flex-[0_1_auto] items-center gap-1" {...carries({ envId, path, name: fileOf(path), size: null, folder: false })}>
      <FileIcon name={path} className="mx-0.5" />
      <span aria-current="page" onPointerEnter={(event) => sayCut(event.currentTarget)} className="min-w-0 truncate font-medium text-t1">
        {fileOf(path)}
      </span>
    </span>
  );
  // Where the library keeps it on disk is Crew's own business: to the person it is in the Library.
  if (useInLibrary(workspaceId, file))
    return (
      <nav aria-label="Where it is" className="flex min-w-0 items-center gap-1 text-t3">
        <Way step={{ name: "Library", path }} go={() => openPlace(workspaceId, "library", side)} />
        {slash}
        {current}
      </nav>
    );
  return (
    <nav aria-label="Where it is" className="flex min-w-0 items-center gap-1 text-t3">
      <span className={`min-w-0 flex-[0_100_auto] items-center gap-1 ${steps.length > 0 ? "hidden @min-[560px]:flex" : "flex"}`}>
        {files && (
          <>
            <Way step={files} go={go} />
            {slash}
          </>
        )}
        {some.map((step) => (
          <Fragment key={step?.path ?? "…"}>
            {step ? <Way step={step} go={go} /> : <Folded icon="more" steps={steps.slice(0, -2)} go={go} />}
            {step?.name !== "/" && slash}
          </Fragment>
        ))}
      </span>
      {steps.length > 0 && (
        <span className="flex flex-none items-center gap-1 @min-[560px]:hidden">
          <Folded icon="folder" steps={files ? [files, ...steps] : steps} go={go} />
          {slash}
        </span>
      )}
      {current}
    </nav>
  );
}

function Way({ step: { name, path }, go }: { step: Step; go: ((folder: string) => void) | null }) {
  if (!go) return <span className="min-w-0 truncate">{name}</span>;
  return (
    <button type="button" onPointerEnter={(event) => sayCut(event.currentTarget)} onClick={() => go(path)} className={`no-drag truncate rounded-r1 px-0.5 transition-colors duration-120 hover:text-t1 ${name === "Files" || name === "Library" ? "flex-none" : "min-w-6 flex-[0_100_auto]"}`}>
      {name}
    </button>
  );
}

function Folded({ icon, steps, go }: { icon: "more" | "folder"; steps: readonly Step[]; go: ((folder: string) => void) | null }) {
  if (!go) return <span title={steps.at(-1)?.path}>…</span>;
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger render={<IconButton icon={icon} label="Folders" className={icon === "more" ? "-mx-1 size-6" : "-ml-1.5"} />} />
      <MenuPopup>
        {steps.map(({ name, path }) => (
          <MenuItem key={path} icon="folder" onClick={() => go(path)}>
            {name}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu.Root>
  );
}
