import { beforeEach, describe, expect, it, vi } from "vitest";
import { bloubOf } from "../lib/bloubSet";
import { writeFace, type Face } from "../lib/botFace";

type Machine = { state: string | null; on: boolean };
const fake = vi.hoisted(() => ({
  machines: {} as Record<string, Machine>,
  written: [] as string[],
  connected: (_: string) => {},
  front: () => {},
}));
vi.mock("../lib/client", () => ({
  client: {
    on: () => () => {},
    request: async (method: string, { value }: { value?: string }, envId: string) => {
      const machine = fake.machines[envId]!;
      if (!machine.on) throw new Error("That machine is off");
      if (method === "state_get") return machine.state;
      machine.state = value!;
      fake.written.push(envId);
    },
  },
}));
vi.mock("../lib/client/registry", () => ({
  LOCAL: "local",
  envOfSession: (id: string) => (id.startsWith("far") ? "attic" : "local"),
  getLinks: () => Object.keys(fake.machines).map((id) => ({ id })),
  onConnected: (hook: (envId: string) => void) => void (fake.connected = hook),
  remotesRead: () => true,
  subscribeLinks: () => () => {},
}));
vi.mock("./machineAnswers", () => ({ machineAnswers: (envId: string) => (fake.machines[envId]?.on ? "yes" : "no") }));
vi.mock("./front", () => ({ isInFront: () => true, onFront: (hear: () => void) => void (fake.front = hear) }));

let faces: typeof import("./faces");
const settled = () => new Promise((done) => setTimeout(done));
const kept = (envId: string) => JSON.parse(fake.machines[envId]!.state ?? "{}") as object;
const mossy: Face = { shape: "ghost", coat: "flat", look: "firm", view: "auto", body: "#335544", eyes: "#ffffff" };
const boxy: Face = { shape: "squircle", coat: "matrix", look: "focus", view: "up", body: "#aa7711", eyes: "#000000" };
const bots = (faces: Record<string, Face>) => JSON.stringify(Object.fromEntries(Object.entries(faces).map(([id, face]) => [id, { seed: writeFace(face) }])));

/** A window opens; `attic`: what the other machine has. */
async function open(local: Partial<Machine>, attic: Partial<Machine>) {
  fake.machines = { local: { state: null, on: true, ...local }, attic: { state: null, on: true, ...attic } };
  faces.startFaces();
  if (fake.machines.attic!.on) fake.connected("attic");
  await settled();
}

beforeEach(async () => {
  fake.written = [];
  vi.resetModules();
  faces = await import("./faces");
});

describe("a bot's face is its machine's", () => {
  it("is the one kept there, whatever this computer kept", async () => {
    await open({ state: bots({ far1: mossy }) }, { state: bots({ far1: boxy }) });
    expect(faces.faceNow("far1")).toEqual(boxy);
  });

  it("is the one this computer kept while its machine has none, and nothing is written by itself", async () => {
    await open({ state: JSON.stringify({ far1: { seed: "38da9818" } }) }, {});
    expect(faces.faceNow("far1")).toEqual(bloubOf("38da9818"));
    expect(faces.faceNow("far2")).toEqual(bloubOf("far2"));
    expect(fake.written).toEqual([]);
  });

  it("is written there alone, with those of the others as they were", async () => {
    const others = { far2: { seed: "x", style: "one of tomorrow", more: 1 } };
    await open({ state: bots({ near: mossy }) }, { state: JSON.stringify(others) });
    faces.giveFace("far1", boxy);
    expect(faces.faceNow("far1")).toEqual(boxy);
    faces.giveFace("far3", mossy);
    await settled();
    expect(kept("attic")).toEqual({ ...others, ...JSON.parse(bots({ far1: boxy, far3: mossy })) });
    expect(fake.written).toEqual(["attic", "attic"]);
    expect(fake.machines.local!.state).toBe(bots({ near: mossy }));
  });

  it("is back to what it was when it can't be kept", async () => {
    await open({}, { state: bots({ far1: mossy }) });
    fake.machines.attic!.on = false;
    faces.giveFace("far1", boxy);
    await settled();
    expect(faces.faceNow("far1")).toEqual(mossy);
  });

  it("given in another window, is here when one comes back to this one", async () => {
    await open({}, {});
    fake.machines.attic!.state = bots({ far1: boxy });
    fake.front();
    await settled();
    expect(faces.faceNow("far1")).toEqual(boxy);
  });
});

describe("a face that is not known yet", () => {
  it("is none, rather than one it has not", async () => {
    fake.machines = { local: { state: null, on: true }, attic: { state: bots({ far1: boxy }), on: true } };
    faces.startFaces();
    expect(faces.faceNow("near")).toBeNull();
    await settled();
    expect(faces.faceNow("near")).not.toBeNull();
    expect(faces.faceNow("far1")).toBeNull();
    fake.connected("attic");
    await settled();
    expect(faces.faceNow("far1")).toEqual(boxy);
  });

  it("is the last one while its machine is off, and stays when it is back", async () => {
    faces.noteLast("far1", boxy);
    await open({ state: bots({ far1: mossy }) }, { on: false, state: bots({ far1: boxy }) });
    expect(faces.faceNow("far1")).toEqual(boxy);
    fake.machines.attic!.on = true;
    fake.connected("attic");
    await settled();
    expect(faces.faceNow("far1")).toEqual(boxy);
  });
});
