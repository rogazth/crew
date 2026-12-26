import { partitionFor, RESTORE_PREFIX } from "../../lib/browser/bridge";
import { FILES_PARTITION } from "../../lib/browser/files";
import { classifyLoadFailure } from "../../lib/browser/loadError";
import { isPlainLoopback, onMachine } from "../../lib/browser/machines";
import { openingSrc } from "../../lib/browser/opening";
import { filePathOf, isWebUrl, sameDocument } from "../../lib/browser/url";
import { createGuest, type Guest } from "../../lib/browser/webview";
import { stepZoom } from "../../lib/browser/zoom";
import { browserHost } from "../../lib/host";
import { cleanTitle } from "../../lib/terminalText";
import { holdControls, whereIs } from "../../state/browserControls";
import { answerPrompt } from "../../state/browserEvents";
import { serveFile, type ServedFile } from "../../state/browserFiles";
import { nameVisit, savedStack, saveStack, visit } from "../../state/browserHistory";
import { askAgain } from "../../state/browserIcons";
import { pin, type Reason } from "../../state/browserLoaded";
import { envOfPage, whenNamed } from "../../state/browserMachines";
import { liveOf, savePage, setLive, useLive, usePages } from "../../state/browserPages";
import { goToSide } from "../../state/tabs";
import { endFind, findFrom, useFinds } from "./finding";

/** The way back is saved this long after the last page. */
const STACK_MS = 2000;
/** What was saved has this long to come: past it, the page loads without its way back. */
const RESTORE_MS = 3000;

/** What is kept of a page's icons with its tab: how many, and how long each may be, as one can be written in the page itself. */
const ICONS = 4;
const ICON_LENGTH = 16_000;

/** The ways back that are being saved as their pages go: one that comes back at once waits for its own. */
const saving = new Map<string, Promise<void>>();

/** A `localhost` that may be another machine's: which one has to be known before it is asked for. */
const isLocal = (url: string) => URL.canParse(url) && isPlainLoopback(new URL(url).hostname);

const fallback = (url: string) => (isWebUrl(url) ? url : "about:blank");

/** What a page that comes back is loaded from: main puts its way back together, and its scroll with it. A new one has only its address. */
async function comeBack(id: string, url: string, machine: string | null): Promise<string> {
  const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), RESTORE_MS));
  const saved = await Promise.race([saving.get(id)?.then(() => savedStack(id)) ?? savedStack(id), late]);
  if (!saved) return fallback(url);
  const token = crypto.randomUUID();
  const ready = await browserHost()!.prepareRestore(token, saved.entriesJson, saved.activeIndex, machine).catch(() => false);
  return ready ? `${RESTORE_PREFIX}${token}` : fallback(url);
}

