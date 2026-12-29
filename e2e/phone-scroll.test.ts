// A chat on a phone that still goes by itself after the finger left it, and what goes somewhere in it: the button to the end. This browser
// goes on by itself too, for most of a second, and gives a tap in that time no click. It does stop where the page writes, though, and Safari
// does not: the page acts that out, and writes its own place over any other, frame after frame, until the view cannot scroll. That Safari
// does stop then has to be seen on an iPhone.
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import type { CDPSession, Page } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, waitFor, type Crew } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";

let crew: Crew;
let opened: Phone;
let phone: Page;
let hand: CDPSession;
let id: string;

/** What is said in a chat where no message is as high as the one before: a word, a page, a list, a piece of code. */
function uneven(at: number) {
  const words = (many: number) => Array.from({ length: many }, (_, one) => ["each", "line", "stays", "where", "it", "was"][(at + one * 5) % 6]).join(" ");
  if (at % 2) return `Ask ${at} ${words(1 + ((at * 7) % 40))}`;
  if (at % 8 === 0) return `Say ${at}`;
  if (at % 8 === 2) return `Say ${at}\n\n${Array.from({ length: 5 + (at % 13) }, (_, one) => `${one + 1}. ${words(4 + ((at + one) % 20))}`).join("\n")}`;
  if (at % 8 === 4) return `Say ${at}\n\n\`\`\`ts\n${Array.from({ length: 8 + (at % 37) }, (_, one) => `const line${one} = ${at};`).join("\n")}\n\`\`\``;
  return `Say ${at}\n\n${Array.from({ length: 2 + (at % 5) }, (_, one) => `## Part ${one}\n\n${words(40 + ((at * 3) % 60))}`).join("\n\n")}`;
}

before(async () => {
  crew = await launchCrew();
  const made = async (name: string) => (await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null })).id;
  id = await made("Long talk");
  const others = [
    { id: await made("Uneven talk"), rows: 500 },
    { id: await made("Short talk"), rows: 30 },
  ];
  crew = await crew.restart(async () => {
    const database = new DatabaseSync(path.join(crew.userData, "crew.sqlite3"));
    const insert = database.prepare("INSERT INTO messages (session_id, pos, id, role, text, at, extra_json) VALUES (?, ?, ?, ?, ?, ?, '{}')");
    database.exec("BEGIN");
    for (let at = 1; at <= 400; at++) insert.run(id, at, `${id}-${at}`, at % 2 ? "user" : "assistant", at % 2 ? `Question ${at}` : `Answer ${at}, with as many words as it takes to be more than one line on a phone, so that there is something to go through.`, Date.now() - (400 - at) * 1000);
    for (const other of others) for (let at = 1; at <= other.rows; at++) insert.run(other.id, at, `${other.id}-${at}`, at % 2 ? "user" : "assistant", uneven(at), Date.now() - (other.rows - at) * 1000);
    database.exec("COMMIT");
    database.close();
  });
  opened = await openPhone(crew);
  phone = opened.page;
  hand = await phone.context().newCDPSession(phone);
  await openChat("Long talk");
  await waitFor(async () => (await left()) <= 1, { message: "it opens at its end" });
});

after(async () => {
  await opened?.close();
  await crew?.close();
});

async function openChat(name: string) {
  await phone.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: new RegExp(`^${name}`) }).tap();
  await phone.locator(".win-main .talk-row").last().waitFor();
}
/** Once nothing goes by itself, which takes a tap for its own. */
async function backToList() {
  await stands();
  await phone.getByRole("button", { name: "Back", exact: true }).tap();
}

const view = () => phone.locator(".win-main .talk-view");
const left = () => view().evaluate((one) => one.scrollHeight - one.clientHeight - one.scrollTop);

const touch = (type: "touchStart" | "touchMove" | "touchEnd", x?: number, y?: number) => hand.send("Input.dispatchTouchEvent", { type, touchPoints: x === undefined || y === undefined ? [] : [{ x, y }] });

/** A finger that throws the chat down, and lets go of it as it goes. */
async function fling() {
  await touch("touchStart", 200, 200);
  for (let y = 230; y <= 560; y += 55) await touch("touchMove", 200, y);
  await touch("touchEnd");
}

/** The same, and it goes on over whatever is written, as in Safari. */
async function flingAsSafari() {
  await fling();
  await view().evaluate((one) => {
    let at = one.scrollTop;
    let frames = 240;
    const goOn = () => {
      if (getComputedStyle(one).overflowY === "hidden" || frames-- === 0) return;
      one.scrollTop = at -= 12;
      requestAnimationFrame(goOn);
    };
    goOn();
  });
  // From the end, for what was said before is put over it as it goes.
  const at = await left();
  await waitFor(async () => (await left()) > at + 30, { message: "it goes on by itself" });
}

const button = () => phone.getByRole("button", { name: "Go to the end" });

/** How far it goes by itself in a few frames. */
const going = () =>
  view().evaluate(async (one) => {
    const at = one.scrollTop;
    for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame);
    return at - one.scrollTop;
  });

