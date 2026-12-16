import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DROP_GRACE_MS, DropWatch, dropText, type DropNews } from "./drops";

describe("DropWatch", () => {
  let said: DropNews[];
  let watch: DropWatch;

  beforeEach(() => {
    vi.useFakeTimers();
    said = [];
    watch = new DropWatch((news) => said.push(news));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("says nothing of a drop shorter than the grace, nor of its return", () => {
    watch.status("falcon", true, true);
    watch.status("falcon", false, true);
    vi.advanceTimersByTime(DROP_GRACE_MS - 1_000);
    watch.status("falcon", true, true);
    vi.advanceTimersByTime(DROP_GRACE_MS * 2);
    expect(said).toEqual([]);
  });

  it("says nothing of several short drops in a row", () => {
    for (let i = 0; i < 5; i++) {
      watch.status("falcon", false, true);
      vi.advanceTimersByTime(10_000);
      watch.status("falcon", true, true);
      vi.advanceTimersByTime(5_000);
    }
    vi.advanceTimersByTime(DROP_GRACE_MS * 2);
    expect(said).toEqual([]);
  });

  it("counts the grace from the first moment down, across retries that flip it", () => {
    watch.status("falcon", false, true);
    vi.advanceTimersByTime(20_000);
    // A retry: connecting, then offline again, without being up between.
    watch.status("falcon", false, true);
    vi.advanceTimersByTime(DROP_GRACE_MS - 20_000);
    expect(said).toEqual([{ envId: "falcon", kind: "lost", cause: null }]);
  });

  it("says a lasting drop once, and its return after it", () => {
    watch.status("falcon", false, true);
    vi.advanceTimersByTime(DROP_GRACE_MS);
    watch.status("falcon", false, true);
    vi.advanceTimersByTime(DROP_GRACE_MS * 3);
    watch.status("falcon", true, true);
    expect(said).toEqual([
      { envId: "falcon", kind: "lost", cause: null },
      { envId: "falcon", kind: "back", cause: null },
    ]);
  });

  it("says nothing of a machine that was never up since the window opened", () => {
    watch.status("falcon", false, false);
    vi.advanceTimersByTime(DROP_GRACE_MS * 2);
    watch.status("falcon", true, true);
    expect(said).toEqual([]);
  });

  it("keeps a restart the user asked for quiet, however long it runs", () => {
    const release = watch.expect("falcon", "restart");
    watch.status("falcon", false, true);
    vi.advanceTimersByTime(DROP_GRACE_MS * 2);
    watch.status("falcon", true, true);
    release();
    vi.advanceTimersByTime(DROP_GRACE_MS * 2);
    expect(said).toEqual([]);
  });

  it("gives a restart the grace after it ends, then says it did not come back", () => {
    const release = watch.expect("falcon", "restart");
    watch.status("falcon", false, true);
    vi.advanceTimersByTime(30_000);
    release();
    vi.advanceTimersByTime(DROP_GRACE_MS - 1);
    expect(said).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(said).toEqual([{ envId: "falcon", kind: "lost", cause: "restart" }]);
    watch.status("falcon", true, true);
    expect(said[1]).toEqual({ envId: "falcon", kind: "back", cause: null });
  });

  it("stops a pending drop when the user starts a restart mid-blip", () => {
    watch.status("falcon", false, true);
    vi.advanceTimersByTime(DROP_GRACE_MS - 5_000);
    const release = watch.expect("falcon", "restart");
    vi.advanceTimersByTime(DROP_GRACE_MS);
    watch.status("falcon", true, true);
    release();
    expect(said).toEqual([]);
  });

  it("stays quiet until every job holding the machine ends", () => {
    const restart = watch.expect("falcon", "restart");
    const update = watch.expect("falcon", "update");
    watch.status("falcon", false, true);
    restart();
    restart();
    vi.advanceTimersByTime(DROP_GRACE_MS * 2);
    expect(said).toEqual([]);
    update();
    vi.advanceTimersByTime(DROP_GRACE_MS);
    expect(said).toEqual([{ envId: "falcon", kind: "lost", cause: "update" }]);
  });

  it("forgets the job once the machine is back, so a later drop is an ordinary one", () => {
    const release = watch.expect("falcon", "restart");
    watch.status("falcon", false, true);
    watch.status("falcon", true, true);
    release();
    watch.status("falcon", false, true);
    vi.advanceTimersByTime(DROP_GRACE_MS);
    expect(said).toEqual([{ envId: "falcon", kind: "lost", cause: null }]);
  });

  it("says nothing of a machine removed while its drop was pending", () => {
    watch.status("falcon", false, true);
    vi.advanceTimersByTime(10_000);
    watch.forget("falcon");
    vi.advanceTimersByTime(DROP_GRACE_MS * 2);
    expect(said).toEqual([]);
  });

  it("waits a full grace again after the Mac wakes", () => {
    watch.status("falcon", false, true);
    vi.advanceTimersByTime(DROP_GRACE_MS - 1_000);
    watch.rewind();
    watch.status("falcon", false, true);
    vi.advanceTimersByTime(DROP_GRACE_MS - 1_000);
    watch.status("falcon", true, true);
    vi.advanceTimersByTime(DROP_GRACE_MS);
    expect(said).toEqual([]);
  });

  it("keeps each machine's drop to itself", () => {
    watch.status("falcon", false, true);
    vi.advanceTimersByTime(20_000);
    watch.status("atlas", false, true);
    vi.advanceTimersByTime(DROP_GRACE_MS - 20_000);
    watch.status("atlas", true, true);
    vi.advanceTimersByTime(DROP_GRACE_MS);
    expect(said).toEqual([{ envId: "falcon", kind: "lost", cause: null }]);
  });
});

describe("dropText", () => {
  it("says after what the machine did not come back", () => {
    expect(dropText({ envId: "x", kind: "lost", cause: null })).toBe("Lost the connection. Crew keeps trying.");
    expect(dropText({ envId: "x", kind: "lost", cause: "restart" })).toBe("Didn't come back after the restart. Crew keeps trying.");
    expect(dropText({ envId: "x", kind: "lost", cause: "update" })).toBe("Didn't come back after the update. Crew keeps trying.");
    expect(dropText({ envId: "x", kind: "back", cause: "restart" })).toBe("Back online");
  });
});
