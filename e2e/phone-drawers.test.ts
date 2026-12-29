// The drawers of a phone are cards of a pile: what opens from one takes its place, that one going down as the other comes up, and going back
// undoes it. They are looked at frame by frame, for nothing of them ever goes to a side and what is behind stays as dim.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Locator, Page } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, waitFor, type Crew } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";
import { shotOf } from "./pictures.ts";

let crew: Crew;
let opened: Phone;
let phone: Page;

before(async () => {
  crew = await launchCrew();
  await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name: "Trips", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
  opened = await openPhone(crew);
  phone = opened.page;
});

after(async () => {
  await opened?.close();
  await crew?.close();
});

type Frame = { at: number; veil: number; /** What is seen of each card, by its name. */ cards: Record<string, number>; aside: string[] };
/** One card's translate: from when it was asked to move until that is over. */
type Shift = { name: string; from: number; until: number };

/** Every frame of what a press does, until the drawers are still, and every translate of a card. A long task on the page can eat the frames in
 *  between; the translates still say whether the one that leaves and the one that comes share the time. */
async function watch(press: () => Promise<unknown>): Promise<{ frames: Frame[]; shifts: Shift[] }> {
  await phone.evaluate(() => {
    const frames: Frame[] = [];
    const shifts: Shift[] = [];
    const was = new Map<Element, number>();
    const start = performance.now();
    let on = true;
    const hear = (event: Event) => {
      const card = event.target;
      if (!(card instanceof HTMLElement) || !card.matches("[data-drawer] > .floats, [data-drawer] > [role=dialog]")) return;
      // A popup is sent up on its own (drawers.ts): that is an animation with no name. A named one is not the card.
      if (event instanceof AnimationEvent) {
        if (event.animationName) return;
      } else if (!(event instanceof TransitionEvent) || (event.propertyName !== "translate" && event.propertyName !== "transform")) return;
      const at = performance.now() - start;
      // Long enough to share the time with the other card. The delay is inside it.
      shifts.push({ name: card.ariaLabel || card.getAttribute("role") || "?", from: at, until: at + 480 });
    };
    document.addEventListener("transitionrun", hear, true);
    document.addEventListener("animationstart", hear, true);
    const look = () => {
      const aside: string[] = [];
      const cards: Record<string, number> = {};
      document.querySelectorAll<HTMLElement>("[data-drawer] > .floats, [data-drawer] > [role=dialog]").forEach((card) => {
        const top = card.getBoundingClientRect().top;
        if (card.checkVisibility()) cards[`${card.ariaLabel || card.getAttribute("role") || "?"}${card.dataset.copy ? " (gone)" : ""}`] = Math.round(Math.max(0, innerHeight - top));
        for (const one of [card, ...card.querySelectorAll("*")]) {
          if (!one.checkVisibility()) continue;
          const { left, width } = one.getBoundingClientRect();
          // Its middle: what only grows or shrinks where it is goes nowhere.
          const x = left + width / 2;
          const before = was.get(one);
          if (before !== undefined && Math.abs(before - x) > 0.5) aside.push(`${one.tagName}.${one.getAttribute("class")?.slice(0, 40)}: ${before} > ${x}`);
          was.set(one, x);
        }
      });
      const veil = document.querySelector(".drawer-veil");
      frames.push({ at: Math.round(performance.now() - start), veil: veil ? Number(getComputedStyle(veil).opacity) : 0, cards, aside });
      if (on) requestAnimationFrame(look);
    };
    look();
    (window as unknown as { stopLooking: () => { frames: Frame[]; shifts: Shift[] } }).stopLooking = () => {
      on = false;
      document.removeEventListener("transitionrun", hear, true);
      document.removeEventListener("animationstart", hear, true);
      return { frames, shifts };
    };
  });
  await press();
  await phone.waitForTimeout(900);
  const watched = await phone.evaluate(() => (window as unknown as { stopLooking: () => { frames: Frame[]; shifts: Shift[] } }).stopLooking());
  if (process.env.E2E_SHOW_FRAMES) console.log(watched.frames.filter((_, at) => at % 3 === 0).map((frame) => JSON.stringify(frame)).join("\n"));
  return watched;
}

/** The two that were on screen at once, or whose translates share the time when a frame of that was missed. */
const together = (shifts: Shift[]) => shifts.some((one, at) => shifts.slice(at + 1).some((other) => other.name !== one.name && one.from < other.until && other.from < one.until));

