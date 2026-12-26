import { contextBridge, ipcRenderer } from "electron";
import { AGENT_HAS, FORM_TYPED, FRAME_PRESSED, LEAVE, LEAVE_AGAIN, PAGE_DIALOG, type DialogAnswer, type DialogKind } from "../../src/lib/browser/bridge";
import { watchCopying } from "./copying";
import { watchFormInput } from "./form-input";
import { ignoreWindowClose } from "./guest-close";
import { firefoxUserAgent } from "./identity";
import { keepPresses } from "./frame-presses";
import { watchLeaving } from "./leave";
import { askOverPage } from "./page-dialogs";
import { quietPrint } from "./printing";
import { passForFirefoxOnSignIn } from "./sign-in";

contextBridge.executeInMainWorld({ func: ignoreWindowClose });
contextBridge.executeInMainWorld({ func: passForFirefoxOnSignIn, args: [firefoxUserAgent()] });
// A half-filled form keeps its page loaded; the window hears of it once per document.
watchFormInput(
  window,
  () => navigator.userActivation?.isActive !== false,
  () => {
    ipcRenderer.sendToHost(FORM_TYPED);
    ipcRenderer.send(FORM_TYPED);
  },
);
const isAgents = () => ipcRenderer.sendSync(AGENT_HAS) === true;
watchCopying(window, isAgents);
if (window !== window.top) keepPresses(window, () => ipcRenderer.sendSync(FRAME_PRESSED) === true);
contextBridge.executeInMainWorld({ func: quietPrint, args: [isAgents] });
contextBridge.executeInMainWorld({
  func: askOverPage,
  args: [(type: DialogKind, text: string, value: string) => ipcRenderer.sendSync(PAGE_DIALOG, { type, text, value }) as DialogAnswer | null],
});
watchLeaving(
  window,
  (listener) => ipcRenderer.on(LEAVE, listener),
  () => ipcRenderer.sendToHost(LEAVE_AGAIN),
);
