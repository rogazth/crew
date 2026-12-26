import type { PointerEvent as Press } from "react";
import { flushSync } from "react-dom";
import { pull, type Held } from "../kit/pull";
import { togglePanel } from "../state/frame";
import { matches, TIGHT } from "../state/media";
import { moveTab, type TabSide } from "../state/tabs";
import { glide } from "./glide";
import { GAP, INSET, placeAt } from "./tabLayout";
import { goOn, LAND_MS, rowIn, tabsOf, whereIs, type Row } from "./tabMoves";
import { endScroll } from "./tabScroll";

/** How far under a strip a tab still lands where the pointer is in it. */
const UNDER = 16;
/** Held this near an end of a strip that scrolls, it scrolls, faster the nearer: up to this much each millisecond. */
const EDGE = 40;
const FASTEST = 0.8;
/** Held this near the window's right edge for this long, it opens the right side. */
const DOOR = 48;
const DOOR_MS = 350;

/** One of the two strips on the page. */
type Lane = Row & { side: TabSide; whole: HTMLElement };

const lanesOf = (win: HTMLElement): Lane[] =>
  ([["middle", ".win-main"], ["right", ".win-panel"]] as const).map(([side, name]) => {
    const whole = win.querySelector<HTMLElement>(name)!;
    return { side, whole, ...rowIn(whole) };
  });
const findTab = (list: HTMLElement, key: string) => tabsOf(list).find((tab) => tab.dataset.tab === key);
const openNewTab = (list: HTMLElement) => list.querySelector<HTMLElement>("[data-tab=new]:has([aria-selected=true])");

function shift(element: HTMLElement, by: number) {
  const to = by ? `translateX(${by}px)` : "";
  if (element.style.transform !== to) element.style.transform = to;
}

/** What the pointer carries: the tab as it is drawn, over everything. */
function carry(tab: HTMLElement, width: number): HTMLElement {
  const box = document.createElement("div");
  box.className = "win-held";
  box.ariaHidden = "true";
  box.style.width = `${width}px`;
  box.append(copyOf(tab));
  return box;
}

function copyOf(tab: HTMLElement): HTMLElement {
  const copy = tab.cloneNode(true) as HTMLElement;
  copy.removeAttribute("style");
  copy.removeAttribute("data-tab");
  copy.removeAttribute("data-lifted");
  return copy;
}

/** Ends the landing that is under way. */
let settle: (() => void) | undefined;

/**
 * A press on a tab, on its `onPointerDown`: pulled, the tab lifts and goes where the pointer does, to a place of either strip. The
 * tabs there make room. Nothing draws until it is dropped: then `moveTab`, and what moved goes on from where it was to where it is.
 * Escape, or a drop outside both sides, puts everything back.
 */
export function dragTab(press: Press<HTMLElement>, workspaceId: string, key: string) {
  const tab = press.currentTarget.closest<HTMLElement>("[data-tab]")!;
  const from = { x: press.clientX, y: press.clientY };
  pull(press, tab, (lost) => lift(tab, from, workspaceId, key, lost));
}

