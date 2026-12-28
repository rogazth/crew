import { expect, it, vi } from "vitest";

const machine = vi.hoisted(() => ({ asks: [] as string[], tell: (_payload: unknown, _envId: string) => {}, look: () => {}, answers: "yes" }));
vi.mock("../lib/client", () => ({
  client: {
    request: async (_method: string, _params: object, envId: string) => (machine.asks.push(envId), { readings: [], tokens: [] }),
    on: (_event: string, tell: typeof machine.tell) => void (machine.tell = tell),
  },
}));
vi.mock("../lib/client/registry", () => ({ envsOf: () => ["here"], subscribeLinks: (look: () => void) => void (machine.look = look) }));
vi.mock("../lib/pretend", () => ({ PRETENDS: false }));
vi.mock("./machineAnswers", () => ({ machineAnswers: () => machine.answers }));

it("asks a machine once however many watch, hears its changes, and asks again when it comes back", async () => {
  const { usePlans, watchPlans } = await import("./plans");
  const stop = watchPlans("a");
  watchPlans("a")();
  stop();
  watchPlans("a");
  expect(machine.asks).toEqual(["here"]);
  await Promise.resolve();
  machine.tell({ readings: [{ provider: "claude" }], tokens: [] }, "here");
  expect(usePlans.getState().here).toEqual([{ provider: "claude" }]);
  machine.answers = "no";
  machine.look();
  machine.answers = "yes";
  machine.look();
  expect(machine.asks).toEqual(["here", "here"]);
});
