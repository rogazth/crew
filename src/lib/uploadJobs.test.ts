import { beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.fn();
const uploadPiece = vi.fn();
const showToast = vi.fn();
vi.mock("./client", () => ({
  client: {
    request: (...args: unknown[]) => request(...args),
    uploadPiece: (...args: unknown[]) => uploadPiece(...args),
  },
}));
vi.mock("./toasts", () => ({ showToast: (...args: unknown[]) => showToast(...args) }));

import { writeTempFile } from "./api";
import { fileJobs, pickedJobs } from "./uploadJobs";

const down = () => Object.assign(new Error("Could not reach devbox"), { name: "EnvDown" });
const never = () => new Promise(() => {});

beforeEach(() => {
  request.mockReset();
  uploadPiece.mockReset();
  showToast.mockReset();
});

describe("writeTempFile", () => {
  it("sends a small file again when the link drops under it", async () => {
    vi.useFakeTimers();
    request.mockRejectedValueOnce(down()).mockResolvedValue("/tmp/crew/a.txt");
    const sending = writeTempFile(new File(["hello"], "a.txt"), "devbox");
    const landed = expect(sending).resolves.toBe("/tmp/crew/a.txt");
    await vi.advanceTimersByTimeAsync(1000);
    vi.useRealTimers();
    await landed;
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("does not send again a small file the machine refused", async () => {
    request.mockRejectedValue(new Error("Disk full"));
    await expect(writeTempFile(new File(["hello"], "a.txt"), "devbox")).rejects.toThrow("Disk full");
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("upload jobs", () => {
  it("stop when they are cancelled, a small file and a picked one alike", async () => {
    request.mockImplementation((method: string) =>
      method === "read_file_range" ? Promise.resolve({ size: 10, data: "" }) : method === "upload_abort" ? Promise.resolve(null) : never(),
    );
    const jobs = [...fileJobs([new File(["hello"], "a.txt")], "devbox"), ...(await pickedJobs(["/Users/me/b.pdf"], "devbox"))];
    expect(jobs.map((job) => [job.name, job.size])).toEqual([["a.txt", 5], ["b.pdf", 10]]);
    for (const job of jobs) {
      const controller = new AbortController();
      const cancelled = expect(job.run(() => {}, controller.signal)).rejects.toThrow("Cancelled");
      controller.abort(new Error("Cancelled"));
      await cancelled;
    }
  });

  it("give the machine the file's own name; a terminal's paste goes without one", async () => {
    request.mockImplementation((method: string) =>
      Promise.resolve(method === "read_file_range" ? { size: 0, data: "" } : method === "upload_begin" ? null : "/tmp/x"),
    );
    uploadPiece.mockResolvedValue(null);
    const signal = new AbortController().signal;
    await fileJobs([new File(["hello"], "Q3 plan.md")], "devbox")[0]!.run(() => {}, signal);
    await (await pickedJobs(["/Users/me/Menu board.pdf"], "devbox"))[0]!.run(() => {}, signal);
    await writeTempFile(new File(["hello"], "shot.png"), "devbox");
    const named = request.mock.calls.filter(([method]) => method === "write_temp_file" || method === "upload_finish").map(([method, params]) => [method, params.name]);
    expect(named).toEqual([
      ["write_temp_file", "Q3 plan.md"],
      ["upload_finish", "Menu board.pdf"],
      ["write_temp_file", undefined],
    ]);
  });

  it("say which picked file could not be read, and go on with the rest", async () => {
    request.mockImplementation(async (_method: string, params: { path: string }) => {
      if (params.path.endsWith("gone.pdf")) throw new Error("No such file");
      return { size: 10, data: "" };
    });
    const jobs = await pickedJobs(["/Users/me/gone.pdf", "/Users/me/b.pdf"], "devbox");
    expect(jobs.map((job) => job.name)).toEqual(["b.pdf"]);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast.mock.calls[0]?.[0]).toMatchObject({ title: "Could not attach gone.pdf", body: "No such file", source: "error" });
  });
});
