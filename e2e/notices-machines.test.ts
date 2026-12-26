// Notices of another machine, beside those of the window's own: each once, and not again when its link comes back. E2E_REMOTE_CREWD has it run an
// older crewd.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Process } from "../src/lib/protocol.ts";
import type { Session, Workspace } from "../src/lib/types.ts";
import { addRemote, holdsFor, remoteRequest, waitFor, type Crew, type RemoteDaemon } from "./harness.ts";
import { comeBack, launchQuiet, leave, makeChat, makeService, quiet, startService, system, systemEver, systemIs, toast, toasts, toastsAre, write } from "./notices.ts";

let crew: Crew;
let box: RemoteDaemon;
let there: Workspace;

const ask = <T>(method: string, params?: object) => remoteRequest<T>(box, method, params);
const silent = (before: string[]) =>
  holdsFor(1500, async () => ((await toasts(crew)).join() || (await systemEver(crew)).slice(before.length).join() || true), "nothing is said");

before(async () => {
  crew = await launchQuiet();
  box = await addRemote(crew, "devbox", { latencyMs: 1 });
  there = await ask<Workspace>("workspace_create", { name: "server", path: await crew.makeRepo("server") });
  const old = await makeService(ask, there, "Old", "exit 9");
  await startService(ask, old);
  await waitFor(async () => (await ask<Process[]>("process_list", { workspaceId: there.id }))[0]!.runs[0]?.state === "exited", { message: "it ended before the window looked" });
  await crew.reload();
  await quiet(crew);
});

after(async () => {
  await box?.stop();
  await crew?.close();
});

test("what fails or finishes there is said here, once, and a press goes to it", async () => {
  await silent([]);
  await startService(ask, await makeService(ask, there, "Api", "sleep 0.2; exit 1"));
  await toastsAre(crew, ["Api: Ended with an error (code 1)"]);
  await write(ask, await makeChat(ask, there, "Deploy"), there.path, "ship it");
  await toastsAre(crew, ["Deploy: Reply 1: ship it", "Api: Ended with an error (code 1)"]);
  // It is behind the other until the pointer is there.
  await toast(crew, "Deploy").hover();
  await toast(crew, "Api").click();
  await crew.window.getByRole("region", { name: "Api", exact: true }).getByText("Ended with an error (code 1)").waitFor();
  await toast(crew, "Deploy").click();
  await crew.window.getByRole("tabpanel", { name: "Open tab", exact: true }).getByText("Reply 1: ship it").waitFor();
  await toastsAre(crew, []);
  assert.deepEqual(await systemEver(crew), []);
});

test("it asks for permission there", async () => {
  await leave(crew);
  const chat = await makeChat(ask, there, "Migrate", { autonomy: "auto" });
  await write(ask, chat, there.path, "ask");
  await systemIs(crew, ["Migrate: Asks for permission: touch asked"]);
  await ask("turn_stop", { sessionId: chat.id });
  await systemIs(crew, []);
  await comeBack(crew);
});

test("when its link comes back, what ended meanwhile is said and nothing else is said again", async () => {
  const chat = await makeChat(ask, there, "Backup");
  const service = await startService(ask, await makeService(ask, there, "Worker", "sleep 4; exit 2"));
  await write(ask, chat, there.path, "work 4");
  await waitFor(async () => (await ask<Session>("session_get", { id: chat.id })).status === "working", { message: "it works" });
  await waitFor(() => crew.window.getByRole("button", { name: "Backup", exact: true }).first().isVisible(), { message: "the window knows it" });
  box.link(false);
  await waitFor(async () => (await ask<Session>("session_get", { id: chat.id })).status === "done", { message: "it finished" });
  await waitFor(async () => (await ask<Process[]>("process_list", { workspaceId: there.id })).find(({ id }) => id === service.id)!.runs[0]!.state === "exited", { message: "it ended" });
  assert.deepEqual(await toasts(crew), []);
  box.link(true);
  await waitFor(async () => (await toasts(crew)).toSorted().join("|") === "Backup: Reply 1: work 4|Worker: Ended with an error (code 2)", { timeout: 30_000, message: "both are said" });
  await crew.window.mouse.move(400, 300);
  // The failure waits for the person: its time starts once it is the one in front.
  await toastsAre(crew, [], 20_000);
  box.link(false);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  box.link(true);
  const heard = await makeChat(ask, there, "After");
  await waitFor(() => crew.window.getByRole("button", { name: heard.name, exact: true }).first().isVisible(), { timeout: 30_000, message: "it is heard again" });
  await silent(await systemEver(crew));
  assert.deepEqual(await system(crew), []);
});
