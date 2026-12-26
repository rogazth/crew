import bubble from "../assets/sounds/bubble.wav";
import popDown from "../assets/sounds/pop-down.wav";
import popUp from "../assets/sounds/pop-up.wav";
import thud from "../assets/sounds/thud.wav";
import { beep } from "./host";
import type { SoundId } from "./noticePrefs";

const OWN: Partial<Record<SoundId, string>> = { "pop-up": popUp, "pop-down": popDown, thud, bubble };

/** Plays one at a volume of 0 to 100. A browser stays silent until the page was pressed once; Electron does not ask for it. */
export function playSound(sound: SoundId, volume: number) {
  if (sound === "system" && volume > 0) return beep();
  const url = OWN[sound];
  if (!url || volume <= 0) return;
  const audio = new Audio(url);
  audio.volume = Math.min(1, volume / 100);
  void audio.play().catch(() => {});
}
