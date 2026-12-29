import { ipcMain } from "electron";
import type { KeyboardLayout, LiveCommand } from "../../src/lib/keymap";
import { capSnapshot, parseSnapshot } from "../../src/lib/browser/snapshot";
import { AGENT_HAS, CHANNELS, FORM_TYPED, FRAME_PRESSED, PAGE_DIALOG, partitionFor, type ClearRequest } from "../../src/lib/browser/bridge";
import { CERT_EXCEPTIONS_CHANNEL } from "../../src/lib/browser/certificates";
import { isMachineAlias } from "../../src/lib/browser/machines";
import { importCookies } from "./cookies";
import { downloadAction } from "./downloads";
import { memoryPressure } from "./memory";
import {
  clearData,
  clearSite,
  fetchAsMain,
  isAppWindow,
  isKeptFromFrame,
  mayAskFor,
  noteTyped,
  ownedGuest,
  pageDialog,
  pageSession,
  prepareRestore,
  setGuestMachine,
  setKeyboardLayout,
  setLiveCommands,
  setCertificateExceptions,
  setSitePermissions,
} from "./guests";
import { iconType } from "./icon-type";
import { answer } from "./prompts";
import { registerSignInIpc } from "./sign-in-ipc";
import { answerClose, bindTab, isLocked } from "./tab-guests";

const TOKEN = /^[A-Za-z0-9-]{1,64}$/;
const TAB_ID = /^browser:[A-Za-z0-9-]{1,64}$/;
/** An .ico with every size up to 256, uncompressed, is some 370 KB. */
const FAVICON_BYTES = 512 * 1024;
const FAVICON_MS = 15_000;

/** Fetched through the page's own session, so an icon behind a login comes back the same as in the page. */
async function fetchFavicon(url: string, partition: string): Promise<string | null> {
  if (url.startsWith("data:image/")) return url.length <= FAVICON_BYTES * 2 ? url : null;
  if (!/^https?:\/\//i.test(url)) return null;
  const response = await fetchAsMain(url, partition, { signal: AbortSignal.timeout(FAVICON_MS) });
  if (!response.ok) return null;
  const body = Buffer.from(await response.arrayBuffer());
  const type = body.byteLength > FAVICON_BYTES ? null : iconType(body);
  return type && `data:${type};base64,${body.toString("base64")}`;
}

/** Keeps only well-formed entries: this list arrives from the renderer. */
function commandList(value: unknown): LiveCommand[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    if (typeof item !== "object" || item === null) return [];
    const { id, keys, repeat } = item as Partial<LiveCommand>;
    if (typeof id !== "string") return [];
    const chord = typeof keys === "string" || (typeof keys === "object" && keys !== null && typeof keys.key === "string");
    if (!chord) return [];
    return [{ id, keys, repeat: repeat === true }];
  });
}

/** Keeps only short string entries: this map arrives from the renderer. */
function keyboardLayout(value: unknown): KeyboardLayout | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const layout: Record<string, string> = {};
  for (const [code, typed] of Object.entries(value).slice(0, 256)) {
    if (code.length <= 32 && typeof typed === "string" && typed.length <= 4) layout[code] = typed;
  }
  return layout;
}

