// Connecting GitHub from the question a new workspace asks, through a `gh` that is a fake on the sandbox's PATH: approved, and everything
// that keeps it from being, with nothing left running. E2E_REMOTE_CREWD runs the other machine on an older crewd, and E2E_OLD says that this one
// is; with E2E_SHOTS=<dir> it leaves pictures there, and E2E_LAYOUT=flat draws them in that layout.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { promisify } from "node:util";
import type { Workspace } from "../src/lib/types.ts";
import { addRemote, launchCrew, MOD, waitFor, type Crew } from "./harness.ts";

const SHOTS = process.env.E2E_SHOTS;
/** crewd 0.13.1 can't list repositories, connected or not. */
const OLD = process.env.E2E_OLD !== undefined;
const OLDER = OLD && "an older crewd lists no repositories";
let crew: Crew;
/** What the window is told that its machine has no `gh`: the real one is in /usr/bin of whoever has it. */
let toolMissing = false;

const file = (name: string) => path.join(crew.home, name);
const said = (name: string) => readFile(file(name), "utf8").catch(() => "");
const page = () => crew.window.getByRole("main", { name: "New workspace" });
const button = (name: string) => page().getByRole("button", { name, exact: true });
const field = () => page().getByRole("combobox");
const code = (words: string) => page().getByRole("list", { name: "Connect GitHub" }).getByText(words, { exact: true });
const repository = () => page().getByRole("option", { name: /^shop/ });

const LISTED = JSON.stringify([
  { nameWithOwner: "ana/shop", description: "The store front", isPrivate: false, pushedAt: "2026-12-01T10:00:00Z", url: "https://github.com/ana/shop" },
  { nameWithOwner: "ana/recipes", description: "", isPrivate: true, pushedAt: "2026-11-01T10:00:00Z", url: "https://github.com/ana/recipes" },
]);

/** Prints what gh 2.108 does with nothing to read from, and ends as `gh-does` says once it is there. The codes go one after another. */
const GH = `#!/bin/sh
case "$*" in
  --version) echo "gh version 2.108.0" ;;
  "auth status "*) [ -f "$HOME/signed-in" ] && echo "Logged in to github.com account ana" || exit 1 ;;
  "auth login --hostname github.com --git-protocol https --web")
    [ -t 0 ] && { echo "? How would you like to proceed?"; exec sleep 600; }
    echo $$ >> "$HOME/gh-pids"
    if grep -q offline "$HOME/gh-does" 2>/dev/null; then echo 'failed to authenticate via web browser: Post "https://github.com/login/device/code": dial tcp: lookup github.com: no such host'; exit 1; fi
    printf '\\033]11;?\\033\\\\\\033[6n\\r\\n\\033[0;31m!\\033[0m Failed to copy one-time code to clipboard\\n\\033[0;33m!\\033[0m First copy your one-time code: \\033[0;1;39mWDJB-'
    sleep 0.1
    printf 'MJ%02d\\033[0m\\nOpen this URL to continue in your web browser: https://github.com/login/device\\n' "$(wc -l < "$HOME/gh-pids")"
    while [ ! -f "$HOME/gh-does" ]; do sleep 0.1; done
    case "$(cat "$HOME/gh-does")" in
      approve) touch "$HOME/signed-in"; echo "Authentication complete."; exit 0 ;;
      expire) echo "failed to authenticate via web browser: This 'device_code' has expired. (expired_token)"; exit 1 ;;
      refuse) echo "failed to authenticate via web browser: The authorization request was denied. (access_denied)"; exit 1 ;;
    esac ;;
  "repo list ana "*) echo '${LISTED}' ;;
  "api "*) cat "$HOME/orgs" 2>/dev/null ;;
  "repo list sso-corp "*) echo "GraphQL: Resource protected by organization SAML enforcement. You must grant your OAuth token access to this organization. (organization)" >&2; exit 1 ;;
  "search repos "*"-- next"*) echo '[{"fullName":"vercel/next.js","description":"The React Framework","isPrivate":false,"pushedAt":"2026-12-01T10:00:00Z","url":"https://github.com/vercel/next.js"}]' ;;
  *) echo '[]' ;;
esac
`;

async function putGh(at: string) {
  await mkdir(path.dirname(at), { recursive: true });
  await writeFile(at, GH);
  await chmod(at, 0o755);
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/** Every one that was started is over. */
const nothingRuns = async (many: number) => {
  const pids = (await said("gh-pids")).trim().split("\n").map(Number);
  assert.equal(pids.length, many);
  await waitFor(async () => !pids.some(alive), { message: "nothing is left running" });
};

async function shot(name: string) {
  if (!SHOTS) return;
  await crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.showInactive());
  const layout = process.env.E2E_LAYOUT ?? "inset";
  for (const colorScheme of layout === "flat" ? (["light"] as const) : (["light", "dark"] as const)) {
    await crew.window.emulateMedia({ colorScheme });
    await crew.window.waitForTimeout(300);
    await crew.window.screenshot({ path: path.join(SHOTS, `git-${name}-${layout}-${colorScheme}.png`) });
  }
  await crew.window.emulateMedia({ colorScheme: null });
}

