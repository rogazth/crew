/** The `*.pretend.ts` that are designs and make up nothing, by where they are in src: what DESIGNS (pretend.ts) may ask for. Any other is acted out, and
 *  is empty in the phone's page (vite.config.ts). A sample is not a design, even if it is only seen when it is chosen. */
export const DESIGN_FILES: readonly string[] = [
  "features/chat/composer/TeamMenu.pretend.tsx",
  "features/chat/composer/teamLook.pretend.ts",
  "features/face/whichEditor.pretend.ts",
  "features/settings/appearance/Appearance.pretend.tsx",
  "features/settings/appearance/Compact.pretend.tsx",
  "features/settings/appearance/Sample.pretend.tsx",
  "features/settings/appearance/Stage.pretend.tsx",
  "features/settings/appearance/ThemeArt.pretend.tsx",
  "features/settings/appearance/look.pretend.ts",
  "features/settings/appearance/options.pretend.ts",
  "features/settings/notifications/Notifications.pretend.tsx",
  "features/settings/notifications/SoundsLook.pretend.tsx",
  "features/settings/notifications/example.pretend.ts",
  "features/settings/shortcuts/ShortcutRow.pretend.tsx",
  "features/settings/shortcuts/Shortcuts.pretend.tsx",
  "lib/soundFamily.pretend.ts",
  "state/appearance.pretend.ts",
  "state/keyChoices.pretend.ts",
  "state/noticeChoices.pretend.ts",
];

const isPretend = (path: string) => /\.pretend\.tsx?$/.test(path);
export const isDesign = (path: string) => DESIGN_FILES.some((file) => path.endsWith(`/src/${file}`));
export const isActed = (path: string) => isPretend(path) && !isDesign(path);

/** Whether a build with that VITE_PRETEND has nothing in the file. */
export const isLeftOut = (path: string, pretend: string | undefined) => pretend !== "1" && (pretend === "designs" ? isActed(path) : isPretend(path));
