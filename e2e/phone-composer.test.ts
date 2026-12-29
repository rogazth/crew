// The composer on a phone: what is in it starts and ends on the same two lines, a finger has 44px of each thing, and nothing is past its edge
// on a narrow one. Under it, the light through "working" is that word, and the logos of Apps sit side by side.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { agentAtWork } from "./agents.ts";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, messageField, waitFor, wordsOf, type Crew } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";

let crew: Crew;
let opened: Phone;
let phone: Page;

before(async () => {
  crew = await launchCrew();
  await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name: "To write in", provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
  opened = await openPhone(crew);
  phone = opened.page;
  await phone.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "To write in", exact: true }).tap();
  // The chat comes in from the side: what is measured is where it stays.
  await waitFor(() => phone.locator(".win-main .write").evaluate((write) => write.getBoundingClientRect().left === 8), { message: "the chat is in its place" });
});

after(async () => {
  await opened?.close();
  await crew?.close();
});

const measure = () =>
  phone.evaluate(() => {
    const one = (of: string) => document.querySelector(`.win-main ${of}`)!;
    const box = (of: string) => one(of).getBoundingClientRect().toJSON() as DOMRect;
    /** How far from its middle a finger still hits it, up and down and to the sides. */
    const hit = (of: string) => {
      const { x, y, width, height } = box(of);
      const [midX, midY] = [x + width / 2, y + height / 2];
      const has = (atX: number, atY: number) => one(of).contains(document.elementFromPoint(atX, atY));
      const reach = (stepX: number, stepY: number) => {
        let far = 0;
        while (far < 200 && has(midX + stepX * (far + 1), midY + stepY * (far + 1))) far++;
        return far;
      };
      return { wide: reach(-1, 0) + reach(1, 0) + 1, high: reach(0, -1) + reach(0, 1) + 1 };
    };
    const plus = box(".write-add > svg");
    return {
      write: box(".write"),
      send: box(".write-send"),
      words: box(".write-grow").left,
      // Its lines start at 4 of 24, and are 1.7 thick.
      plus: plus.left + (plus.width * (4 - 0.85)) / 24,
      hits: { add: hit(".write-add"), access: hit(".write-tools [aria-label^=Permissions]"), send: hit(".write-send") },
      past: [...document.querySelectorAll(".win-main :is(.write-tools, .write-tray) *")].filter((each) => each.getBoundingClientRect().right > box(".composer").right + 0.5).length,
      wide: document.documentElement.scrollWidth - innerWidth,
    };
  });

for (const width of [390, 320])
  test(`at ${width}px it has the same edges above and below, and 44px for a finger`, async () => {
    await phone.setViewportSize({ width, height: 844 });
    const { write, send, words, plus, hits, past, wide } = await measure();
    assert.ok(Math.abs(plus - words) <= 1, `the + starts where the words do: ${plus} and ${words}`);
    assert.equal(write.right - send.right, 8);
    assert.equal(write.bottom - send.bottom, 8, "Send is as far from the side as from the foot");
    for (const [of, { wide, high }] of Object.entries(hits)) assert.ok(high >= 43 && wide >= (of === "access" ? 36 : 43), `${of}: ${wide} by ${high}`);
    assert.equal(past, 0);
    assert.equal(wide, 0);
  });

test("the permission is one word", async () => {
  await phone.setViewportSize({ width: 390, height: 844 });
  assert.equal(await phone.getByRole("button", { name: "Permissions: Full", exact: true }).innerText(), "Full");
});

test("Enter goes on with a list and leaves it from an empty item, by its key or by a keyboard that says none", async () => {
  const field = messageField(phone.locator(".win-main"));
  await waitFor(() => field.evaluate((element) => element.tagName !== "TEXTAREA"), { message: "the field draws what is written" });
  /** Which of the ways is being tried, for what fails to say. */
  const reads = async (text: string) => {
    await waitFor(async () => (await wordsOf(field)) === text, { timeout: 5000 }).catch(() => {});
    assert.equal(await wordsOf(field), text, `the ${way}. way`);
  };
  let way = 0;
  const type = (words: string) => phone.keyboard.type(words);
  const key = () => phone.keyboard.press("Enter");
  /** What a phone's own keyboard may do instead: the page is told of the line with no key. */
  const native = (what: "insertParagraph" | "insertLineBreak") => () => field.evaluate((_, what) => void document.execCommand(what), what);
  for (const enter of [key, () => phone.keyboard.press("Shift+Enter"), native("insertParagraph"), native("insertLineBreak")]) {
    way++;
    await field.fill("");
    await field.tap();
    await type("- tea");
    await enter();
    await type("milk");
    await reads("- tea\n- milk");
    await enter();
    await enter();
    await type("1. bread");
    await reads("- tea\n- milk\n1. bread");
    await enter();
    await type("jam");
    await reads("- tea\n- milk\n1. bread\n2. jam");
    await enter();
    await enter();
    await type("done");
    await reads("- tea\n- milk\n1. bread\n2. jam\ndone");
  }
  assert.equal(await phone.locator(".win-main .talk-row").count(), 0, "none of it was sent");
  await field.fill("");
});

