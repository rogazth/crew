import { useEffect } from "react";
import { browserPrefsSetting } from "../lib/browser/prefs";
import { keptSetting } from "./keptSetting";

const prefs = keptSetting(browserPrefsSetting);

/** Where what is not an address is looked for. */
export function useSearchTemplate(): string {
  useEffect(() => void prefs.ready(), []);
  return prefs.useValue().searchTemplate;
}
