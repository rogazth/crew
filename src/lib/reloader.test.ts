import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reloader } from "./reloader";

/** A read whose answers the test hands out one at a time. */
function reads<T>() {
  const pending: { resolve: (value: T) => void; reject: (error: Error) => void }[] = [];
  const read = () => new Promise<T>((resolve, reject) => pending.push({ resolve, reject }));
  return { read, pending };
}

describe("reloader", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("lands only the answer to the latest load", async () => {
    const { read, pending } = reads<string[]>();
    const loaded = vi.fn();
    const list = reloader(read, { loaded, failed: vi.fn() });

    list.load();
    list.load();
    pending[1]?.resolve(["new"]);
    pending[0]?.resolve(["old"]);
    await vi.advanceTimersByTimeAsync(0);

    expect(loaded.mock.calls).toEqual([[["new"]]]);
  });

  it("keeps what loaded when a reload fails, and tries again later each time", async () => {
    const { read, pending } = reads<string[]>();
    const loaded = vi.fn();
    const failed = vi.fn();
    const list = reloader(read, { loaded, failed }, [1_000, 5_000]);

    list.load();
    pending[0]?.resolve(["a"]);
    await vi.advanceTimersByTimeAsync(0);
    list.load();
    pending[1]?.reject(new Error("socket closed"));
    await vi.advanceTimersByTimeAsync(0);

    expect(failed).toHaveBeenLastCalledWith(true);
    expect(loaded).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(pending).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(pending).toHaveLength(3);

    pending[2]?.reject(new Error("still down"));
    await vi.advanceTimersByTimeAsync(4_999);
    expect(pending).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    pending[3]?.resolve(["a", "b"]);
    await vi.advanceTimersByTimeAsync(0);

    expect(loaded).toHaveBeenLastCalledWith(["a", "b"]);
  });

  it("says nothing ever loaded when the first load fails", async () => {
    const { read, pending } = reads<string[]>();
    const failed = vi.fn();
    reloader(read, { loaded: vi.fn(), failed }).load();

    pending[0]?.reject(new Error("down"));
    await vi.advanceTimersByTimeAsync(0);

    expect(failed).toHaveBeenCalledWith(false);
  });

  it("stops retrying once the screen is gone", async () => {
    const { read, pending } = reads<string[]>();
    const list = reloader(read, { loaded: vi.fn(), failed: vi.fn() }, [1_000]);

    list.load();
    pending[0]?.reject(new Error("down"));
    await vi.advanceTimersByTimeAsync(0);
    list.stop();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(pending).toHaveLength(1);
  });

  it("a fresh load replaces a retry already waiting", async () => {
    const { read, pending } = reads<string[]>();
    const list = reloader(read, { loaded: vi.fn(), failed: vi.fn() }, [1_000]);

    list.load();
    pending[0]?.reject(new Error("down"));
    await vi.advanceTimersByTimeAsync(0);
    list.load();
    await vi.advanceTimersByTimeAsync(5_000);

    expect(pending).toHaveLength(2);
  });
});
