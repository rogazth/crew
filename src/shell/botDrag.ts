import { createElement, type PointerEvent as Press } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { scrollAtEdge } from "../kit/edge";
import { pull, type Held } from "../kit/pull";
import type { Place } from "../state/pinned";
import { BotHeld } from "./BotHeld";
import { matches, PHONE } from "../lib/media";
import { cellAt, cellUnder, DESK, gridHeight, gridIn, HAND, inStyle, rowUnder } from "./botLayout";
import { calm, ease, glide } from "./glide";

const LAND_MS = 180;
/** This far from the sidebar a drop puts it back. */
const AWAY = 64;

const botsOf = (box: HTMLElement) => [...box.children] as HTMLElement[];
const findBot = (within: HTMLElement, id: string) => within.querySelector<HTMLElement>(`[data-bot="${id}"]`);

function shift(element: HTMLElement, x: number, y: number) {
  const to = x || y ? `translate(${x}px, ${y}px)` : "";
  if (element.style.transform !== to) element.style.transform = to;
}

/** The bots, and what is under them in the sidebar: what makes room when one moves. */
const movable = (scroller: HTMLElement) => [...scroller.querySelectorAll<HTMLElement>("[data-bot], [data-bot-tail]")];

/** Draws what `change` does to the bots, and moves each from where it was seen to where it is. `held`: one a drag still carries. */
export function moveBots(scroller: HTMLElement, change: () => void, held?: string): Animation[] {
  const before = new Map(movable(scroller).map((element) => [element, element.getBoundingClientRect()]));
  delete scroller.dataset.arranging;
  for (const element of before.keys()) shift(element, 0, 0);
  flushSync(change);
  const timing = { duration: calm() ? 0 : LAND_MS, easing: ease() };
  const now = movable(scroller).map((element) => ({ element, was: before.get(element), is: element.getBoundingClientRect() }));
  return now.flatMap(({ element, was, is }) => {
    if (element.dataset.bot === held && held) return [];
    if (!was) return element.animate({ opacity: [0, 1] }, timing);
    const [x, y] = [was.left - is.left, was.top - is.top];
    return Math.abs(x) + Math.abs(y) < 0.1 ? [] : element.animate({ transform: [`translate(${x}px, ${y}px)`, "none"] }, timing);
  });
}

/** Ends the landing that is under way. */
let settle: (() => void) | undefined;

/**
 * A press on a bot, on the `onPointerDown` of the section they are in: pulled, it goes with the pointer to a place of the list or of the
 * grid over it, and the others make room. On a phone a finger that stays on it lifts it. Nothing draws until it is dropped: then `onDrop`, and what moved goes on from where it was.
 */
export function dragBot(press: Press<HTMLElement>, workspaceId: string, onDrop: (id: string, place: Place) => void) {
  const bot = (press.target as Element).closest<HTMLElement>("[data-bot]");
  if (!bot) return;
  const from = { x: press.clientX, y: press.clientY };
  const section = press.currentTarget;
  pull(press, bot, (lost) => lift(bot, section, from, workspaceId, onDrop, lost), true);
}

/** Where it would land: its place among those that stay there. */
type Spot = { pinned: boolean; at: number };

