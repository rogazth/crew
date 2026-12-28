import { describe, expect, it } from "vitest";
import { doingNow, foundIn, nameFor, reachOf, troubleOf } from "./addingMachine";
import type { TailscaleDevice } from "./remotes";

const device = (host: string, ip: string, more: Partial<TailscaleDevice> = {}): TailscaleDevice => ({ host, dns: `${host}.net`, ip, os: "Linux", online: true, self: false, relay: false, reason: null, ...more });

describe("an address", () => {
  it("is read whole, or by its name alone", () => {
    expect(reachOf(" falcon ")).toEqual({ ssh: "falcon", user: "", sshPort: null });
    expect(reachOf("ana@10.0.0.4:2222")).toEqual({ ssh: "10.0.0.4", user: "ana", sshPort: 2222 });
    expect(reachOf("ssh://ana@falcon.example.com/")).toEqual({ ssh: "falcon.example.com", user: "ana", sshPort: null });
    expect(reachOf("fd7a::1")).toEqual({ ssh: "fd7a::1", user: "", sshPort: null });
  });
  it("is nothing ssh could take for an option, nor half of one", () => {
    for (const typed of ["", "-oProxyCommand=x", "a b", "@falcon", "ana@", "falcon:99999", "falcon:x", "-l@falcon"]) expect(reachOf(typed)).toBeNull();
  });
  it("gives the machine its first name", () => {
    expect(nameFor({ ssh: "falcon.example.com" })).toBe("falcon");
    expect(nameFor({ ssh: "10.0.0.4" })).toBe("10.0.0.4");
  });
});

it("finds the machines in Tailscale, by the person's own way to each, and none that is in Crew", () => {
  const hosts = [
    { alias: "box", hostname: "100.1.1.1", user: "root", port: 22 },
    { alias: "attic", hostname: "attic.example.com", user: "ana", port: 22 },
    { alias: "old", hostname: "100.1.1.3", user: "", port: 22 },
  ];
  const devices = [device("phone", "100.1.1.9", { os: "iOS", reason: "iOS isn't supported" }), device("mini", "100.1.1.8", { os: "macOS", reason: "macOS isn't supported" }), device("tower", "100.1.1.7", { reason: "Off", online: false }), device("falcon", "100.1.1.1"), device("old", "100.1.1.3"), device("me", "100.1.1.2", { self: true })];
  const found = foundIn(devices, hosts, [{ ssh: "root@old", host: "100.1.1.3" }]);
  expect(found.map(({ name, ssh, ip, line }) => [name, ssh, ip, line])).toEqual([
    ["falcon", "box", "100.1.1.1", "Linux"],
    ["mini", "100.1.1.8", "100.1.1.8", "macOS, only Linux can be added"],
    ["tower", "100.1.1.7", "100.1.1.7", "Off"],
  ]);
});

it("says what is being done now, and how far a copy is", () => {
  const job = "install";
  const reach = { id: "reach", state: "done", job } as const;
  const ssh = { id: "ssh", state: "done", job } as const;
  expect(doingNow({})).toEqual({ text: "Connecting", part: null });
  // Between one and the next, the next.
  expect(doingNow({ reach })).toEqual({ text: "Signing in", part: null });
  const existing = { id: "existing", state: "skipped", job } as const;
  expect(doingNow({ reach, ssh, existing, upload: { id: "upload", state: "running", received: 5, total: 20, job } })).toEqual({ text: "Installing", part: 0.25 });
  expect(doingNow({ reach, ssh, existing, upload: { id: "upload", state: "done", job }, service: { id: "service", state: "running", job } })).toEqual({ text: "Installing", part: null });
});

it("tells the person what to do about each trouble", () => {
  const title = (code: "unreachable" | "auth" | "port" | "other", message: string) => troubleOf({ code, message }).title;
  expect(title("unreachable", "Could not reach falcn on port 22: unknown host")).toBe("There is no machine at that address");
  expect(title("unreachable", "ssh: connect to host falcon port 22: Connection refused")).toBe("It does not take SSH connections");
  expect(title("unreachable", "Could not reach falcon on port 22: no answer")).toBe("It does not answer");
  expect(troubleOf({ code: "auth", message: "Permission denied (publickey).", fix: "ssh-copy-id ana@falcon" })).toMatchObject({ command: "ssh-copy-id ana@falcon", asks: "user" });
  expect(troubleOf({ code: "auth", message: "Host key verification failed.", fix: "ssh-copy-id ana@falcon" }).command).toBe("ssh-keygen -R falcon");
  expect(title("other", "That machine is already added as studio (100.1.1.1). To reach it…")).toBe("It was added already, as studio");
  expect(title("other", "riscv64 is not a Linux architecture this runs on")).toBe("It can’t be set up");
});
