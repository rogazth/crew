import { FORM_TYPED, LEAVE_AGAIN } from "./bridge";

/**
 * The slice of Electron's <webview> element the browser uses. The renderer build
 * has no Electron types, so it is spelled out here.
 */
type WebviewElement = HTMLElement & {
  getWebContentsId(): number;
  canGoBack(): boolean;
  canGoForward(): boolean;
  getTitle(): string;
  getURL(): string;
  isLoadingMainFrame(): boolean;
  goBack(): void;
  goForward(): void;
  goToIndex(index: number): void;
  reload(): void;
  reloadIgnoringCache(): void;
  stop(): void;
  loadURL(url: string): Promise<void>;
  findInPage(text: string, options?: { forward?: boolean; findNext?: boolean }): number;
  stopFindInPage(action: "clearSelection" | "keepSelection" | "activateSelection"): void;
  getZoomFactor(): number;
  setZoomFactor(factor: number): void;
};

/** `at`: which of the `count` is the one on screen, from 1. */
export type FindResult = { at: number; count: number };

export type LoadFailure = {
  errorCode: number;
  errorDescription: string;
  validatedURL: string;
  isMainFrame: boolean;
};

export type GuestEvents = {
  attach(webContentsId: number): void;
  /** A main-frame navigation committed. `inPage` is a pushState or a fragment change. */
  navigate(url: string, inPage: boolean): void;
  /** A main-frame navigation started for real (not in place): the old page's error may go. */
  start(url: string): void;
  loading(loading: boolean): void;
  title(title: string): void;
  /** Where the page says its icons are. Said again only when they are not the ones of the page before, whatever site that was. */
  icons(urls: string[]): void;
  fail(failure: LoadFailure): void;
  /** The page's process died, or the guest went away while its element was still in the document. */
  gone(): void;
  devtools(open: boolean): void;
  playing(playing: boolean): void;
  /** The person typed into a form field of the page's current document. Once per document. */
  typed(): void;
  /** They said to leave a page that had held them, on the way to where the window had sent it: it is to be sent again. */
  leaveAgain(): void;
  focus(): void;
  found(result: FindResult): void;
};

export type Guest = {
  element: HTMLElement;
  webContentsId(): number | null;
  navigate(url: string): void;
  back(): void;
  forward(): void;
  /** To an entry of its back and forward list. */
  goTo(index: number): void;
  reload(): void;
  hardReload(): void;
  stop(): void;
  canGoBack(): boolean;
  canGoForward(): boolean;
  /** `next` walks the current matches; without it the search starts over. */
  find(text: string, next?: { forward: boolean }): void;
  stopFind(): void;
  zoom(): number;
  setZoom(factor: number): void;
  focus(): void;
  /** The person pressed in it. The first time, a press gives it the focus and not the keys, unless the window had given it both. */
  pressed(): void;
  /** Hands focus back to the window; a hidden guest that keeps it makes macOS activate another app. */
  release(): void;
  destroy(): void;
};

/**
 * Builds the <webview> outside React and never moves it: removing or
 * reparenting the element destroys the page with its forms, scroll and
 * history. Listeners go on before `src`, so a fast failure (a dev server that
 * is down) is not missed.
 */
