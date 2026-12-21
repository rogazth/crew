import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HostDragDrop } from "./host";

const writeTempFile = vi.fn();
const showToast = vi.fn();
let drag: (event: HostDragDrop) => void = () => {};
vi.mock("./api", () => ({ writeTempFile: (...args: unknown[]) => writeTempFile(...args) }));
vi.mock("./client", () => ({ client: {} }));
vi.mock("./client/registry", () => ({ focusEnv: () => "devbox" }));
vi.mock("./host", () => ({
  onDragDrop: (handler: typeof drag) => {
    drag = handler;
  },
}));
vi.mock("./toasts", () => ({ showToast: (...args: unknown[]) => showToast(...args) }));

import { registerDropTarget } from "./dropTargets";

const el = { offsetParent: {}, getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 100 }) } as unknown as HTMLElement;
const drop = (...names: string[]) =>
  drag({ type: "drop", position: { x: 10, y: 10 }, paths: [], files: names.map((name) => new File(["x"], name)) });

beforeEach(() => {
  vi.stubGlobal("window", { devicePixelRatio: 1 });
  writeTempFile.mockReset();
  showToast.mockReset();
});

describe("a drop on another machine's workspace", () => {
  it("says which file did not get there, and hands over the ones that did", async () => {
    const onDrop = vi.fn();
    const leave = registerDropTarget({ el: () => el, onDrop, onOver: () => {} });
    writeTempFile.mockImplementation(async (file: File) => {
      if (file.name === "b.txt") throw new Error("Disk full");
      return `/tmp/${file.name}`;
    });
    drop("a.txt", "b.txt");
    await vi.waitFor(() => expect(onDrop).toHaveBeenCalledWith(["/tmp/a.txt"]));
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast.mock.calls[0]?.[0]).toMatchObject({ title: "Could not attach b.txt", body: "Disk full", source: "error" });
    leave();
  });

  it("hands nothing to a target that closed while the files travelled", async () => {
    const onDrop = vi.fn();
    const leave = registerDropTarget({ el: () => el, onDrop, onOver: () => {} });
    let land: (path: string) => void = () => {};
    writeTempFile.mockReturnValue(new Promise<string>((resolve) => (land = resolve)));
    drop("a.txt");
    leave();
    land("/tmp/a.txt");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(writeTempFile).toHaveBeenCalledTimes(1);
    expect(onDrop).not.toHaveBeenCalled();
  });
});
