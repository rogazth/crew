import { create } from "zustand";
import { persist } from "./persist";
import type { PagePrompt } from "../lib/browser/bridge";
import type { LoadError } from "../lib/browser/loadError";
import { browserTab, openTab, type Tab, type TabSide } from "./tabs";

/** A page's tab as it is kept: enough to draw it, and to bring its page back. */
export type SavedPage = {
  /** Empty until it goes somewhere. */
  url: string;
  title: string;
  /** Where its icons are, as it says: the first that can be had is drawn. */
  icons?: string[];
  /** The machine it is on, when it was opened for one: its `localhost` is there. Else it is the workspace's usual one. */
  envId?: string;
  private?: true;
};

/** The pages of the browser's tabs by id, those of the closed tabs that can come back too. */
export const usePages = create<Record<string, SavedPage>>()(
  persist((): Record<string, SavedPage> => ({}), {
    name: "crew:pages",
    version: 2,
    // The first kept one icon.
    migrate: (pages) => Object.fromEntries(Object.entries(pages as Record<string, SavedPage & { icon?: string }>).map(([id, { icon, ...page }]) => [id, { ...page, ...(icon && { icons: [icon] }) }])),
    partialize: (pages) => Object.fromEntries(Object.entries(pages).filter(([, page]) => !page.private)),
  }),
);

/** What a page that is loaded is doing. */
export type LivePage = {
  /** Where it is, once it got there. */
  url: string | null;
  /** Where it was sent, until it gets there or stops. */
  going: string | null;
  loading: boolean;
  back: boolean;
  forward: boolean;
  error: LoadError | null;
  crashed: boolean;
  /** It stopped answering. It may still come back. */
  hung: boolean;
  zoom: number;
  /** What main calls it. */
  contents: number | null;
  /** What it waits on the person for, the oldest first. */
  prompts: readonly PagePrompt[];
  /** What it opened with nobody pressing anything in it, and main did not let. */
  heldBack: readonly string[];
  /** Which of the pages built for this tab it is: one that died is thrown away for another. */
  run: number;
};

export const STILL: LivePage = { url: null, going: null, loading: false, back: false, forward: false, error: null, crashed: false, hung: false, zoom: 1, contents: null, prompts: [], heldBack: [], run: 0 };

export const useLive = create<Record<string, LivePage>>()(() => ({}));
export const liveOf = (state: Record<string, LivePage>, id: string): LivePage => state[id] ?? STILL;

const same = <T extends object>(held: T, changes: Partial<T>) => (Object.keys(changes) as (keyof T)[]).every((key) => held[key] === changes[key]);

export function setLive(id: string, changes: Partial<LivePage>) {
  useLive.setState((state) => {
    const page = liveOf(state, id);
    return same(page, changes) ? state : { [id]: { ...page, ...changes } };
  });
}

export function savePage(id: string, changes: Partial<SavedPage>) {
  usePages.setState((pages) => {
    const page = pages[id];
    return !page || same(page, changes) ? pages : { [id]: { ...page, ...changes } };
  });
}

type Opening = {
  /** For one an agent opens, which has already named it. */
  id?: string;
  url?: string;
  side?: TabSide | undefined;
  /** The machine its `localhost` is on. */
  envId?: string | undefined;
  private?: boolean | undefined;
  /** How its tab goes in: gone to, unless it is said. */
  put?: (tab: Tab) => void;
};

/** Opens a page in a tab of its own. With no address it waits for one. The page's id. */
export function openBrowser(workspaceId: string, { id = crypto.randomUUID(), url = "", side = "right", envId, private: secret, put = (tab) => openTab(workspaceId, tab, side) }: Opening = {}): string {
  usePages.setState({ [id]: { url, title: "", ...(envId && { envId }), ...(secret && { private: true }) } });
  put(browserTab(id, secret));
  return id;
}
