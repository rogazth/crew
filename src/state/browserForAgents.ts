import { create } from "zustand";
import { browserHost } from "../lib/host";
import { defineSetting } from "../lib/settingsEngine/define";
import { keptSetting } from "./keptSetting";

/** Whether agents may use the browser of a window where nobody has said. */
const UNSAID = false;
const KEY = "crew:browserForAgents";

/** What crewd does as an agent asks for the person's browser. Main asks for itself, also with `always`. */
type UserAccess = "ask" | "always" | "never";
const access = keptSetting(
  defineSetting<UserAccess>({
    key: "browser.user_access",
    scope: "global",
    fallback: "ask",
    parse: (raw) => (raw === "always" || raw === "never" ? raw : "ask"),
    format: (value) => value,
  }),
);

const kept = () => globalThis.localStorage?.getItem(KEY);
const useChosen = create<{ on: boolean }>()(() => ({ on: kept() === "on" || (kept() !== "off" && UNSAID) }));

/** Whether agents, on this machine and on every one the window is linked to, may use this window's browser. */
export function useBrowserForAgents(): boolean {
  const on = useChosen((chosen) => chosen.on);
  return access.useValue() !== "never" && on;
}

let running = false;
function settle() {
  const on = useChosen.getState().on && access.now() !== "never";
  if (on === running) return;
  running = on;
  if (on) void import("./browserAgents").then(({ startBrowserAgents }) => startBrowserAgents());
  // Main stops all of them, wherever they are, as this page of the window goes.
  else location.reload();
}

/** The person lets agents use the browser, or stops them. */
export async function letAgentsBrowse(on: boolean) {
  localStorage.setItem(KEY, on ? "on" : "off");
  useChosen.setState({ on });
  // An agent that asks hears from its crewd that it may not, and not that there is no window.
  await access.change((said) => (on ? (said === "never" ? "ask" : said) : "never"));
  settle();
}

/**
 * While they may not, none of the code of it is loaded, main dials no crewd, and none is asked or told anything of the browser.
 * It is this window's to say, and `never`, which every window hears, is over it.
 */
export function startBrowserForAgents() {
  if (!browserHost()) return;
  access.watch(settle);
  void access.ready().then(settle);
}
