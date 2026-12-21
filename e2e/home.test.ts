// Home: the workspace a fresh install lands in, made with a folder of its own
// among the others (~/Crew/workspaces/home); a message from its start page starts a claude session
// there with that message; projects open under it on the rail, and it cannot
// be removed.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Workspace } from "../src/lib/types.ts";
import { launchCrew, MOD, waitFor, type Crew } from "./harness.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew({ repos: [] });
});

after(async () => {
  await crew?.close();
});

async function home(): Promise<Workspace> {
  let found: Workspace | undefined;
  await waitFor(async () => {
    found = (await crew.request<Workspace[]>("workspace_list")).find((workspace) => workspace.home);
    return found !== undefined;
  }, { message: "home was never made" });
  return found!;
}

const homeMark = () => crew.window.locator("[data-home-mark]");

test("a fresh install lands in home, made with its folder", async () => {
  const made = await home();
  // The sandbox's data dir has no layout.json, so the workspaces' folders are inside it, Home's among them.
  assert.equal(made.path, path.join(crew.userData, "work", "workspaces", "home"));
  assert.equal(made.root, made.path, "Home's sessions start in its own folder");
  assert.ok(existsSync(made.path), "home's folder was not made");
  await homeMark().and(crew.window.locator('[aria-current="true"]')).waitFor();
  await crew.window.getByRole("heading", { name: "Welcome to Crew" }).waitFor();
  assert.equal(await crew.window.locator("[data-rail-marks] button[data-nav]").count(), 0, "home is listed among the projects");
  await assert.rejects(crew.request("workspace_delete", { id: made.id }), /Home cannot be removed/);
});

test("a project opens under home, and ⇧⌘H goes back home", async () => {
  const dir = await crew.makeRepo("app");
  const project = await crew.addWorkspace(dir);
  const projectMark = crew.window.locator(`[data-rail-marks] button[data-nav][aria-label="${project.name}"]`);
  await projectMark.and(crew.window.locator('[aria-current="true"]')).waitFor();

  await crew.window.keyboard.press(`${MOD}+Shift+H`);
  await homeMark().and(crew.window.locator('[aria-current="true"]')).waitFor();
  const active = await crew.request<string | null>("active_workspace_get");
  assert.equal(active, (await home()).id);

  await crew.window.keyboard.press(`${MOD}+1`);
  await projectMark.and(crew.window.locator('[aria-current="true"]')).waitFor();
});
