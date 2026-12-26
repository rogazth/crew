import { defineSetting } from "../settingsEngine/define";
/** Where a page's DevTools open: docked to a side of the page, or in a window of their own. */
export type DevToolsDock = "right" | "bottom" | "left" | "window";

export type BrowserPrefs = {
  /** Where a query typed into the address bar goes; `%s` is the encoded query. */
  searchTemplate: string;
  /** Web links in chats and terminals open as a page here instead of in the default browser. */
  openLinksInCrew: boolean;
  devtoolsDock: DevToolsDock;
  /** Docked DevTools' width beside the page and height below it, in CSS pixels. */
  devtoolsWidth: number;
  devtoolsHeight: number;
};

export const SEARCH_ENGINES = [
  { id: "google", label: "Google", template: "https://www.google.com/search?q=%s" },
  { id: "duckduckgo", label: "DuckDuckGo", template: "https://duckduckgo.com/?q=%s" },
  { id: "bing", label: "Bing", template: "https://www.bing.com/search?q=%s" },
  { id: "brave", label: "Brave Search", template: "https://search.brave.com/search?q=%s" },
  { id: "kagi", label: "Kagi", template: "https://kagi.com/search?q=%s" },
] as const;

export const DEVTOOLS_DOCKS: readonly DevToolsDock[] = ["bottom", "right", "left", "window"];

/** The least docked DevTools shrink to, and the least of the page they leave. */
export const DEVTOOLS_MIN = 200;

export const DEFAULT_BROWSER_PREFS: BrowserPrefs = {
  searchTemplate: SEARCH_ENGINES[0].template,
  openLinksInCrew: false,
  devtoolsDock: "bottom",
  devtoolsWidth: 480,
  devtoolsHeight: 320,
};

const size = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) && value >= DEVTOOLS_MIN ? Math.round(value) : fallback;

/** Anything unknown falls back field by field, so a bad value never takes the browser down. */
export function parseBrowserPrefs(raw: string | null): BrowserPrefs {
  if (!raw) return DEFAULT_BROWSER_PREFS;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return DEFAULT_BROWSER_PREFS;
    const { searchTemplate, openLinksInCrew, devtoolsDock, devtoolsWidth, devtoolsHeight } = parsed as Partial<
      Record<keyof BrowserPrefs, unknown>
    >;
    return {
      searchTemplate: SEARCH_ENGINES.some((engine) => engine.template === searchTemplate)
        ? (searchTemplate as string)
        : DEFAULT_BROWSER_PREFS.searchTemplate,
      openLinksInCrew:
        typeof openLinksInCrew === "boolean" ? openLinksInCrew : DEFAULT_BROWSER_PREFS.openLinksInCrew,
      devtoolsDock: DEVTOOLS_DOCKS.includes(devtoolsDock as DevToolsDock)
        ? (devtoolsDock as DevToolsDock)
        : DEFAULT_BROWSER_PREFS.devtoolsDock,
      devtoolsWidth: size(devtoolsWidth, DEFAULT_BROWSER_PREFS.devtoolsWidth),
      devtoolsHeight: size(devtoolsHeight, DEFAULT_BROWSER_PREFS.devtoolsHeight),
    };
  } catch {
    return DEFAULT_BROWSER_PREFS;
  }
}

export const browserPrefsSetting = defineSetting<BrowserPrefs>({
  key: "browser:prefs",
  scope: "global",
  fallback: DEFAULT_BROWSER_PREFS,
  parse: parseBrowserPrefs,
  format: JSON.stringify,
});
