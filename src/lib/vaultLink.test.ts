import { describe, expect, it } from "vitest";
import type { VaultStatus } from "./protocol";
import { linkLine, linkWell } from "./vaultLink";

const status = (over: Partial<VaultStatus>): VaultStatus => ({
  holds: false,
  vaultName: "falcon",
  vaultAddress: "100.1.2.3:17877",
  online: true,
  offlineSince: null,
  refused: false,
  dropsToday: 0,
  lastDrop: null,
  pingMs: 40,
  listening: null,
  machines: [],
  grants: 0,
  ...over,
});

describe("linkLine", () => {
  const now = 1_800_000_000_000;
  it("says connected, and unsteady past a few drops a day", () => {
    expect(linkLine(status({}), now)).toBe("Connected to falcon");
    expect(linkLine(status({ dropsToday: 2 }), now)).toBe("Connected to falcon");
    expect(linkLine(status({ dropsToday: 6 }), now)).toBe("Connected to falcon. The connection dropped 6 times today");
  });
  it("reads a drop of a moment as reconnecting, a longer one as unreachable", () => {
    expect(linkLine(status({ online: false, offlineSince: now - 5_000 }), now)).toBe("Reconnecting to falcon…");
    expect(linkLine(status({ online: false, offlineSince: now - 60_000 }), now)).toMatch(/^Can’t reach falcon since /);
  });
  it("tells a refused machine to connect again", () => {
    expect(linkLine(status({ online: false, refused: true, offlineSince: now - 60_000 }), now)).toBe(
      "falcon no longer accepts this machine.",
    );
  });
  it("tells apart a machine whose connection another computer uses", () => {
    expect(linkLine(status({ online: false, refused: true, lastDrop: "copy" }), now)).toBe(
      "Another computer is using this machine’s connection to falcon. Connect it again.",
    );
  });
  it("is well only while it is on and steady", () => {
    expect(linkWell(status({}))).toBe(true);
    expect(linkWell(status({ dropsToday: 6 }))).toBe(false);
    expect(linkWell(status({ online: false }))).toBe(false);
    expect(linkWell(status({ refused: true }))).toBe(false);
  });
});