/** To "Which repository?" of a new workspace. */
async function toGithub(machine?: string) {
  await crew.window.keyboard.press(`${MOD}+o`);
  await page().getByRole("textbox", { name: "Name" }).fill("Store");
  await button("Continue").click();
  if (machine) {
    await page().getByRole("button", { name: /^Machine/ }).click();
    const there = crew.window.getByRole("menuitemradio", { name: machine }).or(crew.window.getByRole("option", { name: machine })).or(crew.window.getByRole("menuitem", { name: machine })).first();
    await there.waitFor();
    if ((await there.getAttribute("aria-disabled")) === "true" || (await there.getAttribute("data-disabled")) !== null) return false;
    await there.click();
  }
  await button("GitHub").click();
  await field().waitFor();
  return true;
}

before(async () => {
  crew = await launchCrew();
  crew.window.setDefaultTimeout(15_000);
  await crew.window.routeWebSocket(/.*/, (socket) => {
    const server = socket.connectToServer();
    const asked = new Set<number>();
    socket.onMessage((message) => {
      if (typeof message === "string" && message.includes('"github_repos"')) asked.add((JSON.parse(message) as { id: number }).id);
      server.send(message);
    });
    server.onMessage((message) => {
      if (toolMissing && typeof message === "string") {
        const heard = JSON.parse(message) as { id?: number };
        if (heard.id !== undefined && asked.has(heard.id)) return socket.send(JSON.stringify({ id: heard.id, ok: true, result: { status: { state: "missing", login: null }, repos: [], failed: [], truncated: [] } }));
      }
      socket.send(message);
    });
  });
  if (process.env.E2E_LAYOUT === "flat") {
    await crew.window.evaluate(() => {
      for (const key of Object.keys(localStorage)) if (localStorage[key]!.includes('"layout":"inset"')) localStorage[key] = localStorage[key]!.replace('"layout":"inset"', '"layout":"flat"');
    });
  }
  await crew.reload();
});
after(async () => {
  await crew?.close();
});
/** Out of the workspace the test before was making, which a reload would keep, as a person leaves it. */
async function discardNewWorkspace() {
  if (!(await page().isVisible())) return;
  await crew.window.keyboard.press(`${MOD}+w`);
  await crew.window.getByRole("dialog", { name: "Discard this workspace?" }).getByRole("button", { name: "Discard" }).click();
  await page().waitFor({ state: "detached" });
}

beforeEach(async () => {
  toolMissing = false;
  await discardNewWorkspace();
  for (const name of ["gh-does", "gh-pids", "signed-in", "orgs", "xdg-open.log"]) await rm(file(name), { force: true });
  await putGh(file(".local/bin/gh"));
  // It remembers for a minute what `gh` said.
  if (!OLD) await crew.request("github_status", { refresh: true });
  await crew.app.evaluate(({ clipboard }) => clipboard.writeText("something else"));
  await crew.reload();
});

const clipboard = () => crew.app.evaluate(({ clipboard: held }) => held.readText());

test("a press, a code that is copied already, GitHub in their own browser, and the list comes by itself", { skip: OLDER }, async () => {
  await toGithub();
  await button("Connect GitHub").waitFor();
  await waitFor(() => button("Connect GitHub").evaluate((el) => el === document.activeElement), { message: "the invitation has the keys" });
  await shot("invite");
  await button("GitLab Preview").click();
  await page().getByText("Crew can’t connect GitLab yet. Paste a link instead.").waitFor();
  assert.ok(await field().evaluate((el) => el === document.activeElement), "a link can be pasted at once");
  await shot("gitlab");

  await button("Connect GitHub").focus();
  await crew.window.keyboard.press("Enter");
  await code("WDJB-MJ01").waitFor();
  await button("Copied").waitFor();
  assert.equal(await clipboard(), "WDJB-MJ01");
  assert.ok(await button("Open GitHub").evaluate((el) => el === document.activeElement), "the keys are on the way on");
  await shot("code");
  assert.equal(await said("xdg-open.log"), "", "nothing opens by itself");
  await crew.app.evaluate(({ clipboard: held }) => held.writeText("copied meanwhile"));
  await crew.window.keyboard.press("Enter");
  await waitFor(async () => (await said("xdg-open.log")) === "https://github.com/login/device\n", { message: "GitHub opens in their browser" });
  await waitFor(async () => (await clipboard()) === "WDJB-MJ01", { message: "the code is what they paste" });

  // A link typed meanwhile is listed under the field, and it goes on.
  await field().fill("github.com/acme/tools");
  await page().getByRole("option", { name: /^tools/ }).waitFor();
  // Cut, say: the code coming back leaves the clipboard alone.
  await crew.app.evaluate(({ clipboard: held }) => held.writeText("the link I cut"));
  await field().fill("");
  await code("WDJB-MJ01").waitFor();
  await crew.window.waitForTimeout(500);
  assert.equal(await clipboard(), "the link I cut");
  await button("Open GitHub").focus();

  await writeFile(file("gh-does"), "approve");
  await repository().waitFor();
  assert.equal(await page().getByText("@ana", { exact: true }).count(), 1);
  assert.ok(await field().evaluate((el) => el === document.activeElement), "the keys are where the list is searched");
  await shot("connected");
  await nothingRuns(1);
});

