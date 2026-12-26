// Files of a workspace on another machine, once that machine that was out of reach answers again.
import { test } from "node:test";
import { addRemote, launchCrew, machineIs, openFolderOn, openPalette, workspaceMark, type RemoteDaemon } from "./harness.ts";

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
