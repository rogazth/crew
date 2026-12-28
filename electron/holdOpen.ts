import { app, BrowserWindow, dialog, ipcMain } from "electron";

/** The window says that something is under way that closing the app would leave half done. The person is asked first, and may still close it. */
let held = false;
let agreed = false;
let asking: Promise<boolean> | null = null;

export const isHeldOpen = (): boolean => held && !agreed;

/** Whether the app may close: at once, or as the person answers. */
export async function mayClose(): Promise<boolean> {
  if (!isHeldOpen()) return true;
  // Asked once, however many times it is told to close.
  asking ??= ask().finally(() => (asking = null));
  return asking;
}

async function ask(): Promise<boolean> {
  const [owner] = BrowserWindow.getAllWindows();
  const question = {
    type: "warning" as const,
    message: "Your main computer is still moving.",
    detail: "If you close the app now, your connectors stay paused until you open it again.",
    buttons: ["Keep open", "Close anyway"],
    defaultId: 0,
    cancelId: 0,
  };
  const { response } = await (owner ? dialog.showMessageBox(owner, question) : dialog.showMessageBox(question));
  agreed = response === 1;
  return agreed;
}

/** Hears it from the window, for as long as that is there to say it is over. */
export function holdsOpen(win: BrowserWindow): void {
  const { webContents } = win;
  const hear = (event: Electron.IpcMainEvent, on: unknown) => {
    if (event.sender !== webContents) return;
    held = on === true;
    agreed = false;
  };
  const free = () => (held = false);
  ipcMain.on("hold-open", hear);
  webContents.on("render-process-gone", free);
  win.on("close", (event) => {
    if (!isHeldOpen()) return;
    event.preventDefault();
    void mayClose().then((may) => may && !win.isDestroyed() && win.close());
  });
  win.on("closed", () => {
    ipcMain.off("hold-open", hear);
    free();
  });
}

/** Before anything else lets go of what it has. */
export function askBeforeQuit(): void {
  app.on("before-quit", (event) => {
    if (!isHeldOpen()) return;
    event.preventDefault();
    void mayClose().then((may) => may && app.quit());
  });
}
