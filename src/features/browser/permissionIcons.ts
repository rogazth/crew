import type { IconName } from "../../kit/Icon";
import type { SitePermission } from "../../lib/browser/permissions";

export const PERMISSION_ICON: Record<SitePermission, IconName> = {
  camera: "camera",
  microphone: "microphone",
  notifications: "notifications",
  geolocation: "location",
  "clipboard-read": "copy",
  "local-apps": "laptop",
  "machine-apps": "server",
  "local-network": "web",
};
