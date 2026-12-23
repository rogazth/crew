// Another machine's Crew restarting, or being out of reach for a while: what was on screen keeps working once it
// answers again, without a reload.
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import {
  addRemote,
  holdsFor,
  launchCrew,
  machineIs,
  newTabPick,
  openFolderOn,
  openPalette,
  typeInTerminal,
  waitFor,
  workspaceMark,
  type RemoteDaemon,
} from "./harness.ts";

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
  await machineIs(crew, "devbox", "off");
  await remote.start();
  await machineIs(crew, "devbox", "on");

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

test("a terminal that finished while its machine was out of reach stays finished", async (t) => {
  const crew = await launchCrew();
  let remote: RemoteDaemon | null = null;
  t.after(async () => {
    await remote?.stop();
    await crew.close();
  });
  remote = await addRemote(crew, "devbox", { latencyMs: 1 });
  await openFolderOn(crew, remote, await crew.makeRepo("api"));
  await newTabPick(crew, "Terminal");
  const [waiting, go, over, after] = ["waiting", "go", "over", "after"].map((name) => path.join(crew.root, name)) as [string, string, string, string];
  await typeInTerminal(crew, `touch ${waiting}; until [ -e ${go} ]; do sleep 0.1; done; touch ${over}; exit 0`);
  await waitFor(() => existsSync(waiting), { message: "the shell is up" });

  remote.link(false);
  await machineIs(crew, "devbox", "off");
  await writeFile(go, "");
  await waitFor(() => existsSync(over), { message: "it finished" });
  remote.link(true);
  await machineIs(crew, "devbox", "on");

  // A shell started over would take the line and run it.
  await holdsFor(
    5_000,
    async () => {
      await typeInTerminal(crew, `touch ${after}`);
      return !existsSync(after);
    },
    "nothing runs in it again",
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
  await machineIs(crew, "devbox", "off");
  await workspaceMark(crew, "api").click();
  // Its list has failed by now.
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  await remote.start();
  await machineIs(crew, "devbox", "on");

  await openPalette(crew, "Files");
  const palette = crew.window.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("textbox", { name: "Search" }).fill("only-there");
  // Started again, the workspace is in a folder of its own, with this one linked in it.
  await palette.getByRole("button", { name: /only-there\.txt/ }).first().waitFor({ timeout: 8_000 });
});
