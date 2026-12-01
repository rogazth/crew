// Perf suite only (scripts/perf): loaded when the build was made with VITE_CREW_PERF=1.
// Exposes what the window holds that no browser counter shows, so growth over a long
// run can be told from a leak in the runtime's own maps.
import { listenerStats } from "./client/registry";
import { apply, threadStats } from "./transcript";
import type { HarnessEvent } from "./blocks";

(window as unknown as { __crewPerf: unknown }).__crewPerf = {
  stats: () => ({ ...threadStats(), daemonListeners: listenerStats() }),
  /** `turns` finished turns, each a question, one subagent call with its report, and an answer: the thread of a lead with many agents. */
  agentTurns: (id: string, turns: number) => {
    const now = Date.now();
    for (let i = 0; i < turns; i += 1) {
      const call = `perf-agent-${now}-${i}`;
      const events: HarnessEvent[] = [
        { type: "user.message", text: `look into part ${i}` },
        { type: "tool.started", callId: call, name: "Agent", title: "Explore", detail: { kind: "agent", description: `part ${i}`, agentType: "Explore" } },
        { type: "tool.updated", callId: call, status: "completed", detail: { kind: "agent", description: `part ${i}`, agentType: "Explore", output: `Part ${i} reads fine.` } },
        { type: "subagent.updated", callId: call, state: "done" },
        { type: "message.delta", text: `Part ${i} is covered.` },
        { type: "message.completed" },
        { type: "turn.completed", usage: { durationMs: 4000 } },
      ];
      for (const event of events) apply(id, event);
    }
  },
};
