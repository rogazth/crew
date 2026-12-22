// Repositories from GitHub, through GitHub CLI. In "New workspace", signed out it says how to sign in, and "Check
// again" sees the sign-in; signed in it lists the person's repositories and their organizations', says the
// organization it couldn't list, and a press puts one in or takes it out. "Add repository", in a workspace's
// settings, marks the ones the workspace has and searches GitHub for the rest. The `gh` is a
// fake on the sandbox's PATH whose repositories are folders here (`file://`), so the copies run without a network.
import assert from "node:assert/strict";
import { chmod, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Workspace } from "../src/lib/types.ts";
import { launchCrew, MOD, pressChord, waitFor, workspaceMark, type Crew } from "./harness.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew({ repos: [] });
});

after(async () => {
  await crew?.close();
});

const named = async (name: string) => (await crew.request<Workspace[]>("workspace_list")).find((workspace) => workspace.name === name);

const listed = (fullName: string, url: string, description: string | null, isPrivate = false, key = "nameWithOwner") => ({
  [key]: fullName,
  description,
  isPrivate,
  pushedAt: "2026-12-01T10:00:00Z",
  url,
});

/** A `gh` signed in as ana once `$HOME/gh-state` says `in`; acme lists, sso-corp wants single sign-on. */
async function fakeGh(repos: { notes: string; shop: string; next: string }) {
  const own = JSON.stringify([listed("ana/notes", `file://${repos.notes}`, null, true)]);
  const acme = JSON.stringify([listed("acme/shop", `file://${repos.shop}`, "The store front")]);
  const found = JSON.stringify([listed("vercel/next.js", `file://${repos.next}`, "The React Framework", false, "fullName")]);
  const script = `#!/bin/sh
state=$(cat "$HOME/gh-state" 2>/dev/null)
case "$*" in
  "auth status --hostname github.com")
    if [ "$state" = in ]; then
      echo "github.com"; echo "  ✓ Logged in to github.com account ana (keyring)"; echo "  - Active account: true"
    else
      echo "You are not logged into any GitHub hosts. To log in, run: gh auth login" >&2; exit 1
    fi ;;
  "api --paginate user/orgs --jq .[].login") printf 'acme\\nsso-corp\\n' ;;
  "repo list ana "*) echo '${own}' ;;
  "repo list acme "*) echo '${acme}' ;;
  "repo list sso-corp "*) echo "GraphQL: Resource protected by organization SAML enforcement. You must grant your OAuth token access to this organization. (organization)" >&2; exit 1 ;;
  "search repos "*"-- next"*) echo '${found}' ;;
  "search repos "*) echo '[]' ;;
  *) echo "unexpected: $*" >&2; exit 1 ;;
esac
`;
  const gh = path.join(crew.home, ".local/bin/gh");
  await writeFile(gh, script);
  await chmod(gh, 0o755);
}

test("Add repository lists the person's GitHub repositories through GitHub CLI and adds several at once", async () => {
  await fakeGh({ notes: await crew.makeRepo("notes"), shop: await crew.makeRepo("shop"), next: await crew.makeRepo("next.js") });
  const page = crew.window;

  await pressChord(crew, `${MOD}+o`);
  const dialog = page.getByRole("dialog", { name: "New workspace" });
  await dialog.getByRole("textbox", { name: "Name" }).fill("Tienda");

  // Signed out: how to sign in, and "Check again" once that's done.
  await dialog.getByRole("button", { name: "From GitHub" }).click();
  const github = dialog.getByRole("group", { name: "From GitHub" });
  await github.getByText("run gh auth login in Terminal").waitFor();
  await writeFile(path.join(crew.home, "gh-state"), "in");
  await github.getByRole("button", { name: "Check again" }).click();

  // Theirs and acme's; sso-corp's couldn't be listed, and says why. A press puts one in, another takes it out.
  await github.getByText("Couldn’t list sso-corp: it needs SSO approval").waitFor();
  const notes = github.locator('[data-repo-option="ana/notes"]');
  await notes.click();
  await github.locator('[data-repo-option="ana/notes"][aria-selected="true"]').waitFor();
  await notes.click();
  await github.locator('[data-repo-option="ana/notes"][aria-selected="false"]').waitFor();
  await notes.click();
  await github.locator('[data-repo-option="acme/shop"]').click();
  await github.locator('[data-repo-option="acme/shop"][aria-selected="true"]').waitFor();
  await github.getByRole("button", { name: "Done" }).click();
  await github.waitFor({ state: "detached" });
  const list = dialog.getByRole("list", { name: "Folders and repositories" });
  await list.locator('[data-draft="notes"]').waitFor();
  await list.locator('[data-draft="shop"]').waitFor();

  await dialog.getByRole("button", { name: "Create workspace" }).click();
  await dialog.waitFor({ state: "detached" });
  await workspaceMark(crew, "Tienda").waitFor();
  await waitFor(async () => (await named("Tienda"))?.repos?.every((repo) => repo.state === "ready") && (await named("Tienda"))?.repos?.length === 2, {
    timeout: 20_000,
    message: "both copies finish",
  });

  // In its settings: what it has is marked as there; GitHub's search brings the rest.
  await page.getByRole("navigation", { name: "Workspace", exact: true }).getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Workspace settings" });
  await settings.getByRole("button", { name: "Add repository" }).click();
  const finder = page.getByRole("group", { name: "Add repository" });
  const options = finder.getByRole("listbox", { name: "Repositories to add" });
  const shop = options.locator('[data-repo-option="acme/shop"]');
  await shop.getByText("Already in this workspace").waitFor();
  assert.equal(await shop.getAttribute("aria-disabled"), "true");
  const search = finder.getByRole("combobox", { name: "Search your repositories or paste an address" });
  await search.fill("next");
  await finder.getByText("More on GitHub").waitFor();
  await options.locator('[data-repo-option="vercel/next.js"]').click();
  await finder.getByRole("button", { name: "Add", exact: true }).click();
  await finder.waitFor({ state: "detached" });
  await settings.locator('[data-repo="next.js"] [data-state="ready"]').waitFor({ timeout: 20_000 });
});