function lift(bot: HTMLElement, section: HTMLElement, from: { x: number; y: number }, workspaceId: string, onDrop: (id: string, place: Place) => void, lost: () => void): Held {
  settle?.();
  const id = bot.dataset.bot!;
  const scroller = section.closest<HTMLElement>(".win-list")!;
  const cells = section.querySelector<HTMLElement>("[data-bot-cells]")!;
  const rows = section.querySelector<HTMLElement>("[data-bot-rows]")!;
  const slot = section.querySelector<HTMLElement>(".bot-slot");
  const tail = [...scroller.querySelectorAll<HTMLElement>("[data-bot-tail]")];
  const place = bot.getBoundingClientRect();
  const width = section.clientWidth;
  const phone = matches(PHONE);
  const sizes = phone ? HAND : DESK;
  const grid = gridIn(width, sizes);
  const pointer = { ...from };
  const grab = { x: (from.x - place.left) / place.width, y: (from.y - place.top) / place.height };

  const box = document.createElement("div");
  box.className = "bot-held";
  box.ariaHidden = "true";
  box.inert = true;
  for (const [name, value] of Object.entries({ ...inStyle(sizes), "--row-width": `${width}px`, "--cell-width": `${grid.width}px`, "--grab-x": grab.x, "--grab-y": grab.y })) {
    box.style.setProperty(name, String(value));
  }
  const root = createRoot(box);
  flushSync(() => root.render(createElement(BotHeld, { id, workspaceId, sizes })));
  const put = (x: number, y: number) => {
    box.style.translate = `calc(${x}px - ${grab.x * 100}%) calc(${y}px - ${grab.y * 100}%)`;
  };
  const homePinned = bot.parentElement === cells;
  box.dataset.as = homePinned ? "cell" : "row";
  put(from.x, from.y);
  scroller.closest(".win")!.append(box);
  bot.dataset.lifted = "";
  scroller.dataset.arranging = "";

  /** Under a finger, where it would land. */
  const mark = document.createElement("div");
  mark.className = "bot-mark";
  mark.style.setProperty("--cell-width", `${grid.width}px`);
  if (phone) section.append(mark);
  /** The end of the list is under the line of the system, where no finger holds. */
  const foot = phone ? parseFloat(getComputedStyle(scroller).paddingBottom) : 0;

  const staying = (within: HTMLElement) => botsOf(within).filter((other) => other !== bot);
  /** The grid's room. It grows for one more row and does not shrink until the drop: the list stays still under the pointer. */
  let room = gridHeight(cells.childElementCount, grid);

  /** Null: away from the sidebar, where a drop puts it back. */
  const aim = (): Spot | null => {
    if (pointer.x > scroller.getBoundingClientRect().right + AWAY) return null;
    const ground = cells.getBoundingClientRect();
    const [x, y] = [pointer.x - ground.left, pointer.y - ground.top];
    if (y < room) return { pinned: true, at: cellUnder(x, y, staying(cells).length, grid) };
    return { pinned: false, at: rowUnder(y - room - grab.y * sizes.row, staying(rows).length, sizes) };
  };

  let drawn = "";
  const arrange = (aimed: Spot | null) => {
    const spot = aimed ?? { pinned: homePinned, at: botsOf(homePinned ? cells : rows).indexOf(bot) };
    const counts = [cells.childElementCount, rows.childElementCount] as const;
    // What the bots are may change under a drag too: one more, or one less.
    const next = [spot.pinned, spot.at, ...counts].join();
    if (next === drawn) return;
    drawn = next;
    room = Math.max(room, gridHeight(staying(cells).length + (spot.pinned ? 1 : 0), grid));
    const down = room - gridHeight(counts[0], grid);
    const all = [botsOf(cells), botsOf(rows)] as const;
    staying(cells).forEach((cell, index) => {
      const to = cellAt(spot.pinned && index >= spot.at ? index + 1 : index, grid);
      const own = cellAt(all[0].indexOf(cell), grid);
      shift(cell, to.x - own.x, to.y - own.y);
    });
    staying(rows).forEach((row, index) => {
      const to = !spot.pinned && index >= spot.at ? index + 1 : index;
      shift(row, 0, down + (to - all[1].indexOf(row)) * sizes.row);
    });
    const longer = staying(rows).length + (spot.pinned ? 0 : 1) - counts[1];
    for (const element of tail) shift(element, 0, down + longer * sizes.row);
    slot?.style.setProperty("--grown", `${room}px`);
    slot?.toggleAttribute("data-over", spot.pinned);
    box.dataset.as = spot.pinned ? "cell" : "row";
    if (!phone) return;
    const to = spot.pinned ? cellAt(spot.at, grid) : { x: 0, y: room + spot.at * sizes.row };
    mark.dataset.as = box.dataset.as;
    mark.style.transform = `translate(${cells.offsetLeft + to.x}px, ${cells.offsetTop + to.y}px)`;
    mark.animate({ opacity: [0, 1] }, LAND_MS);
  };

  // On each frame, not on each move: the list may be scrolling under a pointer that is still.
  let then = performance.now();
  let next = 0;
  const step = (now: number) => {
    if (!bot.isConnected) return lost();
    next = requestAnimationFrame(step);
    scrollAtEdge(scroller, "y", pointer.y, now - then, foot);
    then = now;
    arrange(aim());
    put(pointer.x, pointer.y);
  };
  next = requestAnimationFrame(step);

  const land = (drop: boolean) => {
    cancelAnimationFrame(next);
    const spot = drop && bot.isConnected ? aim() : null;
    const stay = spot && staying(spot.pinned ? cells : rows);
    const moves = moveBots(
      scroller,
      () => {
        if (spot) onDrop(id, { pinned: spot.pinned, after: stay![spot.at - 1]?.dataset.bot ?? null });
      },
      id,
    );
    mark.remove();
    slot?.style.removeProperty("--grown");
    delete bot.dataset.lifted;
    const real = findBot(section, id);
    const finish = () => {
      settle = undefined;
      stop();
      for (const move of moves) move.finish();
      box.remove();
      // Not while React is drawing.
      setTimeout(() => root.unmount());
      if (real) delete real.dataset.lifted;
    };
    let stop = () => {};
    settle = finish;
    if (!real) return finish();
    real.dataset.lifted = "";
    if (spot) real.focus({ preventScroll: true });
    box.dataset.as = real.parentElement === cells ? "cell" : "row";
    if (real.getAttribute("aria-current") === "page") box.dataset.open = "";
    box.dataset.landing = "";
    const start = { ...pointer };
    stop = glide(
      LAND_MS,
      (at) => {
        const goal = real.getBoundingClientRect();
        const [x, y] = [goal.left + grab.x * goal.width, goal.top + grab.y * goal.height];
        put(start.x + (x - start.x) * at, start.y + (y - start.y) * at);
      },
      finish,
    );
  };

  return {
    to: (x, y) => {
      pointer.x = x;
      pointer.y = y;
    },
    land,
  };
}
