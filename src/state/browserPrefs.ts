import { useEffect } from "react";
import { browserPrefsSetting, type BrowserPrefs } from "../lib/browser/prefs";
import { keptSetting } from "./keptSetting";

const prefs = keptSetting(browserPrefsSetting);

export const readBrowserPrefs = () => void prefs.ready();

export function useBrowserPrefs(): BrowserPrefs {
  useEffect(readBrowserPrefs, []);
  return prefs.useValue();
}

export const chooseBrowserPrefs = (chosen: Partial<BrowserPrefs>) => void prefs.change((held) => ({ ...held, ...chosen }));

/** Where what is not an address is looked for. */
export const useSearchTemplate = (): string => useBrowserPrefs().searchTemplate;

/** Whether an address that was pressed is for the browser the person has as the computer's own. */
export const linksGoOut = (): boolean => !prefs.now().openLinksInCrew;
