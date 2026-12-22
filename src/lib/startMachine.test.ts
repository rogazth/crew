import { describe, expect, it } from "vitest";
import type { EnvLink } from "./client/registry";
import { heldSend, lackDetail, lackText, machineNote, pickable, startMachine, type Held, type MachineState } from "./startMachine";
import type { Workspace } from "./protocol";

const link = (patch: Partial<EnvLink> = {}): EnvLink =>
  ({ id: "r", name: "falcon", status: "online", error: null, latency: null, lastSeen: null, mismatch: false, ...patch }) as EnvLink;

const repo = (name: string, state: string) => ({ key: `github.com/acme/${name}`, name, path: `/w/${name}`, state });
const row = (patch: object = {}) => ({ id: "w", path: "/w", repos: [], ...patch }) as unknown as Workspace;

const of = (l: EnvLink | null, r: Workspace | null, can = true) => startMachine(l?.id ?? "local", l, l?.name ?? "This Mac", r, can);

describe("how a machine stands for a new session", () => {
  it("is ready with the folder and its repositories", () => {
    const machine = of(link(), row({ repos: [repo("api", "ready")] as Workspace["repos"] }));
    expect(machine.state).toBe("ready");
    expect(machineNote(machine, 0)).toBe("");
  });

  it("needs setting up without a row or a folder, and says so only with repositories to bring", () => {
    expect(of(link(), null).state).toBe("setup");
    expect(of(link(), row({ path: "" })).state).toBe("setup");
    expect(machineNote(of(link(), row({ path: "" })), 0)).toBe("");
    expect(machineNote(of(link(), row({ path: "", toCopy: 2 })), 0)).toBe("Not copied yet");
  });

  it("can't be set up with an older Crew", () => {
    const machine = of(link(), null, false);
    expect(machine.state).toBe("update");
    expect(pickable(machine)).toBe(false);
  });

  it("can't be picked while off, or on another version", () => {
    const off = of(link({ status: "offline", lastSeen: 0 }), row());
    expect(off.state).toBe("off");
    expect(pickable(off)).toBe(false);
    expect(machineNote(off, 2 * 3_600_000)).toBe("Off, last seen 2h ago");
    const old = of(link({ mismatch: true }), row());
    expect(machineNote(old, 0)).toBe("Update Crew on falcon");
  });

  it("waits while repositories copy, and stays usable with one missing", () => {
    expect(of(link(), row({ repos: [repo("api", "cloning")] as Workspace["repos"] })).state).toBe("cloning");
    const missing = of(link(), row({ repos: [repo("api", "no-access"), repo("web", "ready")] as Workspace["repos"] }));
    expect(missing.state).toBe("missing");
    expect(pickable(missing)).toBe(true);
    expect(machineNote(missing, 0)).toBe("Missing api");
    expect(lackText(missing.name, missing.repos[0]!)).toBe("falcon has no access to api");
    expect(lackDetail({ ...missing.repos[0]!, error: "Permission denied" })).toBe("github.com/acme/api\nPermission denied");
    expect(lackDetail({ ...missing.repos[0]!, url: "git@github.com:acme/api.git" })).toBe("git@github.com:acme/api.git");
    expect(lackDetail({ ...missing.repos[0]!, key: "local:n:1" })).toBeUndefined();
  });
});

describe("a message held until its machine can take it", () => {
  const held: Held = { envId: "r", lacking: false, asked: false };
  const at = (state: MachineState, patch: object = {}) => ({ envId: "r", state, busy: false, failed: false, uploading: false, ...patch });

  it("asks the machine to get ready once, waits, and goes", () => {
    expect(heldSend(held, at("setup"))).toBe("prepare");
    const asked = { ...held, asked: true };
    expect(heldSend(asked, at("setup", { busy: true }))).toBe("wait");
    expect(heldSend(asked, at("cloning"))).toBe("wait");
    expect(heldSend(asked, at("ready"))).toBe("send");
  });

  it("does not ask again when the machine answered and still isn't set up", () => {
    let step = heldSend(held, at("setup"));
    const asks = [step];
    // However many times it is looked at, one request at most.
    for (let turn = 0; turn < 5 && step === "prepare"; turn++) {
      step = heldSend({ ...held, asked: true }, at("setup"));
      asks.push(step);
    }
    expect(asks).toEqual(["prepare", "stuck"]);
  });

  it("is dropped when the person has to decide again", () => {
    expect(heldSend(held, at("off"))).toBe("drop");
    expect(heldSend(held, at("ready", { envId: "other" }))).toBe("drop");
    expect(heldSend(held, at("setup", { failed: true }))).toBe("drop");
    expect(heldSend(held, at("missing"))).toBe("drop");
    expect(heldSend({ ...held, lacking: true }, at("missing"))).toBe("send");
  });
});