test("what goes wrong is said, with one way on", { skip: OLDER }, async () => {
  const goes = async (how: string, words: string, act: string) => {
    await writeFile(file("gh-does"), how);
    await page().getByRole("alert").filter({ hasText: words }).waitFor();
    await shot(how);
    assert.ok(await button(act).evaluate((el) => el === document.activeElement), "the keys are on it");
    await rm(file("gh-does"));
    await button(act).click();
  };
  await toGithub();
  await button("Connect GitHub").click();
  await code("WDJB-MJ01").waitFor();
  await goes("expire", "That code ran out", "Get a new code");
  await code("WDJB-MJ02").waitFor();
  await waitFor(async () => (await clipboard()) === "WDJB-MJ02", { message: "the new one is copied" });
  await goes("refuse", "It was not allowed on GitHub", "Try again");
  await code("WDJB-MJ03").waitFor();
  await button("Cancel").click();
  await writeFile(file("gh-does"), "offline");
  await button("Connect GitHub").click();
  await goes("offline", "Couldn’t reach GitHub", "Try again");
  await code("WDJB-MJ05").waitFor();
  await writeFile(file("gh-does"), "approve");
  await repository().waitFor();
  await nothingRuns(5);
});

test("left halfway, nothing goes on: by Cancel, by leaving the page, by a reload", { skip: OLDER }, async () => {
  await toGithub();
  await button("Connect GitHub").click();
  await code("WDJB-MJ01").waitFor();
  await button("Cancel").click();
  await button("Connect GitHub").waitFor();
  await nothingRuns(1);

  await button("Connect GitHub").click();
  await code("WDJB-MJ02").waitFor();
  await crew.window.keyboard.press("Escape");
  await button("GitHub").waitFor();
  await nothingRuns(2);

  await button("GitHub").click();
  await button("Connect GitHub").click();
  await code("WDJB-MJ03").waitFor();
  await button("Copied").waitFor();
  await crew.app.evaluate(({ clipboard: held }) => held.writeText("something else"));
  // Not the harness's reload: the person is back where they were, with the window's places covered.
  await crew.window.reload();
  await button("GitHub").waitFor();
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByText("Store", { exact: true }).waitFor();
  await nothingRuns(3);
  await button("GitHub").click();
  await button("Connect GitHub").waitFor();
  await nothingRuns(3);
  assert.equal(await clipboard(), "something else");
});

test("signed in somewhere else meanwhile, it is seen on coming back", { skip: OLDER }, async () => {
  await toGithub();
  await button("Connect GitHub").waitFor();
  await writeFile(file("signed-in"), "");
  await crew.window.evaluate(() => window.dispatchEvent(new Event("focus")));
  await repository().waitFor();
});

test("an organization that can't be listed says why, a second press takes one out, and a search brings the rest of GitHub", { skip: OLDER }, async () => {
  await writeFile(file("signed-in"), "");
  await writeFile(file("orgs"), "sso-corp\n");
  // crewd remembers the list it made before.
  await crew.request("github_repos", { refresh: true });
  await toGithub();
  await page().getByText("Couldn’t list sso-corp: it needs SSO approval").waitFor();
  const picked = (name: RegExp, on: boolean) => page().getByRole("option", { name, selected: on }).waitFor();
  await repository().click();
  await picked(/^shop/, true);
  await repository().click();
  await picked(/^shop/, false);
  await field().fill("next");
  await page().getByText("More on GitHub").waitFor();
  await page().getByRole("option", { name: /^next\.js vercel/ }).click();
  await picked(/^next\.js/, true);
});