/** Presses the button while the chat does go: a busy machine may be late for it, and throws it again. */
async function pressAsItGoes(press: (x: number, y: number) => Promise<unknown>) {
  for (let time = 0; time < 5; time++) {
    await fling();
    await phone.locator(".talk-end[data-on]").waitFor();
    if ((await going()) <= 12) continue;
    // Only now: a chat that was just opened was still coming in from the side, with its button somewhere else.
    const { x, y } = await phone.locator(".talk-end").evaluate((one) => {
      const box = one.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    });
    return press(x, y);
  }
  assert.fail("it never went by itself");
}

/** Whether it is there now, and still is a moment later. */
async function staysAtEnd(message: string) {
  await phone.waitForTimeout(100);
  for (let look = 0; look < 12; look++) {
    assert.ok((await left()) <= 1, `${message}: ${await left()} left`);
    await phone.waitForTimeout(100);
  }
}

test("a tap on the button to the end while the chat goes by itself takes it there", async () => {
  await pressAsItGoes(async (x, y) => {
    await touch("touchStart", x, y);
    await touch("touchEnd");
  });
  await staysAtEnd("it is at the end");
  assert.deepEqual(opened.errors, []);
});

test("a finger that goes off the button takes it nowhere", async () => {
  await pressAsItGoes(async (x, y) => {
    await touch("touchStart", x, y);
    await touch("touchMove", x + 20, y);
    await touch("touchEnd");
  });
  await phone.waitForTimeout(400);
  assert.ok((await left()) > 240, `${await left()} left`);
  await button().focus();
  await phone.keyboard.press("Enter");
  await staysAtEnd("a key does");
});

test("the button to the end stops what still goes, and stays there with what comes", async () => {
  await flingAsSafari();
  await button().tap();
  await staysAtEnd("it is at the end");
  await crew.request("turn_start", { sessionId: id, cwd: crew.workspaces[0]!.path, text: "perfstream 12 60 4" });
  await phone.getByText("perfstream 12 60 4").waitFor();
  await staysAtEnd("and follows what is said");
  await waitFor(async () => (await phone.locator(".talk-row").last().textContent())!.length > 100, { message: "it answers" });
  assert.ok((await left()) <= 1);
  assert.deepEqual(opened.errors, []);
});

test("the finger has it again right after", async () => {
  await flingAsSafari();
  assert.ok((await left()) > 300);
  await phone.waitForTimeout(400);
  assert.ok((await left()) > 300, "nothing takes it back to the end");
  assert.equal(await view().evaluate((one) => one.style.overflow + one.style.overflowY), "");
});

/** Until it has stood still for longer than it takes to be put in order. */
async function stands() {
  // Where it is from its start or from its end: something may be being written.
  const at = () => view().evaluate((one) => [one.scrollTop, one.scrollHeight - one.scrollTop]);
  await waitFor(
    async () => {
      const was = await at();
      await phone.waitForTimeout(500);
      const now = await at();
      return now[0] === was[0] || now[1] === was[1];
    },
    { message: "it stops" },
  );
}

/** What is at the top of the view, and how far down it starts: it may be higher than the view, and start over it. */
const reading = () =>
  view().evaluate((one) => {
    const { top } = one.getBoundingClientRect();
    const row = [...one.querySelectorAll<HTMLElement>("[data-row]")].find((row) => row.getBoundingClientRect().bottom > top + 1)!;
    return { row: row.dataset.row!.split("-").at(-1), down: Math.round(row.getBoundingClientRect().top - top) };
  });

/**
 * Loses what the page writes over a scroll that is going on, as Safari does, and notes, frame after frame, how far the scroll went and how
 * far the lines that are on the screen did.
 */
