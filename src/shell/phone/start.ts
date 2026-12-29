import { matches, onMedia, PHONE } from "../../lib/media";
import { ON_PHONE } from "../../lib/phoneHost";
import { startComingBack } from "./comeBack";
import { followKeyboard } from "./keyboard";
import { startLastList } from "./lastList";
import { startPace } from "./pace";
import { startRenewing } from "./renew";
import { startToStart } from "./toStart";
import { startTouches } from "./touches";
import { startWays } from "./ways";
import "./phone.css";

/** What the window is on a phone: the same one, with a screen for its list and another for what is opened from it. */
export function startPhone() {
  const look = () => document.documentElement.toggleAttribute("data-phone", matches(PHONE));
  look();
  onMedia(PHONE, look);
  followKeyboard();
  startTouches();
  startToStart();
  startWays();
  if (!ON_PHONE) return;
  startComingBack();
  startLastList();
  startRenewing();
  startPace();
}
