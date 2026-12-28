import { holdsHome } from "../../../lib/folders";
import { addressOf, isFrom } from "../../../lib/newWorkspace";
import type { RepoSource } from "../../../lib/protocol";
import { homeOn } from "../../../state/machines";
import { folderHere, useBrowse } from "../pages/browse";
import { useInside } from "../pages/inside";
import { useRepositories } from "../pages/repositories";
import { putIn, useDraft } from "./draft";

/** What a page to add from is for: said and done at the foot of the dialog. */
export type PageAct = {
  words: string;
  /** All of what it is about, where its words may be cut. */
  title: string | undefined;
  /** Null: there is nothing to do it with. */
  go: (() => void) | null;
  /** Something else on the page comes first. */
  second: boolean;
};

const lastOf = (path: string) => path.split("/").filter(Boolean).at(-1) ?? path;

/** Null: that page has a way on of its own, or none is open. */
export function usePageAct(envId: string): PageAct | null {
  const page = useDraft((state) => state.page);
  const folders = useFolderAct(envId);
  const repositories = useRepositoryAct(envId);
  return page === "folders" ? folders : page === "repository" ? repositories : null;
}

/** The folder that is picked, or else the one it is in. */
function useFolderAct(envId: string): PageAct {
  const picks = useDraft((state) => state.picks);
  const drafts = useDraft((state) => state.drafts);
  const home = homeOn(envId);
  const { here, known } = folderHere(useBrowse(), envId, home);
  const path = picks[0]?.path ?? here;
  const act = { title: undefined, second: false };
  if (!known || !path.startsWith("/") || holdsHome(path, home)) return { ...act, words: "Link", go: null };
  if (drafts.some((draft) => isFrom(draft, { path }))) return { ...act, words: "Linked", go: null };
  return { ...act, words: `Link ${lastOf(path)}`, title: path, go: () => void putIn([{ path }]) };
}

function useRepositoryAct(envId: string): PageAct | null {
  const picks = useDraft((state) => state.picks);
  const drafts = useDraft((state) => state.drafts);
  const inside = useInside((state) => state.path.length > 0);
  const { link, unlinked, connecting, waits } = useRepositories(envId);
  const linked = link !== null && drafts.some((draft) => isFrom(draft, { url: link }));
  const all: RepoSource[] = link && !linked ? withLink(picks, link) : picks;
  if (inside || waits || (all.length === 0 && (unlinked || connecting))) return null;
  // The name of a link is another with each letter that is typed.
  const words = all.length > 1 ? `Add ${all.length} repositories` : all.length === 0 ? "Add" : link ? "Add link" : `Add ${lastOf(addressOf(all[0]!.url!))}`;
  return { words, title: all.length === 1 ? addressOf(all[0]!.url!) : undefined, go: all.length > 0 ? () => void putIn(all) : null, second: unlinked || connecting };
}

/** What was chosen, and the link that is typed over it. */
export const withLink = (picks: RepoSource[], url: string): RepoSource[] => (picks.some((one) => one.url && isFrom({ source: one, found: { name: "", key: null, origin: "" } }, { url })) ? picks : [...picks, { url }]);
