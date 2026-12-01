// Every setting the engine holds, each defined beside what it means. A new one
// goes here, so a global one is known from its first reconciliation; one whose
// key depends on something (a provider's install method) is defined where it is used.
import { botAvatarSetting } from "../botAvatar";
import { browserPrefsSetting } from "../browserPrefs";
import { userAccessSetting } from "../browser/access";
import { certificateExceptionsSetting } from "../browser/certificates";
import { sitePermissionsSetting } from "../browser/permissions";
import { chatTextSetting } from "../chatText";
import { compactWindow, contextCap } from "../contextLimits";
import { keybindingsSetting } from "../keybindings";
import { notificationPrefsSetting } from "../notificationPrefs";
import { sessionAccess } from "../permissions";
import { defaultAgentSetting, lastAgentsSetting } from "../providers";
import { retention } from "../retention";
import { serverChoicesSetting } from "../serverChoices";
import { terminalPrefsSetting } from "../terminalPrefs";
import { alertsSetting, ringsSetting } from "../usage";
import type { SettingDef } from "./define";

export const ALL_SETTINGS: SettingDef<never>[] = [
  // Yours wherever you work.
  retention,
  compactWindow,
  contextCap,
  sessionAccess,
  defaultAgentSetting,
  lastAgentsSetting,
  chatTextSetting,
  botAvatarSetting,
  terminalPrefsSetting,
  browserPrefsSetting,
  certificateExceptionsSetting,
  userAccessSetting,
  alertsSetting,
  ringsSetting,
  serverChoicesSetting,
  // This computer's.
  keybindingsSetting,
  notificationPrefsSetting,
  sitePermissionsSetting,
] as unknown as SettingDef<never>[];

export const GLOBAL_KEYS: string[] = ALL_SETTINGS.filter((def) => def.scope === "global").map((def) => def.key);
