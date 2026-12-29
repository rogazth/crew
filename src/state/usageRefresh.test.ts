import { afterEach, expect, it, vi } from "vitest";

const machine = vi.hoisted(() => ({ asks: [] as { params: object; envId: string }[], fail: false }));
vi.mock("../lib/client", () => ({
  client: {
    request: async (_method: string, params: object, envId: string) => {
      machine.asks.push({ params, envId });
      if (machine.fail) throw new Error("no");
      return { readings: [{ provider: "claude", windows: [], updatedAt: Date.now(), source: "api" }], tokens: [] };
    },
    on: () => {},
  },
}));
vi.mock("../lib/client/registry", () => ({ envsOf: () => ["here"], subscribeLinks: () => () => {} }));
vi.mock("../lib/pretend", () => ({ PRETENDS: false }));
vi.mock("./machineAnswers", () => ({ machineAnswers: () => "yes" }));

const { usePlans } = await import("./plans");
const { useProviderUse } = await import("./providerUse");
const { watchPopoverFresh, watchSettingsFresh } = await import("./usageRefresh");

const MINUTE = 60_000;
const reading = (updatedAt: number) => ({ provider: "claude", windows: [], updatedAt, source: "api" });
const pause = () => new Promise((done) => setTimeout(done, 30));
const stops: (() => void)[] = [];

afterEach(async () => {
  for (const stop of stops.splice(0)) stop();
  machine.asks = [];
  machine.fail = false;
  usePlans.setState({}, true);
  useProviderUse.setState({}, true);
  await pause();
});

it("asks once when the oldest reading is past five minutes, and not when it is newer", async () => {
  usePlans.setState({ here: [reading(Date.now() - 6 * MINUTE)] });
  stops.push(watchPopoverFresh("w"));
  await vi.waitFor(() => expect(machine.asks).toHaveLength(1));
  expect(machine.asks[0]).toEqual({ params: { refresh: true }, envId: "here" });
  await vi.waitFor(() => expect(usePlans.getState().here?.[0]?.updatedAt).toBeGreaterThan(Date.now() - MINUTE));
  usePlans.setState({ here: [reading(Date.now() - 6 * MINUTE)] });
  stops.push(watchPopoverFresh("w"));
  await pause();
  expect(machine.asks).toHaveLength(1);

  for (const stop of stops.splice(0)) stop();
  await pause();
  machine.asks = [];
  usePlans.setState({ here: [reading(Date.now() - 4 * MINUTE)] });
  stops.push(watchPopoverFresh("w"));
  await pause();
  expect(machine.asks).toEqual([]);
});

it("keeps the saved reading when the refresh fails, and settings asks the same way, still once", async () => {
  const old = reading(Date.now() - 6 * MINUTE);
  machine.fail = true;
  usePlans.setState({ here: [old] });
  stops.push(watchPopoverFresh("w"));
  await vi.waitFor(() => expect(machine.asks).toHaveLength(1));
  await pause();
  expect(usePlans.getState().here).toEqual([old]);

  for (const stop of stops.splice(0)) stop();
  await pause();
  machine.fail = false;
  machine.asks = [];
  useProviderUse.setState({ here: { readings: [old], tokens: [] }, acted: { readings: [reading(Date.now())], tokens: [] } });
  stops.push(watchSettingsFresh());
  await vi.waitFor(() => expect(machine.asks).toEqual([{ params: { refresh: true }, envId: "here" }]));
  await vi.waitFor(() => expect(useProviderUse.getState().here?.readings[0]?.updatedAt).toBeGreaterThan(Date.now() - MINUTE));
  stops.push(watchPopoverFresh("w"));
  await pause();
  expect(machine.asks).toHaveLength(1);
});