const watch = () =>
  view().evaluate((one) => {
    const real = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop")!;
    const read = () => real.get!.call(one) as number;
    const seen = { frames: 0, went: 0, off: 0, blank: 0, written: 0 };
    let wentAt = -Infinity;
    // Where it stands still it may be put elsewhere, with every line where it was: the scroll went nowhere.
    let put = false;
    one.addEventListener("scroll", () => (wentAt = performance.now()), { capture: true, passive: true });
    Object.defineProperty(one, "scrollTop", {
      configurable: true,
      get: read,
      set: (to: number) => {
        if (performance.now() - wentAt > 120) {
          put = true;
          return real.set!.call(one, to);
        }
        if (Math.abs(to - read()) >= 1) seen.written++;
      },
    });
    const look = () => {
      const { top, bottom } = one.getBoundingClientRect();
      const boxes = [...one.querySelectorAll<HTMLElement>("[data-row]")].map((row) => ({ row, at: row.getBoundingClientRect() }));
      return { at: read(), blank: Math.max(0, boxes[0]!.at.top - top), rows: new Map(boxes.filter(({ at }) => at.bottom > top && at.top < bottom).map(({ row, at }) => [row, at.top])) };
    };
    let last = look();
    const frame = () => {
      if (!one.isConnected || (one as { unwatched?: boolean }).unwatched) return;
      const now = look();
      const went = put ? 0 : last.at - now.at;
      const both = [...now.rows].find(([row]) => last.rows.has(row));
      if (put || Math.abs(went) > 0.5) {
        put = false;
        seen.frames++;
        seen.went += went;
        // At the first line of all it is the scroll that goes on for a moment, with nothing to show for it.
        if (both && now.blank < 1) seen.off = Math.max(seen.off, Math.abs(both[1] - last.rows.get(both[0])! - went));
        // The room there is over the first line of all is no blank.
        seen.blank = Math.max(seen.blank, now.blank);
      }
      last = now;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    (one as { seen?: typeof seen }).seen = seen;
  });
const watched = () =>
  view().evaluate((one) => {
    (one as { unwatched?: boolean }).unwatched = true;
    delete (one as { scrollTop?: number }).scrollTop;
    return (one as unknown as { seen: { frames: number; went: number; off: number; blank: number; written: number } }).seen;
  });

test("the lines go as far as the finger takes them, however high what comes over them is", async () => {
  await backToList();
  await openChat("Uneven talk");
  await waitFor(async () => (await left()) <= 1, { message: "it opens at its end" });
  await stands();
  await watch();
  const from = Number((await reading()).row);
  for (let time = 0; time < 14; time++) {
    await fling();
    await phone.waitForTimeout(250);
  }
  await stands();
  const seen = await watched();
  const { row } = await reading();
  assert.ok(seen.frames > 60 && seen.went > 4000, `it went: ${JSON.stringify(seen)}`);
  assert.ok(from - Number(row) > 12, `and what was said before came: from ${from} to ${row}`);
  assert.ok(seen.off <= 2, `no line went farther than the scroll: ${JSON.stringify(seen)}`);
  assert.equal(seen.blank, 0, "there was always something to see");
  assert.equal(seen.written, 0, "nothing was written over a scroll that goes on");
  assert.deepEqual(opened.errors, []);
});

test("a chat that is gone back to is where it was left, once the older ones have come", async () => {
  const was = await reading();
  await backToList();
  await openChat("Uneven talk");
  await stands();
  assert.deepEqual(await reading(), was);
});

test("turned on its side and back, the line that was read is still there", async () => {
  const { row } = await reading();
  // With other widths the rows over it are of other heights, and one more may show.
  const seen = () =>
    view().evaluate((one, row) => {
      const [all, at] = [one.getBoundingClientRect(), one.querySelector(`[data-row$="-${row}"]`)!.getBoundingClientRect()];
      return at.bottom > all.top && at.top < all.bottom;
    }, row);
  try {
    await phone.setViewportSize({ width: 844, height: 390 });
    await stands();
    assert.ok(await seen(), "on its side");
  } finally {
    await phone.setViewportSize({ width: 390, height: 844 });
  }
  await stands();
  assert.ok(await seen(), "and back");
});

test("a chat goes up to its first line and no farther, and down again", async () => {
  await backToList();
  await openChat("Short talk");
  await stands();
  await watch();
  for (let time = 0; time < 30 && (await view().evaluate((one) => one.scrollTop)) > 0; time++) {
    await fling();
    await phone.waitForTimeout(200);
  }
  await stands();
  const seen = await watched();
  assert.ok(seen.off <= 2 && seen.blank < 40 && seen.written === 0, JSON.stringify(seen));
  const first = await reading();
  assert.equal(first.row, "1");
  assert.ok(first.down < 40, `nothing over it: ${first.down}`);
  assert.equal(await view().evaluate((one) => one.scrollTop), 0);
  await touch("touchStart", 200, 500);
  for (let y = 460; y >= 200; y -= 40) await touch("touchMove", 200, y);
  await touch("touchEnd");
  await waitFor(async () => (await view().evaluate((one) => one.scrollTop)) > 100, { message: "it goes down" });
  assert.deepEqual(opened.errors, []);
});

test("what is being written at the end moves nothing for who reads above it", async () => {
  await backToList();
  await openChat("Long talk");
  await crew.request("turn_start", { sessionId: id, cwd: crew.workspaces[0]!.path, text: "perfstream 40 60 60" });
  await phone.getByText("perfstream 40 60 60").waitFor();
  await waitFor(async () => (await phone.locator(".win-main .talk-row").last().textContent())!.length > 100, { message: "it answers" });
  await fling();
  await fling();
  await stands();
  const was = await reading();
  await watch();
  const rest = await left();
  await waitFor(async () => (await left()) > rest + 100, { message: "it goes on" });
  assert.deepEqual(await reading(), was, "standing still");
  for (let time = 0; time < 4; time++) {
    await fling();
    await phone.waitForTimeout(250);
  }
  await stands();
  const seen = await watched();
  assert.ok(seen.frames > 20 && seen.off <= 2 && seen.blank === 0 && seen.written === 0, JSON.stringify(seen));
  await button().tap();
  await staysAtEnd("and the button takes it to the end");
  assert.deepEqual(opened.errors, []);
});
