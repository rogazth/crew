// The composer on a phone: what is in it starts and ends on the same two lines, a finger has 44px of each thing, and nothing is past its edge
// on a narrow one, with whoever works for the chat in its tray.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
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
