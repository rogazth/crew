import { startBadge } from "./badge";
import { followGestures } from "./gesturesOfBots";
import { followChats } from "./newsOfChats";
import { followServices } from "./newsOfServices";
import { startNotices } from "./notices";

let started = false;

/** From here on, what happens in any workspace, on any machine, is told (docs/ARCHITECTURE.md, "Notices"). What was so already is not. */
export function startNews() {
  if (started) return;
  started = true;
  startNotices();
  startBadge();
  followChats();
  followServices();
  followGestures();
}