/** One card took the place of another: two were seen at once, neither went to a side, and what is behind was as dim all along. */
async function turns(what: string, press: () => Promise<unknown>) {
  const { frames, shifts } = await watch(press);
  const seen = (cards: Record<string, number>) => Object.values(cards).filter((high) => high > 0).length;
  const onScreen = new Set(frames.flatMap(({ cards }) => Object.entries(cards).filter(([, high]) => high > 0).map(([name]) => name)));
  const both = frames.some(({ cards }) => seen(cards) === 2) || together(shifts.filter(({ name }) => [...onScreen].some((one) => one === name || one.startsWith(`${name} `))));
  assert.deepEqual(frames.flatMap(({ aside }) => aside).slice(0, 5), [], `${what}: nothing goes to a side`);
  assert.ok(frames.every(({ veil }) => veil === 1), `${what}: what is behind stays as dim`);
  assert.ok(both, `${what}: one goes as the other comes (${shifts.map(({ name, from }) => `${name}@${Math.round(from)}`).join(", ") || "no shift"})`);
  assert.equal(seen(frames.at(-1)!.cards), 1, `${what}: one is left`);
}

/** Nothing of the drawer on top is marked but what is chosen, and the keyboard was not called. */
async function plain(what: string) {
  const { focus, lit } = await phone.evaluate(() => {
    const card = [...document.querySelectorAll("[data-drawer]:not([data-under])")].at(-1)!;
    const lines = [...card.querySelectorAll<HTMLElement>("[data-glide], [role=option], [role^=menuitem].group\\/item, [data-lit]")].filter((one) => one.checkVisibility());
    return { focus: document.activeElement!.matches("input, textarea, [role^=menuitem], [role=option]"), lit: lines.filter((one) => one.matches("[data-glide]") || getComputedStyle(one).backgroundColor !== "rgba(0, 0, 0, 0)").map((one) => one.textContent) };
  });
  assert.deepEqual(lit, [], `${what}: no line is lit`);
  assert.equal(focus, false, `${what}: the drawer has the focus, not a line nor a search`);
}

const back = () => phone.locator(".drawer-back:visible").last().tap();
const none = () => waitFor(async () => (await phone.locator("[data-drawer]").count()) === 0 && (await phone.locator(".drawer-veil[data-on]").count()) === 0, { message: "none is open" });
/** Over the highest of them. */
const outside = () => phone.touchscreen.tap(195, 5);
const button = (name: string, of: Page | Locator = phone) => of.getByRole("button", { name, exact: true });
const line = (name: string) => phone.getByRole("menuitem", { name, exact: true });

test("Apps, and what can be added", async () => {
  await button("Trips", phone.getByRole("complementary", { name: "Sidebar" })).tap();
  await button("Apps").tap();
  await line("Add new").waitFor();
  await phone.waitForTimeout(700);
  await plain("Apps");
  await turns("Add new", () => line("Add new").tap());
  await plain("Add new");
  await turns("back to Apps", back);
  await plain("Apps again");
  await turns("Add new, again", () => line("Add new").tap());
  await outside();
  await none();
});

test("a line is lit only while it is pressed", async () => {
  await phone.getByRole("button", { name: /^Model:/ }).tap();
  const model = phone.getByRole("option").filter({ visible: true }).first();
  await model.waitFor();
  await phone.waitForTimeout(700);
  await plain("Model");
  const ground = () => model.evaluate((row) => getComputedStyle(row).backgroundColor);
  const { x, y } = (await model.boundingBox())!;
  const finger = await phone.context().newCDPSession(phone);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: number) => finger.send("Input.dispatchTouchEvent", { type, touchPoints: at === undefined ? [] : [{ x: x + 60, y: at }] });
  await touch("touchStart", y + 12);
  await waitFor(async () => (await ground()) !== "rgba(0, 0, 0, 0)", { message: "it is lit under the finger" });
  // Up: the list's scroll, and not the drawer's way down.
  for (const by of [10, 20, 30, 40]) await touch("touchMove", y + 12 - by);
  await touch("touchEnd");
  await waitFor(async () => (await ground()) === "rgba(0, 0, 0, 0)", { message: "it is not once the finger is gone" });
  await plain("Model, scrolled");
  // It gave a little to the finger, over the little there is outside.
  await phone.waitForTimeout(600);
  await outside();
  await none();
});

test("it follows the finger, and goes as it is thrown", async () => {
  const finger = await phone.context().newCDPSession(phone);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: number) => finger.send("Input.dispatchTouchEvent", { type, touchPoints: at === undefined ? [] : [{ x: 195, y: at }] });
  await button("Apps").tap();
  await line("Add new").waitFor();
  await phone.waitForTimeout(700);
  const card = phone.locator('[data-drawer="popup"] > .floats');
  const top = () => card.evaluate((one) => one.getBoundingClientRect().top);
  const rest = await top();
  const drag = async (by: number) => {
    await touch("touchStart", rest + 20);
    for (let step = 1; step <= 6; step++) await touch("touchMove", rest + 20 + (by * step) / 6);
  };
  await drag(-120);
  await phone.waitForTimeout(60);
  assert.ok((await top()) < rest && (await top()) > rest - 25, "up it gives a little");
  await touch("touchEnd");
  await phone.waitForTimeout(700);
  assert.ok(Math.abs((await top()) - rest) < 0.5, "and comes back");
  await drag(60);
  await phone.waitForTimeout(200);
  assert.ok(Math.abs((await top()) - rest - 60) <= 1, "it is where the finger is");
  await touch("touchEnd");
  await phone.waitForTimeout(700);
  assert.ok(Math.abs((await top()) - rest) < 0.5, "a finger that stopped throws nothing");
  await drag(70);
  await touch("touchEnd");
  await none();
  // The drawer is gone before the window has come all the way back.
  await waitFor(async () => !(await behind()).marked, { message: "nothing of it is left" });
});

