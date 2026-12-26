import type { HeldBack, OpenTabRequest, PagePrompt, PromptAnswer } from "../lib/browser/bridge";
import { browserHost } from "../lib/host";
import { keyboardLayout, onKeyboardLayoutChange } from "../lib/keyboardLayout";
import { hearDownload } from "./browserDownloads";
import { isDriven } from "./browserHolds";
import { load, startLoaded, useLoaded } from "./browserLoaded";
import { startBrowserMachines } from "./browserMachines";
import { whereIs } from "./browserControls";
import { liveOf, openBrowser, setLive, useLive, usePages } from "./browserPages";
import { startSites } from "./browserSites";
import { startSweep } from "./browserSweep";
import { browserTab, type Tab } from "./tabs";
import { openBehind } from "./tabsBehind";

/** Whose page main means. */
export const pageOf = (contents: number): string | undefined => Object.entries(useLive.getState()).find(([, page]) => page.contents === contents)?.[0];

function hearPrompt(prompt: PagePrompt) {
  const id = pageOf(prompt.webContentsId);
  if (id) setLive(id, { prompts: [...useLive.getState()[id]!.prompts, prompt] });
}

function dropPrompt(promptId: string) {
  for (const [id, { prompts }] of Object.entries(useLive.getState()))
    if (prompts.some((prompt) => prompt.id === promptId)) setLive(id, { prompts: prompts.filter((prompt) => prompt.id !== promptId) });
}

export function answerPrompt(promptId: string, answer: PromptAnswer) {
  dropPrompt(promptId);
  browserHost()?.answer(promptId, answer);
}

/** A page asked for another: its tab goes beside, and is gone to unless the person asked for it behind, is not looking at that page, or it is an agent who uses it. */
function openFrom({ url, background, openerId, incognito }: OpenTabRequest) {
  const from = pageOf(openerId);
  const at = from && whereIs(from);
  if (!at) return;
  const behind = background || isDriven(from) || !useLoaded.getState().places[from]?.shown;
  const put = (tab: Tab) => openBehind(at.workspaceId, tab, browserTab(from).key);
  const id = openBrowser(at.workspaceId, { url, side: at.side, envId: usePages.getState()[from]?.envId, private: incognito, ...(behind && { put }) });
  if (behind) load(id);
}

/** More would not be read. */
const HELD_BACK = 20;
function hearHeldBack({ openerId, url }: HeldBack) {
  const id = pageOf(openerId);
  const urls = id && useLive.getState()[id]!.heldBack;
  if (urls && URL.canParse(url) && !urls.includes(url) && urls.length < HELD_BACK) setLive(id, { heldBack: [...urls, url] });
}

/** Opens a tab that was held back, for who asks for it. */
export function openHeldBack(id: string, url: string) {
  const at = whereIs(id);
  const page = usePages.getState()[id];
  if (!at) return;
  setLive(id, { heldBack: liveOf(useLive.getState(), id).heldBack.filter((one) => one !== url) });
  openBrowser(at.workspaceId, { url, side: at.side, envId: page?.envId, private: page?.private });
}

let started = false;
/** From when the window first shows a page: what main says of the pages, and which are loaded. */
export function startBrowser() {
  const host = browserHost();
  if (!host || started) return;
  started = true;
  startSweep();
  startBrowserMachines();
  startSites();
  host.onDownload(hearDownload);
  host.onPrompt(hearPrompt);
  host.onPromptGone(dropPrompt);
  host.onResponsive(({ webContentsId, hung }) => {
    const id = pageOf(webContentsId);
    if (id) setLive(id, { hung });
  });
  host.onOpenTab(openFrom);
  host.onHeldBack?.(hearHeldBack);
  // What each key types here: main tells the window's own from a page's.
  const sayLayout = () => {
    const layout = keyboardLayout();
    if (layout) host.setKeyboardLayout(layout);
  };
  onKeyboardLayoutChange(sayLayout);
  sayLayout();
  void host
    .safeStart()
    .catch(() => false)
    .then(startLoaded);
}