function lift(tab: HTMLElement, from: { x: number; y: number }, workspaceId: string, key: string, lost: () => void): Held {
  settle?.();
  const win = tab.closest<HTMLElement>(".win")!;
  const lanes = lanesOf(win);
  const home = lanes.find((lane) => lane.list.contains(tab))!;
  const place = tab.getBoundingClientRect();
  const { width } = place;
  const scrolled = home.list.scrollLeft;
  const pointer = { ...from };
  let door: ReturnType<typeof setTimeout> | undefined;
  /** The right side was closed, and opened to drop the tab in it. */
  let letIn = false;

  const box = carry(tab, width);
  const corner = () => ({ x: place.left + pointer.x - from.x, y: place.top + pointer.y - from.y });
  const put = (x: number, y: number) => {
    box.style.transform = `translate(${x}px, ${y}px)`;
  };
  put(place.left, place.top);
  win.append(box);
  tab.dataset.lifted = "";
  win.dataset.dragging = "";

  /** Where the tab would land: its place among the tabs that stay in that strip. */
  const aim = (): { lane: Lane; at: number } | null => {
    const lane = lanes.findLast(({ side, whole }) => (side === "middle" || win.dataset.panel !== "off") && pointer.x >= whole.getBoundingClientRect().left);
    if (!lane) return null;
    const bar = lane.list.getBoundingClientRect();
    if (pointer.y > bar.bottom + UNDER) return { lane, at: lane === home ? tabsOf(home.list).indexOf(tab) : Infinity };
    return { lane, at: placeAt(staying(lane).map((other) => other.offsetWidth), corner().x - bar.left + lane.list.scrollLeft) };
  };

  /** The tabs that would be beside it there. It takes the place of the other side's open new tab. */
  const staying = (lane: Lane) => {
    const leaves = lane === home ? null : openNewTab(lane.list);
    return tabsOf(lane.list).filter((other) => other !== tab && other !== leaves);
  };

  /** A strip's tabs, with room at `at`, or with none. */
  const arrange = (lane: Lane, at: number | null) => {
    const stay = at === null ? tabsOf(lane.list).filter((other) => other !== tab) : staying(lane);
    let next = INSET;
    const to = stay.map((other, index) => {
      if (index === at) next += width + GAP;
      const by = next - other.offsetLeft;
      next += other.offsetWidth + GAP;
      return by;
    });
    if (at !== null && at >= stay.length) next += width + GAP;
    const box = lane.plus.parentElement!;
    const held = tabsOf(lane.list).at(-1)!;
    const gap = `${Math.max(0, next - GAP - held.offsetLeft - held.offsetWidth)}px`;
    const last = box.clientWidth - lane.plus.offsetWidth;
    const plus = Math.min(next - INSET, last) - lane.plus.offsetLeft;
    stay.forEach((other, index) => shift(other, to[index]!));
    shift(lane.plus, plus);
    // The strip fades where they no longer fit (shell.css, --over).
    if (box.style.getPropertyValue("--gap") !== gap) box.style.setProperty("--gap", gap);
    for (const other of tabsOf(lane.list)) other.toggleAttribute("data-leaves", other !== tab && !stay.includes(other));
  };

  const scrollAtEdge = ({ list }: Lane, ms: number) => {
    if (list.scrollWidth <= list.clientWidth) return;
    const { left, right, bottom } = list.getBoundingClientRect();
    if (pointer.y > bottom + UNDER) return;
    const past = Math.max(0, pointer.x - (right - EDGE)) - Math.max(0, left + EDGE - pointer.x);
    if (past) list.scrollLeft += Math.max(-1, Math.min(1, past / EDGE)) * FASTEST * ms;
  };

  const waitAtDoor = () => {
    const near = win.dataset.panel === "off" && pointer.x > win.clientWidth - DOOR;
    if (!near) {
      clearTimeout(door);
      door = undefined;
    } else
      door ??= setTimeout(() => {
        letIn = true;
        togglePanel(matches(TIGHT));
      }, DOOR_MS);
  };

  // On each frame, not on each move: a strip may be scrolling or sliding under a pointer that is still.
  let then = performance.now();
  let next = 0;
  const step = (now: number) => {
    if (!tab.isConnected) return lost();
    next = requestAnimationFrame(step);
    const target = aim();
    if (target) scrollAtEdge(target.lane, Math.max(0, now - then));
    then = now;
    for (const lane of lanes) {
      const at = target ? (lane === target.lane ? target.at : null) : lane === home ? tabsOf(home.list).indexOf(tab) : null;
      arrange(lane, at);
    }
    put(corner().x, corner().y);
    waitAtDoor();
  };
  next = requestAnimationFrame(step);

  const land = (drop: boolean) => {
    cancelAnimationFrame(next);
    clearTimeout(door);
    const target = drop && tab.isConnected ? aim() : null;
    const start = corner();
    const before = lanes.map(whereIs);
    delete win.dataset.dragging;
    for (const { list, plus } of lanes) {
      plus.parentElement!.style.removeProperty("--gap");
      for (const moved of [...tabsOf(list), plus]) {
        shift(moved, 0);
        moved.removeAttribute("data-leaves");
      }
    }
    flushSync(() => {
      if (target) moveTab(workspaceId, key, target.lane.side, target.at);
      if (letIn && target?.lane.side !== "right") togglePanel(matches(TIGHT));
    });
    if (target) for (const { list } of lanes) endScroll(list);
    else home.list.scrollLeft = scrolled;

    const real = findTab((target?.lane ?? home).list, key);
    if (!real) return box.remove();
    real.dataset.lifted = "";
    const button = real.querySelector<HTMLElement>("[role=tab]")!;
    if (target) button.focus({ preventScroll: true });
    const moves = lanes.flatMap((lane, index) => goOn(lane, before[index]!, { tab: real, width }));

    box.replaceChildren(copyOf(real));
    box.dataset.landing = button.ariaSelected === "true" ? "open" : "";
    const finish = () => {
      settle = undefined;
      stop();
      for (const move of moves) move.finish();
      box.remove();
      delete real.dataset.lifted;
    };
    const stop = glide(
      LAND_MS,
      (at) => {
        if (!real.isConnected) return finish();
        const goal = real.getBoundingClientRect();
        put(start.x + (goal.left - start.x) * at, start.y + (goal.top - start.y) * at);
        box.style.width = `${goal.width}px`;
      },
      finish,
    );
    settle = finish;
  };

  return {
    to: (x, y) => {
      pointer.x = x;
      pointer.y = y;
    },
    land,
  };
}
