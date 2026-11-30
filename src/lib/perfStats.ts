// Perf suite only (scripts/perf): loaded when the build was made with VITE_CREW_PERF=1.
// Exposes what the window holds that no browser counter shows, so growth over a long
// run can be told from a leak in the runtime's own maps.
import { listenerStats } from "./client/registry";
import { threadStats } from "./transcript";

(window as unknown as { __crewPerf: unknown }).__crewPerf = {
  stats: () => ({ ...threadStats(), daemonListeners: listenerStats() }),
};
