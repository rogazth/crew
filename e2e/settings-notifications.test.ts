// Settings, Notifications: each kind has its switch and its sound, an example is shown and heard as chosen, and with all of it off nothing can be changed and nothing moves.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { openConnectors, sections, settings } from "./connectors.ts";
import { launchCrew, type Crew } from "./harness.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew();
  await openConnectors(crew);
  await sections(crew).getByRole("button", { name: "Notifications", exact: true }).click();
  await settings(crew).getByRole("heading", { name: "Notifications", level: 1 }).waitFor();
  await crew.window.evaluate(() => {
    const heard: string[] = [];
    Object.assign(window, { heard });
    HTMLMediaElement.prototype.play = function () {
      heard.push(`${/(bubble|pop-down|pop-up|thud)/.exec(this.src)?.[0] ?? this.src} ${this.volume}`);
      return Promise.resolve();
    };
  });
});

after(() => crew?.close());

const turn = (name: string) => settings(crew).getByRole("switch", { name, exact: true });
const sound = (name: string) => settings(crew).getByRole("combobox", { name: `Sound when ${name}`, exact: true });
const example = () => settings(crew).getByRole("button", { name: "Show an example" });
const heard = () => crew.window.evaluate(() => (window as unknown as { heard: string[] }).heard.splice(0));
const places = () =>
  settings(crew)
    .locator("h2, [role=switch], [role=combobox]")
    .evaluateAll((all) => all.map((one) => {
      const { x, y, width, height } = one.getBoundingClientRect();
      return [x, y, width, height].map(Math.round).join();
    }));

test("a sound is heard when chosen, and is the one of its kind from then on", async () => {
  await sound("a chat needs an answer").click();
  await crew.window.getByRole("option", { name: "Bubble" }).click();
  assert.deepEqual(await heard(), ["bubble 0.7"]);
  await example().click();
  await crew.window.getByText("Asks: Which time zone should they use?").waitFor();
  assert.deepEqual(await heard(), ["bubble 0.7"]);
});

test("a kind that is off is not among the examples", async () => {
  await turn("A chat asks for permission").click();
  assert.equal(await sound("a chat asks for permission").isDisabled(), true);
  await example().click();
  await crew.window.getByText("Update the changelog").waitFor();
  assert.equal(await crew.window.getByText("Asks to run a command").count(), 0);
  assert.deepEqual(await heard(), ["pop-down 0.7"]);
});

test("with all of it off nothing can be changed, and nothing moves", async () => {
  const before = await places();
  await turn("Notifications").click();
  assert.equal(await turn("A chat finishes").isDisabled(), true);
  assert.equal(await sound("a chat finishes").isDisabled(), true);
  assert.equal(await settings(crew).getByRole("slider", { name: "Volume" }).isDisabled(), true);
  assert.equal(await example().isDisabled(), true);
  assert.deepEqual(await places(), before);
  await turn("Notifications").click();
  assert.equal(await turn("A chat finishes").getAttribute("aria-checked"), "true");
});
