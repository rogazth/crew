import { browserHost } from "../lib/host";

/**
 * Whether agents, on this machine and on every one the window is linked to, may use this window's browser. It is this window's alone, and off
 * until the person turns it on:
 *
 *     localStorage.setItem("crew:browserForAgents", "on")
 *
 * and opens the window again. Nothing else reads it. While it is off none of the code below is loaded, main dials no crewd, and none is asked or told
 * anything of the browser.
 */
export function startBrowserForAgents() {
  if (browserHost() && localStorage.getItem("crew:browserForAgents") === "on") void import("./browserAgents").then(({ startBrowserAgents }) => startBrowserAgents());
}
