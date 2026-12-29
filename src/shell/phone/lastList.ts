import { sayWordsShown } from "../../kit/ahead";
import { envsOf } from "../../lib/client/registry";
import { matches, PHONE } from "../../lib/media";
import { PHONE_RELEASE } from "../../lib/phoneHost";
import { usePinned } from "../../state/pinned";
import { usePlans } from "../../state/plans";
import { useSessions } from "../../state/sessions";
import { useWorkspaces } from "../../state/workspaces";
import { copyOf } from "./copies";

/** Read by dev/phone/last.js. */
const KEY = "crew:last-list";
/** By then what is there is shown, whatever is missing. */
const LATE_MS = 4000;

const listNow = () => document.querySelector<HTMLElement>("#root .win-list");

/** How the list looks from its start, whatever is over it. */
function keep() {
  const list = listNow();
  if (!matches(PHONE) || !list || !isWhole(list)) return;
  const side = list.closest<HTMLElement>(".win-side")!;
  const { face } = copyOf(side);
  const drawn = side.querySelectorAll("canvas");
  face.querySelectorAll("canvas").forEach((one, at) => {
    const from = drawn[at]!;
    if (!from.dataset.shows) return one.remove();
    const picture = new Image(from.offsetWidth, from.offsetHeight);
    picture.className = one.className;
    picture.src = from.toDataURL("image/webp");
    one.replaceWith(picture);
  });
  // Its other half is the settings.
  const [mine, ...others] = face.querySelector(".win-turn")!.children;
  mine!.removeAttribute("inert");
  for (const other of others) other.remove();
  for (const one of face.querySelectorAll("[data-held]")) one.removeAttribute("data-held");
  const win = side.closest(".win")!.cloneNode() as HTMLElement;
  win.dataset.peek = "yes";
  delete win.dataset.settings;
  win.append(face);
  try {
    localStorage.setItem(KEY, JSON.stringify({ name: PHONE_RELEASE, wide: innerWidth, html: win.outerHTML }));
  } catch {
    // With no room for it the next start has none.
    localStorage.removeItem(KEY);
  }
}

/** Who is in it is known. */
function isKnown(): boolean {
  const { activeId } = useWorkspaces.getState();
  return !!activeId && !!useSessions.getState().lists[activeId] && !!usePinned.getState()[activeId];
}

/** A machine said how its plans are used, though it is nothing. */
const isUsageKnown = () => envsOf(useWorkspaces.getState().activeId!).some((envId) => usePlans.getState()[envId]);

/** Those in sight have their faces too. */
const isWhole = (list: Element) =>
  isKnown() && [...list.querySelectorAll("[data-bot-face]")].every((face) => face.querySelector("canvas[data-shows]") || face.getBoundingClientRect().top > innerHeight);

/** An app of a phone opens on what it had, and so does this one: the list as it was left is there until the real one is, whole, and not a piece at a time. */
export function startLastList() {
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && keep());
  const last = document.getElementById("last-list");
  if (!last) return;
  const until = performance.now() + LATE_MS;
  const hadUsage = last.querySelector(".phone-usage") !== null;
  const leave = () => {
    last.remove();
    removeEventListener("pointerdown", touched, true);
    sayWordsShown();
  };
  // A finger goes through it to the real one, which has to be seen answering.
  const touched = ({ target }: Event) => (isKnown() || (target as Element).closest("button, a")) && leave();
  const look = () => {
    if (!last.isConnected) return;
    const list = listNow();
    if ((list && isWhole(list) && (!hadUsage || isUsageKnown())) || performance.now() > until) leave();
    else requestAnimationFrame(look);
  };
  addEventListener("pointerdown", touched, true);
  look();
}
