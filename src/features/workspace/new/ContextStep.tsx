import type { ReactNode } from "react";
import { TextField } from "../../../kit/Field";
import { FolderArt } from "../../../kit/FolderArt";
import { FormField } from "../../../kit/Form";
import { settles } from "../../../kit/settles";
import { StepStage } from "../../../kit/Steps";
import { LOCAL } from "../../../lib/client/registry";
import { addressOf, gitOf, isFrom, isOnDisk, markOf, tidyPath, titleOf, type Draft } from "../../../lib/newWorkspace";
import type { RepoSource } from "../../../lib/protocol";
import { homeOn, machineName } from "../../../state/machines";
import { Sources } from "../Sources";
import { RepoArt } from "../git/RepoArt";
import { BrowseFolders } from "../pages/BrowseFolders";
import { FolderList } from "../pages/FolderList";
import { FromRepository } from "../pages/FromRepository";
import { ABOUT, folderWords, REPOSITORY } from "../pages/words";
import { chooseFolders, isSame, letGo, pick, putIn, removeDraft, say, showPage, typeAbout, useDraft, type AddFrom } from "./draft";
import { MachinePicks } from "./MachinePicks";
import { withLink, type PageAct } from "./pageAct";
import { Question } from "./Question";

const idOf = ({ source }: Draft): string => source.url ?? source.path ?? "";

/** A list to look in, as high as what is found up to where it scrolls. */
const Look = ({ children }: { children: ReactNode }) => (
  <div className="-my-1 box-content overflow-y-clip py-1">
    <div ref={settles} className="flex max-h-[min(368px,calc(100vh-240px))] flex-col">
      {children}
    </div>
  </div>
);

/** What the work is about: in the person's words, and by what they have of it already, in folders and in repositories of any git. None of it is needed. */
export function ContextStep({ envId, page, act }: { envId: string; page: AddFrom | null; /** What that page is for, which is done from under it. */ act: PageAct | null }) {
  const drafts = useDraft((state) => state.drafts);
  const picks = useDraft((state) => state.picks);
  const about = useDraft((state) => state.about);
  const locked = useDraft((state) => state.stage !== "draft");
  const home = homeOn(envId);
  const add = {
    envId,
    has: (source: RepoSource) => drafts.some((draft) => isFrom(draft, source)),
    chosen: (source: RepoSource) => picks.some((one) => isSame(one, source)),
    onGo: () => act?.go?.(),
  };
  const back = () => showPage(null);
  if (page === "repository")
    return (
      <FromRepository {...add} onToggle={(source) => pick(source, false)} onLook={() => say(null)} onAdd={async ({ url }) => (await putIn(withLink(picks, url!)), false)} onDone={back}>
        {({ at, title, back: came, onBack, children }) => (
          <StepStage of={at} back={came}>
            <Question words={title ?? "Which repository?"} onBack={onBack ?? back}>
              <Look>{children}</Look>
            </Question>
          </StepStage>
        )}
      </FromRepository>
    );
  if (page === "folders")
    return (
      <Question words={envId === LOCAL ? "Which folder?" : `Which folder on ${machineName(envId)}?`} onBack={back}>
        <Look>
          <BrowseFolders {...add} onToggle={(source) => pick(source, true)} onLook={letGo} />
        </Look>
      </Question>
    );
  return (
    <Question words="What should agents know about?">
      {/* Over what grows as something is added, so it stays where it is. */}
      <div className="mb-5">
        <FormField name="Description">
          <TextField className="max-h-46 min-h-18 [scrollbar-width:none]" placeholder={ABOUT} value={about} readOnly={locked} onChange={(event) => typeAbout(event.target.value)} />
        </FormField>
      </div>
      <MachinePicks disabled={locked} />
      <Sources
        disabled={locked}
        ways={[
          { name: folderWords(envId), art: <FolderArt size={56} />, go: () => void chooseFolders() },
          { name: REPOSITORY, art: <RepoArt />, still: true, go: () => showPage("repository") },
        ]}
      />
      {drafts.length > 0 && (
        <div className="mt-2.5">
          <FolderList
            disabled={locked}
            folders={drafts.map((draft) => {
              const { url, path } = draft.source;
              return { id: idOf(draft), git: isOnDisk(draft) ? null : markOf(url ?? ""), name: titleOf(draft), place: url ? (gitOf(url) ? addressOf(url).replace(/^[^/]+\//, "") : addressOf(url)) : tidyPath(path ?? "", home) };
            })}
            onRemove={(id) => removeDraft(drafts.find((draft) => idOf(draft) === id)!)}
          />
        </div>
      )}
    </Question>
  );
}
