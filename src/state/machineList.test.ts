import { expect, it, vi } from "vitest";
import type { MachineNow } from "./machineList";

vi.mock("../lib/client/registry", () => ({ LOCAL: "local", envsOf: () => [], getLinks: () => [], isOnMachine: () => false, linkOf: () => null, subscribeLinks: () => () => {} }));
vi.mock("./connectors", () => ({ findKeeper: () => new Promise(() => {}), keeperOf: () => "local" }));
vi.mock("./machines", () => ({ isHere: () => Promise.resolve(true), machineName: (id: string) => id }));
vi.mock("./looks", () => ({ useLooks: () => null }));
vi.mock("./workspaces", () => ({ useWorkspaces: () => [] }));

const { inOrder } = await import("./machineList");
const one = (name: string, standing: MachineNow["standing"], local = false) => ({ id: name, name, standing, local }) as MachineNow;
const names = (...machines: MachineNow[]) => inOrder(machines).map(({ name }) => name);

it("has this one first, the others by name, and after them those that are off", () => {
  expect(names(one("studio", "off"), one("attic", "on"), one("barn", "off"), one("tower", "on"), one("mac", "on", true))).toEqual(["mac", "attic", "tower", "barn", "studio"]);
});

it("leaves one where it is while it is reached again, or when it is only behind", () => {
  const when = (standing: MachineNow["standing"]) => names(one("mac", "on", true), one("attic", standing), one("tower", "on"));
  for (const standing of ["on", "connecting", "old"] as const) expect(when(standing)).toEqual(["mac", "attic", "tower"]);
  expect(when("off")).toEqual(["mac", "tower", "attic"]);
});
