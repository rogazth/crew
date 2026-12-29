import { create } from "zustand";
import { browserHost } from "../lib/host";
import { defineSetting } from "../lib/settingsEngine/define";
import { keptSetting } from "./keptSetting";

/** Whether agents may use the browser of a window where nobody has said. */
const UNSAID = true;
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

function choose(on: boolean) {
  localStorage.setItem(KEY, on ? "on" : "off");
  useChosen.setState({ on });
}

let agents: typeof import("./browserAgents") | undefined;
/** What main was last told. */
let told: boolean | undefined;
async function settle() {
  const on = useChosen.getState().on && access.now() !== "never";
  if (on === told) return;
  told = on;
  if (!on) return agents ? agents.stopBrowserAgents() : browserHost()!.unready();
  agents ??= await import("./browserAgents");
  if (!told || (await agents.startBrowserAgents()) || !told) return;
  // Main did not see the person press: something else turned them on, and they stay off here until the person does.
  choose(false);
  return settle();
}

/** The person lets agents use the browser, or stops them. */
export async function letAgentsBrowse(on: boolean) {
  choose(on);
  // Every window hears it, and so does crewd, which then lets no agent in.
  const kept = access.change((said) => (on ? (said === "never" ? "ask" : said) : "never"));
  // Main hears it at once, while the press is fresh.
  void settle();
  await kept;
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
