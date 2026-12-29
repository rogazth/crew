import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from "electron";
import {
  CHANNELS,
  type AgentDoing,
  type AgentInput,
  type AgentsSay,
  type ExpectedPage,
  type GivenLeave,
  type RefusedLeave,
  type LeaveAnswer,
  type ClearRequest,
  type CloseTabAnswer,
  type CloseTabRequest,
  type DownloadAction,
  type DownloadInfo,
  type HeldBack,
  type HoldAct,
  type MountRequest,
  type OpenTabRequest,
  type PagePrompt,
  type PromptAnswer,
  type Responsiveness,
  type SignInRequest,
  type SitePermissions,
} from "../src/lib/browser/bridge";
import { CERT_EXCEPTIONS_CHANNEL } from "../src/lib/browser/certificates";
import { FILE_CHANNELS } from "../src/lib/browser/files";
import { CARRY, type CarryAsk, type CarryProgress } from "../src/lib/carry";
import { NOTIFY_CHANNELS, type Banner, type DockBadge, type NotificationTarget } from "../src/lib/notify";
import { LINK_CHANNELS } from "../src/lib/linkHost";
import { LOGIN_ITEM_CHANNELS } from "../src/lib/loginItem";
import type { InstallInput, InstallStep, ManualRemote, RemoteUpdateResult, RemoteUpdateState } from "../src/lib/remotes";
import { APP_INFO_CHANNEL, LICENSES_CHANNEL } from "../src/lib/appInfo";
import { UPDATE_CHANNELS, type UpdateState } from "../src/lib/update";
import { TRACE_CHANNELS, type TraceRecord } from "../src/lib/trace";

// Prototype: the main window is vibrant on macOS (main.ts); the page lets the material through its chrome.
if (process.platform === "darwin") {
  const mark = () => document.documentElement.setAttribute("data-vibrancy", "");
  if (document.documentElement) mark();
  else document.addEventListener("DOMContentLoaded", mark, { once: true });
}

function listen<T>(channel: string, cb: (value: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, value: T) => cb(value);
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.off(channel, handler);
  };
}