/** Where the window is behind them, and whether anything of its going back is left on it. */
const behind = () =>
  phone.evaluate(() => {
    const root = document.getElementById("root")!;
    const { left, top, width } = root.getBoundingClientRect();
    return { left, top, width, marked: root.hasAttribute("data-behind") || root.style.length > 0 || !!document.querySelector(".drawer-ground") };
  });
const HOME = { left: 0, top: 0, width: 390, marked: false };
/** That much of the way back: 13 px at each side, and 14 of its own over it. */
const gone = (much: number) => ({ left: 13 * much, top: (14 * much * (390 - 26 * much)) / 390, width: 390 - 26 * much, marked: true });
const BACK = gone(1);
const near = (is: Awaited<ReturnType<typeof behind>>, to: typeof HOME, what: string) => {
  for (const side of ["left", "top", "width"] as const) assert.ok(Math.abs(is[side] - to[side]) < 0.5, `${what}: ${side} ${is[side]}, not ${to[side]}`);
  assert.equal(is.marked, to.marked, what);
};

test("the window goes back a little behind them, once, and comes with the finger that closes them", async () => {
  near(await behind(), HOME, "with none");
  await button("Apps").tap();
  await line("Add new").waitFor();
  await phone.waitForTimeout(700);
  near(await behind(), BACK, "with one");
  const finger = await phone.context().newCDPSession(phone);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: number) => finger.send("Input.dispatchTouchEvent", { type, touchPoints: at === undefined ? [] : [{ x: 195, y: at }] });
  const card = phone.locator('[data-drawer="popup"] > .floats');
  const { y, height } = (await card.boundingBox())!;
  const drag = async (by: number) => {
    await touch("touchStart", y + 20);
    for (let step = 1; step <= 6; step++) await touch("touchMove", y + 20 + (by * step) / 6);
    await phone.waitForTimeout(200);
  };
  const down = height / 4;
  await drag(down);
  near(await behind(), gone(1 - down / height), "as far as the finger took it");
  await touch("touchEnd");
  await phone.waitForTimeout(700);
  near(await behind(), BACK, "let go, it goes back with its drawer");
  await drag(height * 0.75);
  await touch("touchEnd");
  await none();
  await waitFor(async () => !(await behind()).marked, { message: "nothing of it is left" });
  near(await behind(), HOME, "closed");
});

test("a drawer from another leaves the window where it is", async () => {
  await button("Apps").tap();
  await line("Add new").waitFor();
  await phone.waitForTimeout(700);
  near(await behind(), BACK, "the first");
  await phone.evaluate(() => {
    const widths = new Set<number>();
    const look = () => {
      widths.add(Math.round(document.getElementById("root")!.getBoundingClientRect().width * 2) / 2);
      if ((window as unknown as { widths?: Set<number> }).widths === widths) requestAnimationFrame(look);
    };
    (window as unknown as { widths?: Set<number> }).widths = widths;
    look();
  });
  await line("Add new").tap();
  await phone.waitForTimeout(800);
  await back();
  await phone.waitForTimeout(800);
  const widths = await phone.evaluate(() => {
    const seen = [...(window as unknown as { widths: Set<number> }).widths];
    delete (window as unknown as { widths?: Set<number> }).widths;
    return seen;
  });
  assert.deepEqual(widths, [364]);
  await outside();
  await none();
  await waitFor(async () => !(await behind()).marked, { message: "it is in its place" });
});

test("with less motion asked for, the window stays", async () => {
  await phone.emulateMedia({ reducedMotion: "reduce" });
  await button("Apps").tap();
  await line("Add new").waitFor();
  await phone.waitForTimeout(600);
  near(await behind(), HOME, "behind a drawer");
  await outside();
  await none();
  await phone.emulateMedia({ reducedMotion: "no-preference" });
});

