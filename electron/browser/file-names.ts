/** What a file from the web is called on the person's disk, and whether opening it runs it. */

import path from "node:path";

/** Marks that turn the text after them, and what is not seen at all: a name that hides what it ends in. */
// eslint-disable-next-line no-control-regex, no-misleading-character-class
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff9-\ufffb\u{e0000}-\u{e0fff}]/gu;

/**
 * The name as it reads: no hidden characters, no run of spaces to push its end out of sight, none before its extension nor at either end
 * (of the last of those Chromium makes a "_"), and no dot first, which would hide the file.
 */
export function plainName(name: string): string {
  const seen = path
    .basename(name)
    .replace(/[\\/]/g, "_")
    .replace(UNSEEN, "")
    .replace(/\s+/gu, " ")
    .replace(/^[\s.]+|(?:\s_|[\s.])+$/gu, "")
    .replace(/\s+(?=\.[^.]*$)/u, "");
  return seen || "download";
}

/** What macOS, Linux or Windows starts, installs or takes orders from when it is opened. */
const RUNS = new Set(
  (
    "app command tool terminal workflow action scpt scptd applescript osax pkg mpkg dmg prefpane mobileconfig webloc inetloc fileloc " +
    "desktop sh bash zsh fish csh ksh run appimage deb rpm flatpak flatpakref snap py pyw pyc rb pl php " +
    "exe com scr pif msi msix msp appx bat cmd ps1 psm1 vb vbs vbe js jse ws wsf wsh hta cpl msc reg lnk url scf gadget inf chm iso img vhd vhdx jar jnlp"
  ).split(" "),
);

export const runsWhenOpened = (name: string): boolean => RUNS.has(path.extname(name).slice(1).toLowerCase());
