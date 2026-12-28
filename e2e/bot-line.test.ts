// The line under a bot of another machine. With E2E_REMOTE_CREWD that machine runs an older crewd, which does not say it: the window reads it
// from the chat's end.
import { after, before, test } from "node:test";
import type { Workspace } from "../src/lib/types.ts";
import { agentAtWork } from "./agents.ts";
import { addRemote, launchCrew, remoteRequest, waitFor, type Crew, type RemoteDaemon } from "./harness.ts";
import { goToMachine } from "./terminals.ts";

let crew: Crew;
let remote: RemoteDaemon;
let workspace: Workspace;

before(async () => {
  crew = await launchCrew();
  remote = await addRemote(crew, "devbox");
  workspace = await goToMachine(crew, remote, await crew.makeRepo("api"), "api");
});
after(async () => {
  await remote?.stop();
  await crew?.close();
});

test("under its name goes the last thing said, and what is said next", async () => {
  const request = <T>(method: string, params?: object) => remoteRequest<T>(remote, method, method === "turn_start" ? { ...params, cwd: workspace.path } : params);
  const agent = await agentAtWork(crew, { name: "Ada", on: { machine: "devbox", workspaceId: workspace.id, request } });
  const row = crew.window.getByRole("region", { name: "Bots", exact: true }).getByRole("button", { name: "Ada", exact: true });
  const says = (line: RegExp) => waitFor(async () => line.test(await row.innerText()), { message: `it says ${line}` });
  await says(/^Ada\n+You: \S/);
  if (process.env.E2E_REMOTE_CREWD) return;
  await agent.tool("send_message", { to: "user", text: "The **build** is green" });
  await says(/The build is green/);
});