test("what a form opens, and back to it", async () => {
  await phone.goBack();
  await button("New", phone.getByRole("complementary", { name: "Sidebar" })).tap();
  await line("New bot").waitFor();
  await phone.waitForTimeout(700);
  await plain("New");
  await turns("New bot", () => line("New bot").tap());
  const form = phone.getByRole("dialog", { name: "New bot" });
  await turns("its model", () => form.getByRole("button", { name: /^Model:/ }).tap());
  await plain("its model");
  await turns("back to the form", back);
  await turns("its permissions", () => form.getByRole("button", { name: /^Permissions:/ }).tap());
  await plain("its permissions");
  // The form may hold something half done: it stays.
  await turns("outside", outside);
  await button("Close", form).tap();
  await none();
});

test("the step that goes keeps its title and its height until it is gone", async () => {
  await button("New", phone.getByRole("complementary", { name: "Sidebar" })).tap();
  await line("New workspace").tap();
  const form = phone.getByRole("dialog", { name: "New workspace" });
  await form.getByRole("textbox").first().fill("Trips");
  await phone.waitForTimeout(700);
  /** What is said of the card before a press, and of its copy in every frame after it. */
  const goes = async (press: () => Promise<unknown>) => {
    await phone.evaluate(() => {
      const say = (card: HTMLElement) => `${card.querySelector("h2")?.textContent} ${card.offsetHeight} ${Math.round(card.getBoundingClientRect().left)}`;
      const was = say(document.querySelector<HTMLElement>("[data-drawer=dialog] > [role=dialog]")!);
      const copies = new Set<string>();
      let on = true;
      const look = () => {
        const copy = document.querySelector<HTMLElement>("[data-copy]");
        if (copy) copies.add(say(copy));
        if (on) requestAnimationFrame(look);
      };
      look();
      (window as unknown as { stopSaying: () => { was: string; copies: string[] } }).stopSaying = () => {
        on = false;
        return { was, copies: [...copies] };
      };
    });
    await press();
    await phone.waitForTimeout(900);
    return phone.evaluate(() => (window as unknown as { stopSaying: () => { was: string; copies: string[] } }).stopSaying());
  };
  const on = await goes(() => button("Continue", form).tap());
  assert.deepEqual(on.copies, [on.was]);
  const undone = await goes(() => button("Back", form).first().tap());
  assert.deepEqual(undone.copies, [undone.was]);
  assert.notEqual(undone.was, on.was);
  await button("Close", form).tap();
  await none();
});

test("a drawer with a search stays where it is as the keyboard comes and goes", async () => {
  await phone.evaluate(() => {
    // As an iPhone does: the window is as high as it was, and what is seen of it is said once the keyboard is up.
    const view = window.visualViewport!;
    let up = false;
    Object.defineProperty(view, "height", { get: () => window.innerHeight - (up ? 336 : 0) });
    (window as unknown as { keyboard: (on: boolean) => void }).keyboard = (on) => {
      up = on;
      view.dispatchEvent(new Event("resize"));
    };
  });
  const keyboard = (on: boolean) => phone.evaluate((up) => (window as unknown as { keyboard: (on: boolean) => void }).keyboard(up), on);
  await button("Trips", phone.getByRole("complementary", { name: "Sidebar" })).tap();
  // The second time it is known how high it was, and is not waited for.
  for (const time of ["the first time", "the second"]) {
    await button("Apps").tap();
    await line("Add new").tap();
    const search = phone.getByRole("dialog", { name: "Add new" }).locator("input");
    await search.waitFor();
    await phone.waitForTimeout(800);
    await search.evaluate((field) => {
      const places = new Set<string>();
      const look = () => {
        if (!field.isConnected) return;
        places.add([field.closest(".floats")!, field, document.querySelector(".win")!].map((one) => [one.getBoundingClientRect().top, one.getBoundingClientRect().height].join("+")).join(" "));
        requestAnimationFrame(look);
      };
      look();
      (window as unknown as { places: Set<string> }).places = places;
    });
    await search.tap();
    assert.ok(await search.evaluate((field) => field === document.activeElement), "it is written in");
    await phone.waitForTimeout(400);
    await keyboard(true);
    await phone.waitForTimeout(400);
    await phone.keyboard.type("nothing is called this");
    await phone.waitForTimeout(500);
    const room = await search.evaluate((field) => parseFloat(getComputedStyle(field.closest(".floats")!.querySelector("[role=menu]")!).paddingBottom));
    assert.ok(room >= 336, `${time}: the end of what is found can be brought over the keyboard`);
    await search.evaluate((field) => (field as HTMLElement).blur());
    await keyboard(false);
    await phone.waitForTimeout(800);
    const places = await phone.evaluate(() => [...(window as unknown as { places: Set<string> }).places]);
    assert.equal(places.length, 1, `${time}: ${places.join(" | ")}`);
    await outside();
    await none();
  }
});