/** Where the logos and the light through "working" are, once the tray has settled. */
const tray = () =>
  phone.evaluate(() => {
    const composer = document.querySelector(".win-main .composer")!;
    const edge = composer.getBoundingClientRect().right;
    const chip = document.querySelector(".win-main .apps-chip")!;
    const row = chip.querySelector(".apps-logos");
    const word = [...chip.querySelectorAll("span")].find((span) => span.childNodes.length === 1 && span.textContent === "Apps")!;
    const wordBox = word.getBoundingClientRect();
    const chipBox = chip.getBoundingClientRect();
    const clip = row?.getBoundingClientRect();
    const inside = (box: DOMRect, of: DOMRect) => box.width > 0 && box.left >= of.left - 0.5 && box.right <= of.right + 0.5 && box.top >= of.top - 0.5 && box.bottom <= of.bottom + 0.5;
    const logos = row ? [...row.querySelectorAll(".apps-logo")].map((logo) => logo.getBoundingClientRect()) : [];
    const drawn = clip ? logos.filter((box) => inside(box, clip)) : [];
    const cuts = (box: DOMRect) => {
      if (!clip) return false;
      const wide = Math.min(box.right, clip.right) - Math.max(box.left, clip.left);
      const high = Math.min(box.bottom, clip.bottom) - Math.max(box.top, clip.top);
      return wide > 0.5 && high > 0.5 && !inside(box, clip);
    };
    let overlap = false;
    for (let i = 0; i < drawn.length; i++)
      for (let j = i + 1; j < drawn.length; j++) {
        const wide = Math.min(drawn[i]!.right, drawn[j]!.right) - Math.max(drawn[i]!.left, drawn[j]!.left);
        const high = Math.min(drawn[i]!.bottom, drawn[j]!.bottom) - Math.max(drawn[i]!.top, drawn[j]!.top);
        if (wide > 0.5 && high > 0.5) overlap = true;
      }
    const more = row?.querySelector(".apps-more")?.getBoundingClientRect();
    const lightEl = document.querySelector(".win-main .write-tray .talk-light");
    let light: { box: number; word: number; shift: number; lead: number | null; gap: number; move: string } | null = null;
    if (lightEl && getComputedStyle(lightEl).display !== "none" && lightEl.getClientRects().length > 0) {
      const held = lightEl.querySelector(":scope > span:not(.talk-light-size) > span")!;
      const range = document.createRange();
      range.selectNodeContents(held);
      const text = range.getBoundingClientRect();
      const box = lightEl.getBoundingClientRect();
      const line = lightEl.closest("[data-word]");
      const before = line?.previousElementSibling?.getBoundingClientRect().right;
      const gap = line ? parseFloat(getComputedStyle(line.parentElement!).columnGap || getComputedStyle(line.parentElement!).gap) || 0 : 0;
      light = { box: box.width, word: text.width, shift: text.left - box.left, lead: before === undefined ? null : text.left - before, gap, move: line ? getComputedStyle(line).transform : "none" };
    }
    return {
      apps: wordBox.width > 8 && wordBox.left >= chipBox.left - 0.5 && wordBox.right <= chipBox.right + 0.5,
      drawn: drawn.length,
      cut: logos.filter(cuts).length + (more && cuts(more) ? 1 : 0),
      overlap,
      apart: drawn.length >= 2 ? drawn[1]!.left - drawn[0]!.left : null,
      hidden: logos.length - drawn.length,
      more: Boolean(clip && more && inside(more, clip)),
      light,
      past: [...document.querySelectorAll(".win-main .write-tray *")].filter((each) => each.getBoundingClientRect().right > edge + 0.5).length,
    };
  });