contextBridge.exposeInMainWorld("crewHost", {
  daemonInfo: () => ipcRenderer.invoke("daemon-info"),
  appInfo: () => ipcRenderer.invoke(APP_INFO_CHANNEL),
  openLicenses: () => ipcRenderer.invoke(LICENSES_CHANNEL),
  open: (opts: { multiple?: boolean; directory?: boolean }) => ipcRenderer.invoke("dialog-open", opts),
  homeDir: () => ipcRenderer.invoke("home-dir"),
  openUrl: (url: string) => ipcRenderer.invoke("open-url", url),
  notify: (banner: Banner) => ipcRenderer.invoke(NOTIFY_CHANNELS.show, banner),
  onNotificationClick: (cb: (target: NotificationTarget | null) => void) => {
    // Asked on a click, and once on listening: a click may have made this window.
    const take = () => void ipcRenderer.invoke(NOTIFY_CHANNELS.take).then(cb);
    const unsubscribe = listen(NOTIFY_CHANNELS.click, take);
    take();
    return unsubscribe;
  },
  notifications: {
    beep: () => ipcRenderer.send(NOTIFY_CHANNELS.beep),
    status: () => ipcRenderer.invoke(NOTIFY_CHANNELS.status),
    openSettings: () => ipcRenderer.invoke(NOTIFY_CHANNELS.settings),
    setBadge: (badge: DockBadge) => ipcRenderer.send(NOTIFY_CHANNELS.badge, badge),
    dismiss: (about: string) => ipcRenderer.send(NOTIFY_CHANNELS.dismiss, about),
    isFront: () => ipcRenderer.invoke(NOTIFY_CHANNELS.isFront),
    onFront: (cb: (is: boolean) => void) => listen(NOTIFY_CHANNELS.front, cb),
  },
  pathForFile: (file: File) => webUtils.getPathForFile(file),
  files: {
    url: (root: string, path: string, envId?: string) => ipcRenderer.invoke(FILE_CHANNELS.url, root, path, envId),
    reveal: (path: string) => ipcRenderer.invoke(FILE_CHANNELS.reveal, path),
    openExternal: (path: string) => ipcRenderer.invoke(FILE_CHANNELS.openExternal, path),
    imageMenu: (request: unknown) => ipcRenderer.invoke(FILE_CHANNELS.imageMenu, request),
  },
  carry: {
    ready: (ask: CarryAsk) => ipcRenderer.invoke(CARRY.ready, ask),
    start: (id: string) => ipcRenderer.invoke(CARRY.start, id),
    stop: (id: string) => ipcRenderer.send(CARRY.stop, id),
    save: (ask: CarryAsk) => ipcRenderer.invoke(CARRY.save, ask),
    onProgress: (cb: (progress: CarryProgress) => void) => listen(CARRY.progress, cb),
  },
  remotes: {
    tailnet: () => ipcRenderer.invoke("remotes:tailnet"),
    sshHosts: () => ipcRenderer.invoke("remotes:ssh-hosts"),
    install: (input: InstallInput) => ipcRenderer.invoke("remotes:install", input),
    cancelInstall: () => ipcRenderer.invoke("remotes:cancel-install"),
    onProgress: (cb: (step: InstallStep) => void) => listen("remotes:progress", cb),
    update: (id: string) => ipcRenderer.invoke("remotes:update", id),
    busySessions: (id: string) => ipcRenderer.invoke("remotes:busy-sessions", id),
    queueUpdate: (id: string) => ipcRenderer.invoke("remotes:queue-update", id),
    cancelUpdate: (id: string) => ipcRenderer.invoke("remotes:cancel-update", id),
    updateStates: () => ipcRenderer.invoke("remotes:update-states"),
    onUpdateStates: (cb: (states: Record<string, RemoteUpdateState>) => void) => listen("remotes:update-states", cb),
    onAutoUpdated: (cb: (result: RemoteUpdateResult) => void) => listen("remotes:auto-updated", cb),
    restart: (id: string) => ipcRenderer.invoke("remotes:restart", id),
    revive: (id: string) => ipcRenderer.invoke("remotes:revive", id),
    remove: (id: string, wipe: boolean) => ipcRenderer.invoke("remotes:remove", id, wipe),
    logs: (id: string) => ipcRenderer.invoke("remotes:logs", id),
    token: (id: string) => ipcRenderer.invoke("remotes:token", id),
    endpoint: (id: string) => ipcRenderer.invoke("remotes:endpoint", id),
    add: (input: ManualRemote) => ipcRenderer.invoke("remotes:add", input),
    onWake: (cb: () => void) => listen("remotes:wake", cb),
  },
  zoom: (delta: number) => ipcRenderer.invoke("app-zoom", delta),
  windowButtons: (layout: string) => ipcRenderer.send("window-buttons", layout),
  holdOpen: (on: boolean) => ipcRenderer.send("hold-open", on),
  // Over IPC and not the WebSocket: the socket may be what is failing.
  trace: {
    write: (records: TraceRecord[]) => ipcRenderer.send(TRACE_CHANNELS.window, records),
  },
  loginItem: {
    get: () => ipcRenderer.invoke(LOGIN_ITEM_CHANNELS.get),
    set: (enabled: boolean) => ipcRenderer.invoke(LOGIN_ITEM_CHANNELS.set, enabled),
  },
  links: {
    icon: (origin: string) => ipcRenderer.invoke(LINK_CHANNELS.icon, origin),
    page: (url: string) => ipcRenderer.invoke(LINK_CHANNELS.page, url),
  },
  colorMode: {
    get: () => ipcRenderer.invoke("color-mode-get"),
    set: (mode: string) => ipcRenderer.invoke("color-mode-set", mode),
  },
  update: {
    current: () => ipcRenderer.invoke(UPDATE_CHANNELS.current),
    onState: (cb: (state: UpdateState) => void) => listen(UPDATE_CHANNELS.state, cb),
    onShow: (cb: () => void) => listen(UPDATE_CHANNELS.show, cb),
    check: () => ipcRenderer.invoke(UPDATE_CHANNELS.check),
    download: () => ipcRenderer.invoke(UPDATE_CHANNELS.download),
    restart: () => ipcRenderer.invoke(UPDATE_CHANNELS.restart),
    releases: () => ipcRenderer.invoke(UPDATE_CHANNELS.releases),
    dismiss: () => ipcRenderer.invoke(UPDATE_CHANNELS.dismiss),
    cancel: () => ipcRenderer.invoke(UPDATE_CHANNELS.cancel),
  },
  browser: {
    ready: () => ipcRenderer.invoke(CHANNELS.ready),
    unready: () => ipcRenderer.send(CHANNELS.unready),
    setPages: (pages: unknown) => ipcRenderer.send(CHANNELS.pages, pages),
    onAgents: (cb: (say: AgentsSay) => void) => listen(CHANNELS.agents, cb),
    allow: (given: GivenLeave) => ipcRenderer.invoke(CHANNELS.allow, given),
    refuse: (no: RefusedLeave) => ipcRenderer.invoke(CHANNELS.refuse, no),
    wrote: (machine: string, sessions: string[]) => ipcRenderer.send(CHANNELS.wrote, machine, sessions),
    answerLeave: (id: string, answer: LeaveAnswer | "unknown") => ipcRenderer.invoke(CHANNELS.answerLeave, id, answer),
    revoke: (machine: string, sessionId: string) => ipcRenderer.invoke(CHANNELS.revoke, machine, sessionId),
    forgetLeave: (machine: string, sessionId: string) => ipcRenderer.invoke(CHANNELS.forgetLeave, machine, sessionId),
    expect: (page: ExpectedPage) => ipcRenderer.invoke(CHANNELS.expect, page),
    hold: (tab: string, act: HoldAct) => ipcRenderer.invoke(CHANNELS.hold, tab, act),
    setCommands: (list: unknown) => ipcRenderer.send(CHANNELS.commands, list),
    setKeyboardLayout: (layout: unknown) => ipcRenderer.send(CHANNELS.keyboardLayout, layout),
    onCommand: (cb: (id: string) => void) => listen(CHANNELS.command, cb),
    onOpenTab: (cb: (request: OpenTabRequest) => void) => listen(CHANNELS.openTab, cb),
    onCloseTab: (cb: (request: CloseTabRequest) => void) => listen(CHANNELS.closeTab, cb),
    answerCloseTab: (answer: CloseTabAnswer) => ipcRenderer.send(CHANNELS.closedTab, answer),
    onDownload: (cb: (download: DownloadInfo) => void) => listen(CHANNELS.downloads, cb),
    downloadAction: (id: string, action: DownloadAction) => ipcRenderer.invoke(CHANNELS.downloadAction, id, action),
    onPrompt: (cb: (prompt: PagePrompt) => void) => listen(CHANNELS.prompt, cb),
    onHeldBack: (cb: (held: HeldBack) => void) => listen(CHANNELS.heldBack, cb),
    onPromptGone: (cb: (id: string) => void) => listen(CHANNELS.promptGone, cb),
    answer: (id: string, value: PromptAnswer) => ipcRenderer.send(CHANNELS.answer, id, value),
    setSitePermissions: (decisions: SitePermissions) => ipcRenderer.send(CHANNELS.sitePermissions, decisions),
    setCertificateExceptions: (hosts: string[]) => ipcRenderer.send(CERT_EXCEPTIONS_CHANNEL, hosts),
    onResponsive: (cb: (state: Responsiveness) => void) => listen(CHANNELS.responsive, cb),
    onPressed: (cb: (webContentsId: number) => void) => listen(CHANNELS.pressed, cb),
    clearSite: (origin: string, incognito: boolean) => ipcRenderer.invoke(CHANNELS.clearSite, origin, incognito),
    clearData: (request: ClearRequest) => ipcRenderer.invoke(CHANNELS.clearData, request),
    onAgentInput: (cb: (input: AgentInput) => void) => listen(CHANNELS.agentInput, cb),
    onAgentDoing: (cb: (doing: AgentDoing) => void) => listen(CHANNELS.agentDoing, cb),
    kill: (webContentsId: number) => ipcRenderer.invoke(CHANNELS.kill, webContentsId),
    print: (webContentsId: number) => ipcRenderer.invoke(CHANNELS.print, webContentsId),
    toggleDevTools: (webContentsId: number) => ipcRenderer.invoke(CHANNELS.devtools, webContentsId),
    snapshot: (webContentsId: number) => ipcRenderer.invoke(CHANNELS.snapshot, webContentsId),
    prepareRestore: (token: string, entriesJson: string, index: number, machine: string | null) =>
      ipcRenderer.invoke(CHANNELS.prepareRestore, token, entriesJson, index, machine),
    favicon: (url: string, incognito = false, page = "") => ipcRenderer.invoke(CHANNELS.favicon, url, incognito, page),
    memoryPressure: () => ipcRenderer.invoke(CHANNELS.memoryPressure),
    safeStart: () => ipcRenderer.invoke(CHANNELS.safeStart),
    importCookies: (cookies: unknown) => ipcRenderer.invoke(CHANNELS.importCookies, cookies),
    setMachines: (machines: unknown) => ipcRenderer.invoke(CHANNELS.machines, machines),
    reportGuest: (tab: string, webContentsId: number) => ipcRenderer.send(CHANNELS.pageGuest, tab, webContentsId),
    reportMachine: (webContentsId: number, machine: string | null) =>
      ipcRenderer.send(CHANNELS.guestMachine, webContentsId, machine),
    onMount: (cb: (request: MountRequest) => void) => listen(CHANNELS.mount, cb),
    signIn: (request: SignInRequest) => ipcRenderer.invoke(CHANNELS.signIn, request),
    abortSignIn: (state: string) => ipcRenderer.invoke(CHANNELS.signInAbort, state),
  },
});