test("nothing of the composer moves as what its + adds opens and closes", async () => {
  const add = button("Add");
  await add.evaluate((one) => {
    const row = [one, ...one.parentElement!.querySelectorAll("button, svg")];
    const places = new Set<string>();
    const look = () => {
      // In the window's own px: all of it goes back behind the drawer.
      const window = document.getElementById("root")!.getBoundingClientRect();
      const own = (px: number) => Math.round((px * innerWidth) / window.width);
      places.add(row.map((part) => [own(part.getBoundingClientRect().x - window.x), own(part.getBoundingClientRect().width)].join("+")).join(" "));
      requestAnimationFrame(look);
    };
    look();
    (window as unknown as { places: Set<string> }).places = places;
  });
  await add.tap();
  await phone.getByRole("menuitem").filter({ visible: true }).first().waitFor();
  await phone.waitForTimeout(600);
  await outside();
  await none();
  await phone.waitForTimeout(300);
  const places = await phone.evaluate(() => [...(window as unknown as { places: Set<string> }).places]);
  assert.equal(places.length, 1, places.join(" | "));
});

test("what is searched for in a drawer is cleared by a thumb, and the keyboard stays", async () => {
  await phone.getByRole("button", { name: /^Model:/ }).tap();
  const search = phone.getByRole("combobox", { name: "Search models" });
  const clear = button("Clear").filter({ visible: true });
  await search.tap();
  assert.equal(await clear.count(), 0, "there is nothing to clear");
  await phone.keyboard.type("nothing is called this");
  await search.evaluate((field) => {
    (window as unknown as { left: number }).left = 0;
    field.addEventListener("blur", () => (window as unknown as { left: number }).left++);
  });
  const { x, y, width, height } = (await clear.boundingBox())!;
  // As far from its middle as the edge of 44.
  await phone.touchscreen.tap(x + width / 2 - 20, y + height / 2 + 20);
  await waitFor(async () => (await search.inputValue()) === "", { message: "it is empty" });
  assert.equal(await clear.count(), 0);
  assert.ok(await phone.getByRole("option").filter({ visible: true }).count(), "all of them are there again");
  assert.ok(await search.evaluate((field) => field === document.activeElement && (window as unknown as { left: number }).left === 0), "it is still written in");
  await outside();
  await none();
});

