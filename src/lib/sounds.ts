import bubble from "../assets/sounds/bubble.wav";
import popDown from "../assets/sounds/pop-down.wav";
import popUp from "../assets/sounds/pop-up.wav";
import thud from "../assets/sounds/thud.wav";
import { beep } from "./host";
import type { NoticeKind, SoundId } from "./noticePrefs";
import { DESIGNS } from "./pretend";

const OWN: Partial<Record<SoundId, string>> = { "pop-up": popUp, "pop-down": popDown, thud, bubble };

/** What another family has for each kind of news, while one is tried (soundFamily.pretend.ts). Null in a release. */
let tried: Partial<Record<NoticeKind, string>> | null = null;
export const trySounds = (next: typeof tried) => void (tried = next);

if (DESIGNS) void import("./soundFamily.pretend").then(({ begin }) => begin());

/** Plays one at a volume of 0 to 100, for that kind of news. A browser stays silent until the page was pressed once; Electron does not ask for it. */
export function playSound(sound: SoundId, volume: number, news?: NoticeKind) {
  if (sound === "system" && volume > 0) return beep();
  const url = OWN[sound] && ((news && tried?.[news]) ?? OWN[sound]);
  if (!url || volume <= 0) return;
  const audio = new Audio(url);
  audio.volume = Math.min(1, volume / 100);
  void audio.play().catch(() => {});
}