test("without GitHub's tool: it is said before anything is installed, and its checksum has to be right", { skip: OLDER || process.platform !== "linux" && "a Mac may have Homebrew" }, async () => {
  // A release of its own, served by a `curl` that is a fake too.
  const release = file("release");
  const name = `gh_9.9.9_linux_${process.arch === "arm64" ? "arm64" : "amd64"}`;
  await putGh(path.join(release, name, "bin/gh"));
  const run = promisify(execFile);
  await run("tar", ["-czf", `${name}.tar.gz`, name], { cwd: release });
  const { stdout } = await run("sha256sum", [`${name}.tar.gz`], { cwd: release });
  const sums = path.join(release, "gh_9.9.9_checksums.txt");
  await writeFile(sums, `${"0".repeat(64)}  ${name}.tar.gz\n`);
  const curl = file(".local/bin/curl");
  await writeFile(
    curl,
    `#!/bin/sh
for last; do :; done
echo "$last" >> "$HOME/curl.log"
case "$last" in
  https://github.com/cli/cli/releases/latest) printf 'https://github.com/cli/cli/releases/tag/v9.9.9' ;;
  https://github.com/cli/cli/releases/download/v9.9.9/*)
    while [ "$1" != -o ]; do shift; done
    while [ -f "$HOME/hold" ]; do sleep 0.1; done
    cp "$HOME/release/\${last##*/}" "$2" ;;
  *) exit 22 ;;
esac
`,
  );
  await chmod(curl, 0o755);
  await rm(file(".local/bin/gh"));
  await putGh(file(".local/bin/gh"));
  toolMissing = true;
  await toGithub();
  await page().getByText("Crew needs a small tool from GitHub", { exact: true }).waitFor();
  await page().getByText(/^GitHub CLI, from github\.com\/cli\/cli into ~\/\.local\/bin/).waitFor();
  await shot("missing");
  assert.equal(await said("curl.log"), "", "nothing is asked for before the press");
  await rm(file(".local/bin/gh"));

  await writeFile(file("hold"), "");
  await button("Install").click();
  await page().getByText("Getting GitHub’s tool").waitFor();
  await shot("installing");
  await rm(file("hold"));
  await page().getByRole("alert").filter({ hasText: "Couldn’t get GitHub’s tool" }).waitFor();
  assert.equal(await said(".local/bin/gh"), "", "one that is not what it says is not put there");

  await writeFile(sums, stdout);
  await button("Try again").click();
  await code("WDJB-MJ01").waitFor();
  assert.equal(await said(".local/bin/gh"), GH);
  toolMissing = false;
  await writeFile(file("gh-does"), "approve");
  await repository().waitFor();
  await nothingRuns(1);
});

test("the same in a workspace's settings, in a narrow window", { skip: OLDER }, async () => {
  const { id } = await crew.request<Workspace>("workspace_create_new", { name: "Trip", repos: [] });
  await crew.request("active_workspace_set", { id });
  await crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(900, 640));
  await crew.reload();
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Workspace settings" }).click();
  await crew.window.getByRole("navigation", { name: "Workspace settings" }).getByRole("button", { name: "Folders", exact: true }).click();
  const settings = crew.window.getByRole("main", { name: "Workspace settings" });
  await settings.getByRole("button", { name: "Add", exact: true }).click();
  await crew.window.getByRole("menuitem", { name: "GitHub" }).click();
  await settings.getByRole("button", { name: "Connect GitHub" }).waitFor();
  await shot("settings-invite");
  await settings.getByRole("button", { name: "Connect GitHub" }).click();
  await settings.getByText("WDJB-MJ01", { exact: true }).waitFor();
  await shot("settings-code");
  await writeFile(file("gh-does"), "approve");
  await settings.getByRole("option", { name: /^shop/ }).waitFor();
  await nothingRuns(1);
  await crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1280, 800));
  // A reload stays in the settings.
  await crew.window.keyboard.press("Escape");
  await settings.getByRole("button", { name: "Add", exact: true }).waitFor();
  await crew.window.keyboard.press("Escape");
  await settings.waitFor({ state: "detached" });
});

test("on another machine it is that one's account, and it says so", { skip: OLDER }, async (t) => {
  const remote = await addRemote(crew, "devbox");
  t.after(() => remote.stop());
  if (!(await toGithub("devbox"))) return t.skip("an older crewd can't take a new workspace");
  await button("Connect GitHub on devbox").waitFor();
  await shot("devbox");
  await button("Connect GitHub on devbox").click();
  await code("WDJB-MJ01").waitFor();
  await writeFile(file("gh-does"), "approve");
  await repository().waitFor();
  await page().getByText("@ana on devbox", { exact: true }).waitFor();
  await shot("devbox-connected");
  await nothingRuns(1);
});

test("a Crew too old to list them says so, and offers nothing it can't do", { skip: !OLD && "for E2E_OLD" }, async () => {
  await toGithub();
  await page().getByText(/^Update Crew on .+ to see your repositories$/).waitFor();
  assert.equal((await button("Connect GitHub").count()) + (await button("Try again").count()), 0);
  await shot("old");
  await field().fill("github.com/acme/tools");
  await page().getByRole("option", { name: /^tools/ }).waitFor();
});