test("a bot's drawer keeps nothing still as it is scrolled, what is inside it has no name of its bot, and a memory is written in a drawer of its own", async () => {
  const { id } = await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "bot", name: "Rita", provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
  await crew.request("bot_rules_save", { id, add: Array.from({ length: 14 }, (_, at) => `The ${at + 1}. thing it was told to keep in mind, long enough to take two lines of a phone`), edit: [], remove: [] });
  await phone.reload();
  await phone.locator(".win-list").waitFor({ state: "attached" });
  await phone.waitForTimeout(900);
  if ((await phone.locator(".win").getAttribute("data-peek")) !== "yes") await phone.locator(".win-main .phone-back").tap();
  await phone.locator(".win-list").getByRole("button", { name: /^Rita/ }).tap();
  await phone.locator(".phone-head").getByRole("button", { name: "Rita", exact: true }).tap();
  const profile = phone.getByRole("dialog", { name: "Rita, settings" });
  const name = profile.getByRole("heading", { name: "Rita", level: 2 });
  await name.waitFor();
  await phone.waitForTimeout(700);
  /** How far its card goes, which all of it is in, and how far to a side. */
  const scroll = () => profile.evaluate((card) => ((card.scrollTop = 200), { down: card.scrollTop, aside: card.scrollWidth - card.clientWidth }));
  const top = () => name.evaluate((one) => one.getBoundingClientRect().top);
  await phone.setViewportSize({ width: 390, height: 500 });
  await phone.waitForTimeout(600);
  const was = await top();
  const { down, aside } = await scroll();
  assert.ok(down > 0, "the card is what scrolls");
  assert.equal(await top(), was - down, "its name goes with it");
  assert.equal(aside, 0);
  await shotOf(phone, "bot-scrolled-390");
  await profile.evaluate((card) => (card.scrollTop = 0));
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.waitForTimeout(600);
  await shotOf(phone, "bot-drawer-390");

  await profile.getByRole("button", { name: /^Routines/ }).tap();
  await profile.getByRole("heading", { name: "Routines", level: 1 }).waitFor();
  assert.equal(await name.count(), 0, "Routines has its own title only");
  await shotOf(phone, "bot-routines-empty-390");
  await button("Back to Rita", profile).tap();
  await profile.getByRole("button", { name: /^Memory/ }).tap();
  await profile.getByRole("heading", { name: "Memory", level: 1 }).waitFor();
  assert.equal(await name.count(), 0, "Memory has its own title only");
  assert.equal(await button("Close", profile).count(), 0);
  await phone.waitForTimeout(400);
  await shotOf(phone, "bot-memory-390");
  const moved = await profile.evaluate((card) => ((card.scrollTop = 300), card.scrollTop));
  assert.equal(moved, 300, "and all of it scrolls");
  await shotOf(phone, "bot-memory-scrolled-390");
  await profile.evaluate((card) => (card.scrollTop = 0));

  const adds = phone.getByRole("dialog", { name: "New memory" });
  await button("Add to its memory", profile).tap();
  const field = adds.getByRole("textbox", { name: "New memory" });
  await field.waitFor();
  await waitFor(() => field.evaluate((one) => one === document.activeElement), { message: "it is written in" });
  await phone.waitForTimeout(700);
  assert.equal(await phone.locator(".writer [data-field]:focus").count(), 0);
  await shotOf(phone, "memory-new-390");
  // The keyboard of an iPhone, which goes over the window without making it smaller.
  await phone.evaluate(() => {
    const view = window.visualViewport!;
    Object.defineProperty(view, "height", { get: () => window.innerHeight - 336, configurable: true });
    view.dispatchEvent(new Event("resize"));
  });
  await field.fill("Closed on Mondays");
  await phone.waitForTimeout(700);
  for (const one of [field, button("Save", adds)]) assert.ok((await one.boundingBox())!.y + (await one.boundingBox())!.height <= 844 - 336, "over the keyboard");
  await shotOf(phone, "memory-keyboard-390");
  await phone.evaluate(() => {
    const view = window.visualViewport!;
    Object.defineProperty(view, "height", { get: () => window.innerHeight, configurable: true });
    view.dispatchEvent(new Event("resize"));
  });
  // Typed and not saved, it is asked about before it goes.
  await button("Close", adds).tap();
  await phone.getByRole("alertdialog", { name: "Discard changes?" }).getByRole("button", { name: "Keep editing" }).tap();
  await button("Save", adds).tap();
  await adds.waitFor({ state: "detached" });
  await profile.getByRole("button", { name: "Closed on Mondays" }).waitFor();
  await phone.waitForTimeout(700);

  await profile.getByRole("button", { name: "Closed on Mondays" }).tap();
  const edits = phone.getByRole("dialog", { name: "Edit memory" });
  await edits.getByRole("textbox", { name: "Memory" }).fill("Closed on Sundays");
  await phone.waitForTimeout(700);
  await shotOf(phone, "memory-edit-390");
  await button("Save", edits).tap();
  await profile.getByRole("button", { name: "Closed on Sundays" }).waitFor();
  await phone.waitForTimeout(700);
  await profile.getByRole("button", { name: "Closed on Sundays" }).tap();
  await edits.waitFor();
  await phone.waitForTimeout(700);
  await button("Close", edits).tap();
  await edits.waitFor({ state: "detached" });
  await profile.getByRole("heading", { name: "Memory", level: 1 }).waitFor();
  assert.equal(await phone.getByRole("textbox", { name: "Memory", exact: true }).count(), 0);
  assert.deepEqual(opened.errors, []);
});

/** As an iPhone does: the window stays as high, and what is covered is said by the visual viewport. */
const keyboard = (high: number) =>
  phone.evaluate((covered) => {
    const view = window.visualViewport!;
    Object.defineProperty(view, "height", { configurable: true, get: () => window.innerHeight - covered });
    view.dispatchEvent(new Event("resize"));
  }, high);

/** While the keyboard moves, and once it has, the question is not in the page: not seen, not hit, not focused, not read. */
const questionGone = async (what: string) => {
  const seen = await phone.evaluate(async () => {
    const found: number[] = [];
    const start = performance.now();
    await new Promise<void>((done) => {
      const look = () => {
        const there = document.querySelector("[role=alertdialog]");
        const hit = [0.35, 0.55, 0.75].some((part) => document.elementFromPoint(innerWidth / 2, innerHeight * part)?.closest("[role=alertdialog]"));
        if (there || hit) found.push(Math.round(performance.now() - start));
        if (performance.now() - start < 400) requestAnimationFrame(look);
        else done();
      };
      look();
    });
    return { found, focus: document.activeElement?.closest("[role=alertdialog]") !== null };
  });
  assert.deepEqual(seen.found, [], `${what}: it is not there, nor under a finger`);
  assert.equal(seen.focus, false, `${what}: it has not the focus`);
  assert.equal(await phone.getByRole("alertdialog").count(), 0, `${what}: it is not there for what reads the screen`);
};

