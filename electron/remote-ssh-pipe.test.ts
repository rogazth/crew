import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("./trace.ts", async () => (await import("./trace-recorder")).mockedTrace());
// An ssh whose remote command stops reading at once and still exits 0: every write after it is EPIPE.
vi.mock("node:child_process", async (original) => {
  const actual = await original<typeof import("node:child_process")>();
  return {
    ...actual,
    spawn: (_command: string, _args: string[], options: object) =>
      actual.spawn("/bin/sh", ["-c", "exec 0<&-; sleep 0.3; exit 0"], options),
  };
});

const { sshStdin, sshStream } = await import("./remote-ssh");

const target = { destination: "atlas" };

describe("a remote command that stops reading", () => {
  it("fails the upload instead of throwing in main", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "crew-pipe-"));
    const file = path.join(dir, "crewd");
    try {
      writeFileSync(file, Buffer.alloc(8 * 1024 * 1024, 1));
      await expect(sshStream(target, "cat > crewd", "/tmp/none", file)).rejects.toThrow(/EPIPE/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails the write instead of throwing in main", async () => {
    await expect(sshStdin(target, "cat > unit", "/tmp/none", "x".repeat(1024 * 1024))).rejects.toThrow(/EPIPE/);
  });
});
