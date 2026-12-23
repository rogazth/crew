import { beforeAll, describe, expect, it, vi } from "vitest";
import { FILE_CHANNELS } from "../../src/lib/browser/files";
import { registerFileIpc, serveFiles, setRemoteResolver } from "./files";

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>;

const electron = vi.hoisted(() => ({
  handlers: new Map<string, unknown>(),
  menu: [] as { label: string; click: () => void }[],
  fetch: vi.fn(async (_url: string, _init?: { headers?: Headers }) => new Response("ok")),
  save: vi.fn(),
  copy: vi.fn(async () => {}),
  message: vi.fn(async () => ({ response: 0 })),
}));

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp" },
  BrowserWindow: { fromWebContents: () => null },
  clipboard: { write: electron.copy },
  ClipboardItem: class {},
  dialog: { showSaveDialog: electron.save, showMessageBox: electron.message },
  ipcMain: { handle: (channel: string, handler: unknown) => electron.handlers.set(channel, handler), on: () => {} },
  Menu: {
    buildFromTemplate: (template: typeof electron.menu) => {
      electron.menu = template;
      return { popup: () => {} };
    },
  },
  nativeImage: { createFromDataURL: () => ({ isEmpty: () => false, toPNG: () => Buffer.from("hi") }) },
  net: { fetch: electron.fetch },
  protocol: {},
  shell: {},
}));

const call = (channel: string, ...args: unknown[]) => (electron.handlers.get(channel) as Handler)({ sender: {} }, ...args);

beforeAll(() => registerFileIpc());

describe("files on another machine", () => {
  it("are fetched with the token the machine has now, after it is paired again", async () => {
    let token = "first";
    setRemoteResolver(async () => ({ origin: "http://box:1", token }));
    let serve!: (request: Request) => Promise<Response>;
    serveFiles({ protocol: { handle: (_scheme: string, handler: typeof serve) => (serve = handler) } } as never);
    const sent = async () => {
      const url = await call(FILE_CHANNELS.url, "/work/app", "/work/app/a.html", "box");
      await serve(new Request(url as string));
      return electron.fetch.mock.lastCall![1]!.headers!.get("authorization");
    };

    expect(await sent()).toBe("Bearer first");
    token = "second";
    expect(await sent()).toBe("Bearer second");
  });
});

describe("Save Image As", () => {
  const image = { src: "data:image/png;base64,aGk=", name: "a.png", x: 0, y: 0 };
  const saveTo = (filePath: string | undefined) => {
    electron.save.mockResolvedValueOnce({ canceled: !filePath, filePath });
    const outcome = call(FILE_CHANNELS.imageMenu, image);
    electron.menu.find((item) => item.label === "Save Image As")!.click();
    return outcome;
  };

  it("says so when the file can't be written", async () => {
    expect(await saveTo("/nowhere/at/all/a.png")).toBe(null);
    expect(electron.message).toHaveBeenCalledWith(expect.objectContaining({ message: "Couldn't save the image" }));
  });

  it("says nothing on a cancel", async () => {
    electron.message.mockClear();
    expect(await saveTo(undefined)).toBe(null);
    expect(electron.message).not.toHaveBeenCalled();
  });
});

describe("Copy Image", () => {
  const copy = () => {
    const outcome = call(FILE_CHANNELS.imageMenu, { src: "data:image/png;base64,aGk=", name: "a.png", x: 0, y: 0 });
    electron.menu.find((item) => item.label === "Copy Image")!.click();
    return outcome;
  };

  it("says so when the clipboard refuses it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    electron.copy.mockRejectedValueOnce(new Error("clipboard is busy"));
    expect(await copy()).toBe("failed");
    warn.mockRestore();
  });

  it("says it was copied only once it is", async () => {
    expect(await copy()).toBe("copied");
  });
});
