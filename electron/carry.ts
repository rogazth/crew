import { copyFile, constants, mkdir, realpath } from "node:fs/promises";
import path from "node:path";
import { app, ipcMain, nativeImage, net, type IpcMainInvokeEvent, type NativeImage, type WebContents } from "electron";
import { CARRY, type CarryAsk, type CarryProgress, type Ready } from "../src/lib/carry";
import { pictureType } from "../src/lib/pictures";
import { machineSource } from "./browser/files";
import { plainName } from "./browser/file-names";
import { isAppWindow } from "./browser/guests";
import { CarriedFiles } from "./carried";
import { errorText, trace } from "./trace";

const PROGRESS_MS = 80;
/** A hand that holds the button moves a little. Past this with no word of the mouse, its release may have been missed. */
const STILL_MS = 8000;
/** A Mac's own size for what is dragged. */
const ICON = { width: 64, height: 64 };

/** What each ask came to: held until it goes, or is not wanted. */
const held = new Map<string, { stop: AbortController; files: string[]; icon: NativeImage | null }>();

/** The left button of the mouse, as the system tells each window: a press that began in it is told to its release, wherever that is. */
const buttons = new WeakMap<WebContents, { down: boolean; at: number }>();
function followButton(contents: WebContents) {
  contents.on("before-mouse-event", (_event, { type, button }) => {
    const down = type === "mouseDown" && button === "left" ? true : type === "mouseUp" && button === "left" ? false : (buttons.get(contents)?.down ?? false);
    buttons.set(contents, { down, at: Date.now() });
  });
}
/** A drag that starts with the button up stays stuck to the pointer until the next click. */
function isHeld(contents: WebContents): boolean {
  const button = buttons.get(contents);
  return button !== undefined && button.down && Date.now() - button.at < STILL_MS;
}

const str = (value: unknown): value is string => typeof value === "string" && value !== "";
function askIn(value: unknown): CarryAsk | null {
  const { id, files } = (value ?? {}) as Partial<CarryAsk>;
  const fine = str(id) && Array.isArray(files) && files.length > 0 && files.every((file) => str(file?.envId) && str(file.name) && str(file.path) && path.isAbsolute(file.path));
  return fine ? { id, files } : null;
}

/** Where it is, not where a link to it is: let go of in a folder, that would only be another link. One of another name keeps the one it is known by. */
async function realOf(file: string): Promise<string> {
  const real = await realpath(file);
  return path.basename(real) === path.basename(file) ? real : file;
}

async function iconOf(file: string): Promise<NativeImage> {
  if (pictureType(file) && process.platform !== "linux") {
    const small = await nativeImage.createThumbnailFromPath(file, ICON).catch(() => null);
    if (small && !small.isEmpty()) return small;
  }
  const icon = await app.getFileIcon(file, { size: "normal" }).catch(() => null);
  // It may not be empty: the system refuses the drag.
  return icon && !icon.isEmpty() ? icon : nativeImage.createFromBitmap(Buffer.alloc(32 * 32 * 4, 0x99), { width: 32, height: 32 });
}

/** Files carried out of the window: the app hands the system real files of this computer, so those of another machine are copied here first. */
export function registerCarryIpc(): void {
  app.on("web-contents-created", (_event, contents) => contents.getType() === "window" && followButton(contents));
  // Each build its own: it clears only what it made.
  const copies = new CarriedFiles(path.join(app.getPath("temp"), `${app.getName()} carried`), machineSource, (url, init) => net.fetch(url, init));
  void copies.sweep().catch((error: unknown) => trace.warn("carry.not_swept", { error: errorText(error) }));

  /** The files of this computer as they are, among those that `bring` puts on it. */
  const placed = async ({ files }: CarryAsk, bring: (far: CarryAsk["files"]) => Promise<Ready>, own: (file: CarryAsk["files"][number]) => Promise<string>): Promise<Ready> => {
    const far = files.filter(({ here }) => !here);
    const brought = far.length > 0 ? await bring(far) : { paths: [] };
    if ("problem" in brought) return brought;
    const paths = [...brought.paths];
    try {
      return { paths: await Promise.all(files.map((file) => (file.here ? own(file) : paths.shift()!))) };
    } catch (error) {
      return { problem: (error as NodeJS.ErrnoException).code === "ENOENT" ? "gone" : "disk" };
    }
  };
  const telling = (sender: WebContents, id: string) => {
    let last = 0;
    return (got: number, of: number) => {
      const now = Date.now();
      if ((got < of && now - last < PROGRESS_MS) || sender.isDestroyed()) return;
      last = now;
      sender.send(CARRY.progress, { id, got, of } satisfies CarryProgress);
    };
  };
  const work = (event: IpcMainInvokeEvent, value: unknown, does: (ask: CarryAsk, stop: AbortSignal) => Promise<Ready>): Promise<Ready> => {
    const ask = isAppWindow(event.sender) ? askIn(value) : null;
    if (!ask) return Promise.resolve({ problem: "gone" });
    const stop = new AbortController();
    held.set(ask.id, { stop, files: [], icon: null });
    return does(ask, stop.signal);
  };

  ipcMain.handle(CARRY.ready, (event, value: unknown) =>
    work(event, value, async (ask, stop) => {
      const ready = await placed(ask, (far) => copies.bring(far, stop, telling(event.sender, ask.id)), ({ path }) => realOf(path));
      const mine = held.get(ask.id);
      if ("problem" in ready || !mine) {
        held.delete(ask.id);
        return ready;
      }
      // Made now: nothing can be waited for once the drag has to start.
      mine.icon = await iconOf(ready.paths[0]!);
      mine.files = ready.paths;
      void copies.sweep().catch(() => {});
      return ready;
    }),
  );
  ipcMain.handle(CARRY.save, (event, value: unknown) =>
    work(event, value, async (ask, stop) => {
      const downloads = app.getPath("downloads");
      await mkdir(downloads, { recursive: true }).catch(() => {});
      const own = async (file: CarryAsk["files"][number]) => {
        const { name, ext } = path.parse(plainName(file.name));
        for (let nth = 1; ; nth++) {
          const to = path.join(downloads, nth === 1 ? name + ext : `${name}-${nth}${ext}`);
          try {
            await copyFile(file.path, to, constants.COPYFILE_EXCL);
            return to;
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
          }
        }
      };
      const saved = await placed(ask, (far) => copies.save(far, downloads, plainName, stop, telling(event.sender, ask.id)), own);
      held.delete(ask.id);
      return saved;
    }),
  );
  // Nothing is waited for between the look at the button and the drag. The answer: whether the system has it.
  ipcMain.handle(CARRY.start, (event, id: unknown): boolean => {
    const mine = isAppWindow(event.sender) ? held.get(String(id)) : undefined;
    held.delete(String(id));
    if (!mine?.icon || !isHeld(event.sender)) return false;
    // The release is told to whoever takes it, not to the window.
    buttons.delete(event.sender);
    try {
      event.sender.startDrag({ file: mine.files[0]!, files: mine.files, icon: mine.icon });
      return true;
    } catch (error) {
      trace.warn("carry.not_started", { error: errorText(error) });
      return false;
    }
  });
  ipcMain.on(CARRY.stop, (_event, id: unknown) => {
    held.get(String(id))?.stop.abort();
    held.delete(String(id));
  });
}