test("the question stays away until it is asked, and the keyboard does not bring it up", async () => {
  const profile = phone.getByRole("dialog", { name: "Rita, settings" });
  const adds = phone.getByRole("dialog", { name: "New memory" });
  await button("Add to its memory", profile).tap();
  const field = adds.getByRole("textbox", { name: "New memory" });
  await field.waitFor();
  await waitFor(() => field.evaluate((one) => one === document.activeElement), { message: "it is written in" });
  await phone.waitForTimeout(700);
  await questionGone("before the keyboard");
  await keyboard(336);
  await questionGone("as the keyboard comes");
  await field.fill("Open on Tuesdays");
  await phone.waitForTimeout(300);
  await questionGone("with the keyboard up");
  await shotOf(phone, "discard-hidden-keyboard-390");
  await keyboard(0);
  await questionGone("as the keyboard goes");

  await adds.evaluate(() => {
    const went: string[] = [];
    (window as unknown as { went: string[] }).went = went;
    document.addEventListener(
      "transitionrun",
      (event) => {
        const card = event.target;
        if (!(card instanceof HTMLElement) || card.getAttribute("role") !== "alertdialog") return;
        if (event.propertyName !== "translate" && event.propertyName !== "opacity") return;
        went.push(`${event.type} ${event.propertyName}`);
      },
      true,
    );
  });
  await button("Close", adds).tap();
  const question = phone.getByRole("alertdialog", { name: "Discard changes?" });
  await question.waitFor();
  // It is drawn down first, and the move is the frame after that: the event comes once it can be read.
  const came = await phone.evaluate(async () => {
    const went = (window as unknown as { went: string[] }).went;
    const start = performance.now();
    const up = () => went.some((line) => line.startsWith("transitionrun"));
    while (!up() && performance.now() - start < 700) await new Promise((done) => requestAnimationFrame(done));
    return went.join(" ");
  });
  assert.match(came, /transitionrun/, `it comes up as the other cards do (${came})`);
  await shotOf(phone, "discard-asking-390");
  await question.getByRole("button", { name: "Keep editing" }).tap();
  const left = await phone.evaluate(async () => {
    const went = (window as unknown as { went: string[] }).went;
    const card = document.querySelector("[role=alertdialog]");
    if (!card) return went.concat("gone at once").join(" ");
    await new Promise<void>((done) => {
      const see = () => {
        if (!document.querySelector("[role=alertdialog]")) return done();
        requestAnimationFrame(see);
      };
      see();
    });
    went.push("gone");
    return went.join(" ");
  });
  assert.match(left, /(?:transitionrun \S+.*){2}gone$/, `it finishes going before it is dropped, saw ${left}`);
  await field.fill("");
  await button("Close", adds).tap();
  await adds.waitFor({ state: "detached" });
  await profile.getByRole("heading", { name: "Memory", level: 1 }).waitFor();
});

/** The bar and a title, measured from the top of the card. The pill is the bar's own. */
async function placed(card: Locator, title: Locator) {
  const [bar, name] = await Promise.all([
    card.evaluate((node) => {
      const grip = node.querySelector<HTMLElement>(".drawer-grip")!;
      const top = node.getBoundingClientRect().top;
      const before = getComputedStyle(grip, "::before");
      return { top, bar: grip.getBoundingClientRect().top - top, pill: before.top, wide: before.width, high: before.height };
    }),
    title.evaluate((node) => {
      const box = node.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom };
    }),
  ]);
  return { ...bar, titleTop: name.top - bar.top, titleBottom: name.bottom - bar.top };
}

/** A finger on the bar, far enough down that the drawer goes. */
async function pull(card: Locator) {
  const box = (await card.locator(".drawer-grip").boundingBox())!;
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(box.y + 10);
  const finger = await phone.context().newCDPSession(phone);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: number) => finger.send("Input.dispatchTouchEvent", { type, touchPoints: at === undefined ? [] : [{ x, y: at }] });
  await touch("touchStart", y);
  for (let step = 1; step <= 8; step++) await touch("touchMove", y + step * 22);
  await touch("touchEnd");
  await finger.detach();
}