export function registerBrowserIpc(): void {
  registerSignInIpc();
  ipcMain.on(CHANNELS.commands, (event, list: unknown) => setLiveCommands(event.sender, commandList(list)));
  ipcMain.on(CHANNELS.keyboardLayout, (event, layout: unknown) => setKeyboardLayout(event.sender, keyboardLayout(layout)));

  ipcMain.on(CHANNELS.answer, (event, id: unknown, value: unknown) => answer(event.sender, id, value));
  ipcMain.on(CHANNELS.sitePermissions, (_event, decisions: unknown) => setSitePermissions(decisions));
  // From the app's own window only: a page, or an agent driving one, never gets past a certificate on its own.
  ipcMain.on(CERT_EXCEPTIONS_CHANNEL, (event, hosts: unknown) => {
    if (isAppWindow(event.sender)) setCertificateExceptions(hosts);
  });
  /** Resolves why the file could not open, or "" once it did. */
  ipcMain.handle(CHANNELS.downloadAction, (event, id: unknown, action: unknown) => downloadAction(event.sender, id, action));

  // The page is stopped until this is answered, and it always is: a page that goes takes its questions with it (prompts.ts).
  ipcMain.on(PAGE_DIALOG, (event, request: unknown) => {
    void pageDialog(event.sender, event.senderFrame?.url ?? "", request)
      .catch(() => ({ native: true }))
      .then((answer) => (event.returnValue = answer))
      // The page went while it was asked.
      .catch(() => {});
  });

  ipcMain.on(FORM_TYPED, (event) => noteTyped(event.sender));
  ipcMain.on(AGENT_HAS, (event) => (event.returnValue = isLocked(event.sender)));
  ipcMain.on(FRAME_PRESSED, (event) => (event.returnValue = isKeptFromFrame(event.sender, event.senderFrame)));

  ipcMain.handle(CHANNELS.clearSite, (event, origin: unknown, incognito: unknown) =>
    isAppWindow(event.sender) ? clearSite(origin, incognito === true) : undefined,
  );
  ipcMain.handle(CHANNELS.clearData, (event, request: unknown) =>
    isAppWindow(event.sender) && typeof request === "object" && request ? clearData(request as Partial<ClearRequest>) : undefined,
  );

  /** A hung page's process is ended; the window then builds it again. */
  ipcMain.handle(CHANNELS.kill, (event, id: unknown) => {
    const guest = typeof id === "number" ? ownedGuest(event.sender, id) : null;
    guest?.forcefullyCrashRenderer();
  });

  ipcMain.handle(CHANNELS.print, (event, id: unknown) => {
    const guest = typeof id === "number" ? ownedGuest(event.sender, id) : null;
    guest?.print();
  });

  /** Toggles, and answers whether DevTools are open afterwards. */
  ipcMain.handle(CHANNELS.devtools, (event, id: unknown) => {
    const guest = typeof id === "number" ? ownedGuest(event.sender, id) : null;
    if (!guest) return false;
    if (guest.isDevToolsOpened()) {
      guest.closeDevTools();
      return false;
    }
    guest.openDevTools({ mode: "detach" });
    return true;
  });

  ipcMain.handle(CHANNELS.snapshot, (event, id: unknown) => {
    const guest = typeof id === "number" ? ownedGuest(event.sender, id) : null;
    if (!guest) return null;
    const history = guest.navigationHistory;
    return capSnapshot({ entries: history.getAllEntries(), index: history.getActiveIndex() });
  });

  // Only a guest this window embeds can be named as a tab's page: an agent's call must never reach the window itself.
  ipcMain.on(CHANNELS.pageGuest, (event, tab: unknown, id: unknown) => {
    if (typeof tab !== "string" || !TAB_ID.test(tab) || typeof id !== "number") return;
    const guest = ownedGuest(event.sender, id);
    if (guest) bindTab(tab, guest);
  });

  // Only the app's window closes tabs; a page or its popup has no say in how that went.
  ipcMain.on(CHANNELS.closedTab, (event, answer: unknown) => {
    if (isAppWindow(event.sender)) answerClose(answer);
  });

  ipcMain.on(CHANNELS.guestMachine, (event, id: unknown, alias: unknown) => {
    const guest = typeof id === "number" ? ownedGuest(event.sender, id) : null;
    if (guest) setGuestMachine(guest, isMachineAlias(alias) ? alias : null);
  });

  /** Into every page's session, never an incognito one. */
  ipcMain.handle(CHANNELS.importCookies, (event, list: unknown) => (isAppWindow(event.sender) ? importCookies(pageSession(partitionFor()), list) : { imported: 0, failed: 0 }));

  // `page`: whose icon it is. One from the web may not send main to this computer for it.
  ipcMain.handle(CHANNELS.favicon, async (_event, url: unknown, incognito: unknown, page: unknown) => {
    if (typeof url !== "string") return null;
    const partition = partitionFor(incognito === true);
    if (/^https?:/i.test(url) && (typeof page !== "string" || !(await mayAskFor(url, page, partition)))) return null;
    return fetchFavicon(url, partition).catch(() => null);
  });
  ipcMain.handle(CHANNELS.memoryPressure, () => memoryPressure());

  /** Takes the daemon's row as-is; parsing it here means main never trusts a renderer-built stack. */
  ipcMain.handle(CHANNELS.prepareRestore, (_event, token: unknown, entriesJson: unknown, index: unknown, machine: unknown) => {
    if (typeof token !== "string" || !TOKEN.test(token)) return false;
    if (typeof entriesJson !== "string" || typeof index !== "number") return false;
    const parsed = parseSnapshot(entriesJson, index);
    const safe = parsed && capSnapshot(parsed);
    if (!safe) return false;
    prepareRestore(token, safe, isMachineAlias(machine) ? machine : null);
    return true;
  });
}
