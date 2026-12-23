import { beforeEach, describe, expect, it, vi } from "vitest";

const prepareWorkspace = vi.fn<(id: string, envId: string) => Promise<unknown>>();
vi.mock("./api", () => ({ prepareWorkspace: (id: string, envId: string) => prepareWorkspace(id, envId) }));
const { onSetup, setUp, setupOf } = await import("./machineSetup");

const settle = () => {
  let done!: (value: unknown) => void;
  let fail!: (error: unknown) => void;
  const promise = new Promise((yes, no) => ((done = yes), (fail = no)));
  return { promise, done, fail };
};

describe("getting a workspace ready on a machine", () => {
  beforeEach(() => prepareWorkspace.mockReset());

  it("is one request for everyone who asks, and says it is under way", async () => {
    const work = settle();
    prepareWorkspace.mockReturnValue(work.promise);
    const heard = vi.fn();
    const off = onSetup(heard);
    const first = setUp("one", "local");
    const second = setUp("one", "local");
    expect(setupOf("one")).toEqual({ busy: "local", failed: null });
    work.done({ id: "one", path: "/w/one" });
    expect(await first).toEqual({ id: "one", path: "/w/one" });
    expect(await second).toEqual({ id: "one", path: "/w/one" });
    expect(prepareWorkspace).toHaveBeenCalledTimes(1);
    expect(setupOf("one")).toEqual({ busy: null, failed: null });
    expect(heard).toHaveBeenCalledTimes(2);
    off();
  });

  it("answers null and keeps why when it couldn't be asked, until it is tried again", async () => {
    prepareWorkspace.mockRejectedValueOnce(new Error("No space left"));
    expect(await setUp("two", "local")).toBeNull();
    expect(setupOf("two").failed).toEqual({ envId: "local", error: "No space left" });
    prepareWorkspace.mockResolvedValueOnce({ id: "two" });
    await setUp("two", "local");
    expect(setupOf("two").failed).toBeNull();
  });

  it("asks for an update of a machine that doesn't know how", async () => {
    prepareWorkspace.mockRejectedValueOnce(new Error("Unknown method: workspace_prepare"));
    await setUp("three", "vps");
    expect(setupOf("three").failed).toEqual({ envId: "vps", error: "update" });
  });

  it("leaves the word to the machine picked last", async () => {
    const [slow, fast] = [settle(), settle()];
    prepareWorkspace.mockReturnValueOnce(slow.promise).mockReturnValueOnce(fast.promise);
    const first = setUp("four", "vps");
    const second = setUp("four", "rack");
    slow.fail(new Error("gone"));
    await first;
    expect(setupOf("four")).toEqual({ busy: "rack", failed: null });
    fast.done({ id: "four" });
    await second;
    expect(setupOf("four")).toEqual({ busy: null, failed: null });
  });
});