test("logos sit side by side under the composer, and the light is as wide as working", async () => {
  await phone.setViewportSize({ width: 390, height: 844 });
  const boss = await agentAtWork(crew, { name: "Planner", kind: "terminal", shown: false });
  const children = async () => (await crew.request<Session[]>("session_list", { workspaceId: crew.workspaces[0]!.id })).filter(({ parentId }) => parentId === boss.session.id);
  const start = async (name: string, text = `!while [ -d '${crew.root}' ]; do sleep 0.3; done`) => {
    const said = await boss.crew("sessions", "delegate", "--model", "claude-sonnet-5-5", "--effort", "low", "--autonomy", "auto", "--name", name, "--", text);
    assert.ok(said.ok, said.text);
    return waitFor(async () => (await children()).find((row) => row.name === name), { message: `${name} is there` });
  };
  const ask = async (name: string) => {
    const row = await start(name, "hello");
    await waitFor(async () => !["starting", "working"].includes((await children()).find(({ id }) => id === row.id)!.status), { message: `${name} is done` });
    await crew.request("turn_start", { sessionId: row.id, cwd: "", text: "ask", nonce: crypto.randomUUID() });
  };
  const open = async () => {
    // Its light is part of the name: "Planner Working".
    const listed = phone.locator(".win-list").getByRole("button", { name: /^Planner\b/ });
    // The list is inert while a chat is in front, and a tap on it never lands.
    const there = await listed.evaluate((one) => one.getBoundingClientRect().left >= 0 && one.closest("[inert]") === null).catch(() => false);
    if (!there) await phone.locator("button.phone-back:not([inert] *)").filter({ visible: true }).tap();
    await listed.tap();
    await waitFor(() => phone.locator(".win-main .write").evaluate((write) => write.getBoundingClientRect().left === 8), { message: "the chat is in its place" });
    await phone.locator(".win-main .deck-chip:not([data-gone])").waitFor();
  };
  await start("One");
  await start("Two");
  await open();
  const chip = phone.locator(".win-main .apps-chip:not(.invisible)");
  const says = (words: string) => waitFor(async () => (await phone.locator(".win-main .deck-chip:not([data-gone])").getAttribute("aria-label")) === words, { message: `the tray says "${words}"` });
  const shots = process.env.BARRA_SHOTS;
  if (shots) mkdirSync(shots, { recursive: true });
  const at = async (width: number, phrase: string) => {
    await says(phrase);
    await phone.setViewportSize({ width, height: 844 });
    await chip.waitFor();
    await phone.locator(".win-main .deck-chip").evaluate((one) => Promise.all(one.getAnimations({ subtree: true }).flatMap((move) => (move.effect?.getTiming().iterations === Infinity ? [] : [move.finished.catch(() => {})]))));
    await waitFor(async () => (await phone.locator(".win-main .apps-logo").count()) >= 2, { message: "the logos are there" });
    const now = await tray();
    assert.equal(now.past, 0, `at ${width}px nothing of the tray is past the composer (${phrase})`);
    assert.equal(now.apps, true, `at ${width}px Apps stays whole (${phrase})`);
    assert.equal(now.cut, 0, `at ${width}px a logo is cut (${phrase})`);
    assert.equal(now.overlap, false, `at ${width}px two logos overlap (${phrase})`);
    assert.equal(now.hidden > 0 && now.more, false, `at ${width}px +N counts short (${phrase})`);
    if (now.apart !== null) assert.ok(Math.abs(now.apart - 23) <= 1, `at ${width}px the logos are ${now.apart}px apart (${phrase})`);
    // Under 360px of the chat, and with three things in the tray, the words are put away. Where they are on screen, the light is the word.
    if (width >= 1280) assert.ok(now.light, `at ${width}px working is on the tray (${phrase})`);
    if (now.light) {
      assert.ok(Math.abs(now.light.box - now.light.word) <= 1, `at ${width}px the light is the word: ${now.light.box} and ${now.light.word} (${phrase})`);
      assert.ok(Math.abs(now.light.shift) <= 1, `at ${width}px the word stays in its box: ${now.light.shift} (${phrase})`);
      if (now.light.lead !== null) assert.ok(Math.abs(now.light.lead - now.light.gap) <= 2, `at ${width}px working stands apart: ${now.light.lead}, the gap is ${now.light.gap} (${phrase})`);
      assert.ok(now.light.move === "none" || now.light.move === "matrix(1, 0, 0, 1, 0, 0)", `at ${width}px a move is still on working (${phrase})`);
    }
    if (shots && phrase === "2 agents working" && (width === 393 || width === 1280)) {
      const bar = phone.locator(".win-main .composer");
      for (const [scheme, name] of [["light", "claro"], ["dark", "oscuro"]] as const) {
        await phone.emulateMedia({ colorScheme: scheme });
        await bar.screenshot({ path: `${shots}/${width}-${name}.png` });
      }
      await phone.emulateMedia({ colorScheme: "light" });
    }
  };
  for (const width of [320, 360, 393, 1280]) await at(width, "2 agents working");
  await start("Three");
  await ask("Four");
  await ask("Five");
  for (const width of [320, 360, 393, 1280]) await at(width, "3 working, 2 waiting");
});
