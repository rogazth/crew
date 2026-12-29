// Settings, Notifications, while the families of sounds are tried: each kind of news sounds as the family chosen, and as before with none. It goes once one is chosen.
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
      heard.push(`${/(pop-down|pop-up)/.exec(this.src)?.[0] ?? this.src} ${this.volume}`);
      return Promise.resolve();
    };
  });
});

after(() => crew?.close());

const heard = () => crew.window.evaluate(() => (window as unknown as { heard: string[] }).heard.splice(0));

test("with a family of sounds tried, each kind has its own of that family, and with none those of before", async () => {
  const preview = crew.window.locator("[data-look-corner]").filter({ has: crew.window.getByRole("button", { name: "Question", exact: true }) });
  const plays = async (name: string) => {
    await preview.getByRole("button", { name, exact: true }).click();
    return heard();
  };
  assert.deepEqual(await plays("Question"), ["pop-up 0.7"]);
  await preview.getByRole("combobox").click();
  await crew.window.getByRole("option", { name: "Creamy", exact: true }).click();
  assert.match((await heard()).join(), /\/done-[^/]+\.wav 0\.7$/);
  const [question, permission] = [await plays("Question"), await plays("Permission")];
  assert.match(question.join(), /\/question-[^/]+\.wav 0\.7$/);
  assert.match(permission.join(), /\/permission-[^/]+\.wav 0\.7$/);
  await preview.getByRole("combobox").click();
  await crew.window.getByRole("option", { name: "Now", exact: true }).click();
  assert.deepEqual(await heard(), ["pop-down 0.7"]);
});