test("the bar stays at the top as a drawer is scrolled, and a pull on it lets the drawer go", async () => {
  const profile = phone.getByRole("dialog", { name: "Rita, settings" });
  await button("Back to Rita", profile).tap();
  const name = profile.getByRole("heading", { name: "Rita", level: 2 });
  await name.waitFor();
  await phone.waitForTimeout(400);
  const rested = await placed(profile, name);
  assert.ok(Math.abs(rested.bar) < 1, "the bar is at the top");
  assert.equal(rested.pill, "7px");
  assert.equal(rested.wide, "36px");
  assert.equal(rested.high, "5px");
  assert.ok(rested.titleBottom > 20, "the title is under the strip");

  await phone.setViewportSize({ width: 390, height: 500 });
  await phone.waitForTimeout(400);
  const down = await profile.evaluate((card) => ((card.scrollTop = 200), card.scrollTop));
  assert.ok(down > 0, "the dialog scrolls");
  const gone = await placed(profile, name);
  assert.ok(Math.abs(gone.bar) < 1, "the bar stays as the dialog scrolls");
  assert.ok(gone.titleBottom <= 0, "its title has gone");
  const hit = await profile.evaluate((card) => {
    const box = card.getBoundingClientRect();
    return document.elementFromPoint(box.left + box.width / 2, box.top + 10)?.className ?? "";
  });
  assert.match(hit, /drawer-grip/, "what is under the bar is the bar");
  await profile.evaluate((card) => (card.scrollTop = 0));
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.waitForTimeout(400);

  await profile.getByRole("button", { name: /^Model:/ }).tap();
  const models = phone.locator('[data-drawer="popup"] > .floats');
  await models.locator("[data-find]").waitFor();
  const modelTitle = models.locator(".drawer-title");
  const before = await placed(models, modelTitle);
  const scrolled = await models.evaluate((card) => {
    const list = [...card.querySelectorAll<HTMLElement>(".overflow-y-auto")].find((one) => one.scrollHeight > one.clientHeight + 1);
    if (!list) return 0;
    list.scrollTop = 160;
    return list.scrollTop;
  });
  const after = await placed(models, modelTitle);
  assert.ok(Math.abs(after.bar) < 1, "a search keeps the bar");
  if (scrolled > 0) assert.ok(Math.abs(after.titleTop - before.titleTop) < 1, "and its title, the list scrolling under them");
  await outside();
  await models.waitFor({ state: "detached" });

  await profile.getByRole("button", { name: /^Routines/ }).tap();
  await button("New routine", profile).tap();
  await profile.getByRole("heading", { name: "New routine", level: 1 }).waitFor();
  await phone.setViewportSize({ width: 390, height: 320 });
  await phone.waitForTimeout(300);
  const repeatsField = profile.getByRole("combobox", { name: "Repeats", exact: true });
  await repeatsField.scrollIntoViewIfNeeded();
  await repeatsField.tap();
  const popup = phone.locator('[data-drawer="popup"] > .floats');
  const repeats = popup.locator(".drawer-title");
  await repeats.waitFor();
  assert.equal(await repeats.textContent(), "Repeats");
  const menuRest = await placed(popup, repeats);
  assert.ok(Math.abs(menuRest.bar) < 1);
  assert.ok(menuRest.titleBottom > 20, "the menu's title is under the strip");
  // A short card, for its menu to have more than it shows.
  await popup.evaluate((card) => (card.style.maxHeight = "200px"));
  await phone.waitForTimeout(300);
  const menuDown = await popup.evaluate((card) => ((card.scrollTop = card.scrollHeight), card.scrollTop));
  assert.ok(menuDown > 40, "the menu scrolls past its title");
  const menuGone = await placed(popup, repeats);
  assert.ok(Math.abs(menuGone.bar) < 1, "the bar stays as the menu scrolls");
  assert.ok(menuGone.titleBottom <= 0, "the menu's title has gone");
  await pull(popup);
  // The menu of a field stays in the page, shut.
  await popup.waitFor({ state: "hidden" });
  await profile.getByRole("heading", { name: "New routine", level: 1 }).waitFor();

  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.waitForTimeout(300);
  await button("Back to Routines", profile).tap();
  await profile.getByRole("heading", { name: "Routines", level: 1 }).waitFor();
  await button("Back to Rita", profile).tap();
  await name.waitFor();

  await profile.getByRole("button", { name: /^Memory/ }).tap();
  await button("Add to its memory", profile).tap();
  const adds = phone.getByRole("dialog", { name: "New memory" });
  const added = adds.getByRole("heading", { name: "New memory", level: 2 });
  await added.waitFor();
  await phone.waitForTimeout(400);
  const memoryRest = await placed(adds, added);
  assert.ok(Math.abs(memoryRest.bar) < 1);
  assert.ok(memoryRest.titleBottom > 20, "New memory's title is under the strip");
  await adds.evaluate((card) => card.style.setProperty("max-height", "120px", "important"));
  await phone.waitForTimeout(300);
  const memoryDown = await adds.evaluate((card) => ((card.scrollTop = card.scrollHeight), card.scrollTop));
  assert.ok(memoryDown > 40, "New memory scrolls once the window is short");
  const memoryGone = await placed(adds, added);
  assert.ok(Math.abs(memoryGone.bar) < 1, "the bar stays as New memory scrolls");
  assert.ok(memoryGone.titleBottom <= 0, "New memory's title has gone");
  await pull(adds);
  await adds.waitFor({ state: "detached" });

  await phone.setViewportSize({ width: 390, height: 500 });
  await phone.waitForTimeout(300);
  await button("Back to Rita", profile).tap();
  await name.waitFor();
  const last = await profile.evaluate((card) => ((card.scrollTop = 200), card.scrollTop));
  assert.ok(last > 0);
  const still = await placed(profile, name);
  assert.ok(Math.abs(still.bar) < 1);
  assert.ok(still.titleBottom <= 0, "the title is gone as it is pulled");
  await pull(profile);
  await profile.waitFor({ state: "detached" });
  await none();
  assert.deepEqual(opened.errors, []);
});
