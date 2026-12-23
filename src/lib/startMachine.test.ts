import { describe, expect, it } from "vitest";
import type { EnvLink } from "./client/registry";
import { heldSend, lackDetail, lackText, machineNote, pickable, settingUp, settingUpText, startMachine, type Held, type MachineState } from "./startMachine";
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

  it("needs setting up where the workspace isn't, and gets ready by itself where someone put it", () => {
    expect(of(link(), null).state).toBe("setup");
    const apart = of(link(), row({ path: "", toCopy: 2 }));
    expect([apart.state, apart.here, machineNote(apart, 0)]).toEqual(["setup", false, ""]);
    const coming = startMachine("r", link(), "falcon", row({ path: "" }), true, true);
    expect([coming.state, coming.here, machineNote(coming, 0)]).toEqual(["cloning", true, "Setting up…"]);
    expect(of(link({ status: "offline" }), row({ path: "" })).here).toBe(false);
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

describe("the clip over the composer", () => {
  const cloning = (name: string, patch: Partial<EnvLink> = {}) =>
    of(link({ id: name, name, ...patch }), row({ repos: [repo("api", "cloning")] as Workspace["repos"] }));
  const names = (machines: ReturnType<typeof of>[], busy: string | null = null) => settingUp(machines, busy).map((machine) => machine.name);

  it("counts the machines bringing repositories, not the ones that are off, done or failed", () => {
    const done = of(link({ id: "done", name: "done" }), row({ repos: [repo("api", "ready")] as Workspace["repos"] }));
    const failed = of(link({ id: "failed", name: "failed" }), row({ repos: [repo("api", "no-access")] as Workspace["repos"] }));
    const machines = [cloning("falcon"), cloning("mini", { status: "offline" }), cloning("old", { mismatch: true }), done, failed];
    expect(names(machines)).toEqual(["falcon"]);
    expect(settingUpText(settingUp(machines, null))).toBe("Setting up on falcon…");
    expect(settingUpText(settingUp([...machines, cloning("rack")], null))).toBe("Setting up on 2 machines…");
  });

  it("counts one just asked, only with something to bring", () => {
    const asked = (toCopy: number) => of(link(), row({ path: "", toCopy }));
    expect(names([asked(2)])).toEqual([]);
    expect(names([asked(2)], "r")).toEqual(["falcon"]);
    expect(names([asked(0)], "r")).toEqual([]);
  });
});

describe("a message held until its machine can take it", () => {
  const held: Held = { envId: "r", lacking: false };
  const at = (state: MachineState, patch: object = {}) => ({ envId: "r", state, busy: false, failed: false, uploading: false, ...patch });

  it("waits while the machine gets ready, and goes", () => {
    expect(heldSend(held, at("setup", { busy: true }))).toBe("wait");
    expect(heldSend(held, at("cloning"))).toBe("wait");
    expect(heldSend(held, at("ready"))).toBe("send");
  });

  it("puts the workspace on no machine by itself", () => {
    expect(heldSend(held, at("setup"))).toBe("drop");
  });

  it("is dropped when the person has to decide again", () => {
    expect(heldSend(held, at("off"))).toBe("drop");
    expect(heldSend(held, at("ready", { envId: "other" }))).toBe("drop");
    expect(heldSend(held, at("setup", { failed: true }))).toBe("drop");
    expect(heldSend(held, at("missing"))).toBe("drop");
    expect(heldSend({ ...held, lacking: true }, at("missing"))).toBe("send");
  });
});
