import { describe, expect, it } from "vitest";
import { movedTo, type RemoteEnv } from "./remotes";

const tunnel: RemoteEnv = { id: "atlas", name: "Atlas", host: "127.0.0.1", port: 17877, user: "root", ssh: "atlas" };
const tailnet: RemoteEnv = { id: "vps", name: "VPS", host: "100.64.0.2", port: 17877, user: "root", ssh: "vps" };

describe("a machine that moved", () => {
  it("moves with its address", () => {
    expect(movedTo(tailnet, { ...tailnet, host: "100.64.0.3" })).toBe(true);
    expect(movedTo(tailnet, { ...tailnet, port: 17879 })).toBe(true);
    expect(movedTo(tailnet, { ...tailnet, name: "Renamed" })).toBe(false);
  });

  it("moves behind a tunnel when its ssh destination or user changes", () => {
    expect(movedTo(tunnel, { ...tunnel, ssh: "atlas-new" })).toBe(true);
    expect(movedTo(tunnel, { ...tunnel, user: "ada" })).toBe(true);
    expect(movedTo(tunnel, { ...tunnel, name: "Renamed" })).toBe(false);
  });

  it("stays put on the tailnet when only how ssh reaches it changes: the link never goes through ssh", () => {
    expect(movedTo(tailnet, { ...tailnet, ssh: "vps-new", user: "ada" })).toBe(false);
  });
});
