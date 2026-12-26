import { Card } from "../../../kit/Card";
import { Icon, type IconName } from "../../../kit/Icon";
import { LOCAL } from "../../../lib/client/registry";
import { isFrom, isGithub, placeOf, tidyPath, titleOf, type Draft } from "../../../lib/newWorkspace";
import type { RepoSource } from "../../../lib/protocol";
import { homeOn, machineName } from "../../../state/machines";
import { BrowseFolders } from "../pages/BrowseFolders";
import { FolderList } from "../pages/FolderList";
import { FromGithub } from "../pages/FromGithub";
import { addSources, chooseFolders, removeDraft, say, showPage, toggleSource, useDraft, type AddFrom } from "./draft";
import { folderWords } from "../pages/words";
import { MachinePicks } from "./MachinePicks";
import { Question } from "./Question";

const idOf = ({ source }: Draft): string => source.url ?? source.path ?? "";

/** Where its files are: folders of a machine, repositories of GitHub, both, or none. */
export function FilesStep({ envId, page }: { envId: string; page: AddFrom | null }) {
  const drafts = useDraft((state) => state.drafts);
  const locked = useDraft((state) => state.stage !== "draft");
  const home = homeOn(envId);
  const add = {
    envId,
    has: (source: RepoSource) => drafts.some((draft) => isFrom(draft, source)),
    onToggle: (source: RepoSource) => void toggleSource(source),
    onLook: () => say(null),
  };
  if (page === "github")
    return (
      <Question key="github" words="Which repository?">
        <FromGithub {...add} onAdd={(source) => addSources([source])} onDone={() => showPage(null)} />
      </Question>
    );
  if (page === "folders")
    return (
      <Question key="folders" words={envId === LOCAL ? "Which folder?" : `Which folder on ${machineName(envId)}?`}>
        <BrowseFolders {...add} />
      </Question>
    );

  const twin = (draft: Draft) => drafts.some((other) => other !== draft && titleOf(other).toLowerCase() === titleOf(draft).toLowerCase());
  return (
    <Question key="files" words="Where are its files?">
      <Card className="flex-none">
        <Answer icon="folder" name={folderWords(envId)} disabled={locked} onClick={() => void chooseFolders()} />
        <Answer icon="github" name="GitHub" disabled={locked} onClick={() => showPage("github")} />
      </Card>
      <MachinePicks disabled={locked} />
      <div data-fade className="-mx-1 mt-1 min-h-0 flex-1 overflow-y-auto px-1 py-2 [scrollbar-width:none]">
        <FolderList
          disabled={locked}
          folders={drafts.map((draft) => ({
            id: idOf(draft),
            github: isGithub(draft.source.url ?? ""),
            name: titleOf(draft),
            place: draft.source.url ?? tidyPath(draft.source.path ?? "", home),
            fact: twin(draft) ? placeOf(draft, home) : null,
          }))}
          onRemove={(id) => removeDraft(drafts.find((draft) => idOf(draft) === id)!)}
        />
      </div>
    </Question>
  );
}

/** A way to add some, as a row of the new tab's tools. */
function Answer({ icon, name, disabled, onClick }: { icon: IconName; name: string; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="group/answer flex h-10 w-full gap-2.5 rounded-r2 px-2 text-left outline-none enabled:hover:bg-lit focus-visible:shadow-[inset_0_0_0_1px_var(--t3)] disabled:opacity-45"
    >
      <span className="grid size-6.5 flex-none place-items-center self-center rounded-r2 bg-box text-t2">
        <Icon name={icon} size={15} />
      </span>
      <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch shadow-[0_-1px_var(--line)] group-first/answer:shadow-none group-hover/answer:shadow-none">
        <span className="min-w-0 flex-1 truncate font-medium text-t1">{name}</span>
        <Icon name="chevron-right" size={14} className="text-faint" />
      </span>
    </button>
  );
}
