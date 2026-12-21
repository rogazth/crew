// Another machine's Crew restarting, or being out of reach for a while: what was on screen keeps working once it
// answers again, without a reload.
import { existsSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  addRemote,
  launchCrew,
  newTabPick,
  openFolderOn,
  openPalette,
  typeInTerminal,
  waitFor,
  workspaceMark,
  type Crew,
  type RemoteDaemon,
} from "./harness.ts";

const badge = (crew: Crew, name: string) =>
  workspaceMark(crew, name)
    .locator("[data-remote-badge]")
    .getAttribute("data-remote-badge", { timeout: 1_000 })
    .catch(() => null);

const reads = (crew: Crew, name: string, state: string) =>
  waitFor(async () => (await badge(crew, name)) === state, { message: `${name} reads ${state}`, timeout: 20_000 });

test("a terminal on a machine whose Crew restarted starts over and takes keys", async (t) => {
  const crew = await launchCrew();
  let remote: RemoteDaemon | null = null;
  t.after(async () => {
    await remote?.stop();
    await crew.close();
  });
  remote = await addRemote(crew, "devbox");
  await openFolderOn(crew, remote, await crew.makeRepo("api"));
  await newTabPick(crew, "Terminal");
  const before = path.join(crew.root, "before");
  await typeInTerminal(crew, `touch ${before}`);
  await waitFor(() => existsSync(before), { message: "the shell is up" });

  await remote.stop();
  await reads(crew, "api", "offline");
  await remote.start();
  await reads(crew, "api", "online");

  const after = path.join(crew.root, "after");
  await waitFor(
    async () => {
      // Ctrl+U drops what an earlier try left on the line.
      await crew.window.keyboard.press("Control+u");
      await typeInTerminal(crew, `touch ${after}`);
      return existsSync(after);
    },
    { message: "keys typed after the restart run", timeout: 15_000, interval: 1_000 },
  );
});

test("Files fills in once a machine that was out of reach answers", async (t) => {
  const crew = await launchCrew();
  let remote: RemoteDaemon | null = null;
  t.after(async () => {
    await remote?.stop();
    await crew.close();
  });
  remote = await addRemote(crew, "devbox");
  await openFolderOn(crew, remote, await crew.makeRepo("api", { "only-there.txt": "hi\n" }));
  await workspaceMark(crew, "app").click();
  await remote.stop();
  await reads(crew, "api", "offline");
  await workspaceMark(crew, "api").click();
  // Its list has failed by now.
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  await remote.start();
  await reads(crew, "api", "online");

  await openPalette(crew, "Files");
  const palette = crew.window.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("textbox", { name: "Search" }).fill("only-there");
  await palette.getByRole("button", { name: "only-there.txt", exact: true }).waitFor({ timeout: 8_000 });
});