export function createGuest(container: HTMLElement, src: string, partition: string, on: GuestEvents): Guest {
  const view = document.createElement("webview") as WebviewElement;
  view.setAttribute("partition", partition);
  view.setAttribute("allowpopups", "");
  // Without an explicit flex display the guest keeps its 150px default height.
  view.style.cssText = "display:flex;position:absolute;inset:0;width:100%;height:100%;border:0;outline:none";

  let id: number | null = null;
  let ready = false;
  let destroyed = false;
  /** The window has given it the keys once. */
  let given = false;
  let announced = "";
  const setTitle = (title: string) => {
    announced = title;
    on.title(title);
  };

  /** Every call into the guest throws before dom-ready and after its process dies. */
  const safely = <T>(fn: () => T, fallback: T): T => {
    if (destroyed) return fallback;
    try {
      return fn();
    } catch {
      return fallback;
    }
  };

  type AnyEvent = Event & Record<string, unknown>;
  const listen = (name: string, handler: (event: AnyEvent) => void) =>
    view.addEventListener(name, (event) => handler(event as AnyEvent));

  /**
   * The id is not always readable yet when did-attach fires, and every call to
   * main (snapshot, DevTools, favicon ownership) needs it, so it is asked for
   * again until it answers.
   */
  const learnId = () => {
    if (id !== null) return id;
    id = safely(() => view.getWebContentsId(), null);
    if (id !== null) on.attach(id);
    return id;
  };

  listen("did-attach", learnId);
  listen("dom-ready", () => {
    ready = true;
    learnId();
  });
  // Only the page's own loads count, as in Chrome: a frame inside it that loads
  // again on its own (a captcha, an ad) would otherwise blink the tab each time.
  // A navigation that starts while a frame loads gets no did-start-loading of
  // its own, so it starts the spinner itself.
  let loading = false;
  const startLoading = () => {
    if (loading) return;
    loading = true;
    on.loading(true);
  };
  listen("did-start-navigation", (event) => {
    if (!event.isMainFrame || event.isInPlace) return;
    on.start(String(event.url));
    startLoading();
  });
  listen("did-navigate", (event) => on.navigate(String(event.url), false));
  listen("did-navigate-in-page", (event) => {
    if (event.isMainFrame) on.navigate(String(event.url), true);
  });
  listen("did-start-loading", () => {
    if (safely(() => view.isLoadingMainFrame(), true)) startLoading();
  });
  listen("did-stop-loading", () => {
    loading = false;
    on.loading(false);
    // A page restored from a saved stack comes back with its entry's title, and
    // Chromium announces no title that doesn't change, so it is read here.
    const title = safely(() => view.getTitle(), "");
    if (title && title !== announced && title !== safely(() => view.getURL(), "")) setTitle(title);
  });
  listen("page-title-updated", (event) => setTitle(String(event.title)));
  listen("page-favicon-updated", (event) => {
    if (Array.isArray(event.favicons)) on.icons(event.favicons.filter((url) => typeof url === "string"));
  });
  listen("did-fail-load", (event) =>
    on.fail({
      errorCode: Number(event.errorCode),
      errorDescription: String(event.errorDescription ?? ""),
      validatedURL: String(event.validatedURL ?? ""),
      isMainFrame: event.isMainFrame !== false,
    }),
  );
  listen("render-process-gone", () => on.gone());
  listen("destroyed", () => {
    // Also fires when the element is removed on purpose; only a guest dying in place is a crash.
    if (view.isConnected && !destroyed) on.gone();
  });
  listen("devtools-opened", () => on.devtools(true));
  listen("devtools-closed", () => on.devtools(false));
  listen("media-started-playing", () => on.playing(true));
  listen("media-paused", () => on.playing(false));
  // Only the guest preload's isolated world can send this; the page's own script has no ipcRenderer.
  listen("ipc-message", (event) => {
    if (event.channel === FORM_TYPED) on.typed();
    if (event.channel === LEAVE_AGAIN) on.leaveAgain();
  });
  listen("focus", () => on.focus());
  listen("found-in-page", (event) => {
    const { matches, activeMatchOrdinal = 0 } = (event.result ?? {}) as { matches?: number; activeMatchOrdinal?: number };
    if (matches !== undefined) on.found({ at: activeMatchOrdinal, count: matches });
  });

  view.setAttribute("src", src);
  container.appendChild(view);

  const release = () => {
    if (document.activeElement !== view) return;
    view.blur();
    window.focus();
  };

  return {
    element: view,
    webContentsId: learnId,
    navigate: (url) => {
      if (!ready) {
        view.setAttribute("src", url);
        return;
      }
      // Failures arrive as did-fail-load; the promise only repeats them.
      safely(() => void view.loadURL(url).catch(() => {}), undefined);
    },
    back: () => safely(() => view.goBack(), undefined),
    forward: () => safely(() => view.goForward(), undefined),
    goTo: (index) => safely(() => view.goToIndex(index), undefined),
    reload: () => safely(() => view.reload(), undefined),
    hardReload: () => safely(() => view.reloadIgnoringCache(), undefined),
    stop: () => safely(() => view.stop(), undefined),
    canGoBack: () => safely(() => view.canGoBack(), false),
    canGoForward: () => safely(() => view.canGoForward(), false),
    find: (text, next) =>
      safely(
        () =>
          // Electron's findNext means "start a new session", the opposite of what it reads like.
          void view.findInPage(text, next ? { forward: next.forward, findNext: false } : { findNext: true }),
        undefined,
      ),
    stopFind: () => safely(() => view.stopFindInPage("clearSelection"), undefined),
    zoom: () => safely(() => view.getZoomFactor(), 1),
    setZoom: (factor) => safely(() => view.setZoomFactor(factor), undefined),
    focus: () => {
      given = true;
      safely(() => view.focus(), undefined);
    },
    pressed: () => {
      if (given) return;
      given = true;
      view.blur();
      safely(() => view.focus(), undefined);
    },
    release,
    destroy: () => {
      if (destroyed) return;
      release();
      destroyed = true;
      view.remove();
    },
  };
}