/** Loads a tab's page in `box`, and keeps what the window knows of it. The answer ends it. */
export function runPage(id: string, box: HTMLElement): () => void {
  const host = browserHost()!;
  const { workspaceId } = whereIs(id) ?? { workspaceId: "" };
  const { url: address, private: secret = false, envId } = usePages.getState()[id]!;
  const live = () => liveOf(useLive.getState(), id);
  const { run } = live();
  const say = (changes: Parameters<typeof setLive>[1]) => setLive(id, changes);

  let guest: Guest | null = null;
  /** The file it shows, when it is one. The web and the files of a computer never share a guest, nor what it keeps. */
  let file: ServedFile | null = null;
  let ended = false;
  let machine: string | null = null;
  const named = whenNamed(envOfPage(workspaceId, envId)).then((alias) => {
    machine = alias;
    const contents = guest?.webContentsId();
    if (contents != null) host.reportMachine?.(contents, alias);
  });
  /** An address as it is asked for here. */
  const placed = async (url: string) => {
    if (isLocal(url)) await named;
    return onMachine(url, machine);
  };
  let stackTimer: ReturnType<typeof setTimeout> | undefined;
  /** The page that was last counted as gone to. */
  let visited = "";
  /** One that comes back is not gone to again. */
  let restoring = false;
  let retried = false;
  /** What the window last sent it to do, for when it held the person and they said to go. */
  let last: (() => void) | null = null;
  const held = new Set<Reason>();

  const keep = (reason: Reason, on: boolean) => {
    if (on) held.add(reason);
    else held.delete(reason);
    pin(id, reason, on);
  };
  const saveWay = async () => {
    clearTimeout(stackTimer);
    stackTimer = undefined;
    const contents = guest?.webContentsId();
    if (secret || file || contents == null) return;
    const stack = await host.snapshot(contents).catch(() => null);
    if (stack) await saveStack(id, JSON.stringify(stack.entries), stack.index);
  };
  const saveWaySoon = () => {
    clearTimeout(stackTimer);
    stackTimer = setTimeout(() => void saveWay(), STACK_MS);
  };
  /** Tells the page to go somewhere. One that waits on an answer of its own is stopped: it is let go of that first. */
  const go = (act: () => void) => {
    for (const prompt of live().prompts) if (prompt.kind === "dialog" || prompt.kind === "leave") answerPrompt(prompt.id, null);
    last = act;
    act();
  };

  // An address typed before the page is there is where it starts.
  let typed: string | null = null;
  let onTyped: () => void = () => {};
  const wasTyped = new Promise<null>((resolve) => (onTyped = () => resolve(null)));
  let wantsKeys = false;

  const navigate = (url: string) => {
    if (file || filePathOf(url)) {
      savePage(id, { url, title: "", icons: [] });
      return say({ error: null, going: url, run: live().run + 1 });
    }
    say({ error: null, going: url });
    if (!guest) {
      typed = url;
      onTyped();
    } else go(() => void placed(url).then((to) => guest?.navigate(to)));
    controls.focus();
  };
  const again = (past: boolean) => {
    const { error, crashed } = live();
    if (crashed) return restart();
    // After one that failed, Chromium would only load its own page of errors again.
    if (error) return navigate(error.url);
    go(() => (past ? guest?.hardReload() : guest?.reload()));
  };
  const restart = () => say({ crashed: false, hung: false, error: null, run: live().run + 1 });
  const controls = {
    navigate,
    back: () => go(() => guest?.back()),
    forward: () => go(() => guest?.forward()),
    goTo: (index: number) => go(() => guest?.goTo(index)),
    reload: () => again(false),
    hardReload: () => again(true),
    stop: () => guest?.stop(),
    find: () => findFrom(id),
    look: (text: string, next?: { forward: boolean }) => (text ? guest?.find(text, next) : guest?.stopFind()),
    zoom: (by: -1 | 0 | 1) => {
      const zoom = stepZoom(live().zoom, by);
      guest?.setZoom(zoom);
      say({ zoom });
    },
    print: () => {
      const contents = guest?.webContentsId();
      if (contents != null) void host.print(contents).catch(() => {});
    },
    pressed: () => guest?.pressed(),
    devtools: () => {
      const contents = guest?.webContentsId();
      if (contents != null) void host.toggleDevTools(contents).catch(() => {});
    },
    focus: () => {
      if (guest) guest.focus();
      else wantsKeys = true;
    },
  };

  const start = async () => {
    // Sent somewhere while it was not loaded: that comes before the way it had.
    typed = live().going;
    if (typed) onTyped();
    const path = filePathOf(typed ?? address);
    say({ going: typed ?? (path || isWebUrl(address) ? address : null), loading: true, error: null, crashed: false });
    if (path) return startFile(path);
    const from = placed(address).then((url) => (secret ? fallback(url) : comeBack(id, url, machine)));
    const got = await Promise.race([from, wasTyped]);
    const to = typed && (await placed(typed));
    if (!ended) build(openingSrc(got, to));
  };

  const startFile = async (path: string) => {
    const served = await serveFile(path, envOfPage(workspaceId, envId));
    if (ended) return;
    if ("code" in served) {
      savePage(id, { url: served.url });
      return say({ url: served.url, error: served, loading: false, going: null });
    }
    file = served;
    build({ src: served.src, restoring: false });
  };

  const ways = () => ({ back: guest?.canGoBack() ?? false, forward: guest?.canGoForward() ?? false });

  const build = (open: { src: string; restoring: boolean }) => {
    restoring = open.restoring;
    guest = createGuest(box, open.src, file ? FILES_PARTITION : partitionFor(secret), {
      attach: (contents) => {
        say({ contents, crashed: false, hung: false });
        // Agents are told of neither, so main need not know which tab they are.
        if (!secret && !file) host.reportGuest(`browser:${id}`, contents);
        host.reportMachine?.(contents, machine);
      },
      start: () => {
        say({ error: null });
        endFind(id);
      },
      navigate: (at, inPage) => {
        const url = file?.addressOf(at) ?? at;
        const { going } = live();
        // The page's own script may move it in place while it is on its way somewhere else.
        const arrived = !inPage || (going !== null && sameDocument(url, going));
        say({ url, crashed: false, zoom: guest?.zoom() ?? 1, ...ways(), ...(arrived && { going: null }), ...(!inPage && { heldBack: [] }) });
        if (!inPage) {
          last = null;
          // A new document has nothing of what was typed.
          keep("typed", false);
        }
        if (file) savePage(id, { url });
        if (!isWebUrl(url)) return;
        // Its icons stay as they are: Chromium says them only when they change.
        savePage(id, { url });
        if (!inPage) askAgain(url);
        saveWaySoon();
        if (inPage && sameDocument(url, visited)) return;
        visited = url;
        if (restoring) restoring = false;
        else if (!secret) void visit(url, workspaceId);
      },
      // One that ends without getting there leaves the page there was.
      loading: (loading) => say({ loading, ...ways(), ...(!loading && { going: null }) }),
      title: (said) => {
        const { url } = live();
        if (!url || !(file || isWebUrl(url))) return;
        const title = cleanTitle(said);
        savePage(id, { title });
        if (!secret && !file) void nameVisit(url, title);
      },
      icons: (urls) => savePage(id, { icons: urls.filter((url) => url.length <= ICON_LENGTH).slice(0, ICONS).map((url) => onMachine(url, machine)) }),
      fail: (failure) => {
        const error = classifyLoadFailure(failure, live().url ?? address);
        if (error) say({ error, loading: false, going: null });
      },
      gone: () => {
        say({ crashed: true, hung: false, loading: false, going: null });
        keep("typed", false);
        // A process that ends once usually comes back.
        if (retried) return;
        retried = true;
        guest?.reload();
      },
      devtools: (on) => keep("devtools", on),
      playing: (on) => keep("playing", on),
      typed: () => keep("typed", true),
      leaveAgain: () => last?.(),
      focus: () => {
        const at = whereIs(id);
        if (at) goToSide(at.side);
      },
      found: (found) => useFinds.setState((finds) => (finds[id] ? { [id]: { ...finds[id], ...found } } : finds)),
    });
    if (wantsKeys) guest.focus();
  };

  const release = holdControls(id, controls);
  void start();

  return () => {
    ended = true;
    release();
    if (stackTimer) {
      const saved = saveWay().finally(() => saving.get(id) === saved && saving.delete(id));
      saving.set(id, saved);
    }
    for (const reason of held) pin(id, reason, false);
    guest?.destroy();
    // One that gives way to another guest is on its way in that one.
    say({ contents: null, loading: false, hung: false, prompts: [], ...(live().run === run && { going: null }) });
  };
}
