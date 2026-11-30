// Asks GitHub's Audit about one commit, now, for `npm run release`. The last run on
// master is not enough: it says nothing of commits made since, nor of an advisory
// published after it ran. So the commit about to be tagged is audited by the same
// workflow the Release run holds its publish on, and the tag waits for the answer.
// Needs gh, signed in; without it there is nobody to ask.
import { spawn } from "node:child_process";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const WORKFLOW = "audit.yml";
// A run this recent already read today's advisories: a release retried right after one is not audited twice.
const FRESH_MS = 30 * 60_000;
// How long a pushed or dispatched run may take to show up in the list.
const APPEAR_MS = 90_000;
const POLL_MS = 3_000;

function gh(args, { show = false } = {}) {
  return new Promise((resolve) => {
    const child = spawn("gh", args, { stdio: show ? "inherit" : ["ignore", "pipe", "pipe"], cwd: ROOT });
    let out = "";
    child.stdout?.on("data", (chunk) => {
      out += chunk.toString();
    });
    child.stderr?.resume();
    child.on("error", () => resolve({ ok: false, out: "" }));
    child.on("exit", (code) => resolve({ ok: code === 0, out: out.trim() }));
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Whether gh is there and signed in, so Audit can be asked at all. */
export async function canAskAudit() {
  return (await gh(["auth", "status"])).ok;
}

/** Audit's runs on `sha`, newest first. Null when GitHub did not answer. */
async function runsOn(sha) {
  const { ok, out } = await gh([
    "run", "list", "--workflow", WORKFLOW, "--commit", sha, "--limit", "20",
    "--json", "databaseId,status,conclusion,createdAt,url",
  ]);
  if (!ok) return null;
  try {
    return JSON.parse(out);
  } catch {
    return null;
  }
}

/** A run that still counts: recent, and not one that was called off before it could answer. */
function standing(run, fresh) {
  if (Date.now() - Date.parse(run.createdAt) > fresh) return false;
  return run.status !== "completed" || run.conclusion === "success" || run.conclusion === "failure";
}

/**
 * Audit's verdict on `sha`, which must be the tip of `branch` on origin: a run
 * on it from the last half hour, else the one its push just started (`pushed`),
 * else one dispatched here. Waits for the run to end, showing it as it goes.
 *
 * `{ passed, url }`, or `{ passed: false, reason }` when no verdict was reached.
 */
export async function auditCommit(sha, branch, { pushed = false, fresh = FRESH_MS } = {}) {
  const known = await runsOn(sha);
  if (!known) return { passed: false, reason: "GitHub did not list the Audit runs." };

  let run = known.find((candidate) => standing(candidate, fresh));
  if (!run) {
    if (!pushed) {
      const dispatched = await gh(["workflow", "run", WORKFLOW, "--ref", branch]);
      if (!dispatched.ok) return { passed: false, reason: `Could not start ${WORKFLOW} on ${branch}.` };
    }
    const seen = new Set(known.map((old) => old.databaseId));
    const deadline = Date.now() + APPEAR_MS;
    while (!run && Date.now() < deadline) {
      await sleep(POLL_MS);
      run = (await runsOn(sha))?.find((candidate) => !seen.has(candidate.databaseId));
    }
    if (!run) return { passed: false, reason: `No Audit run on ${sha.slice(0, 8)} showed up in ${APPEAR_MS / 1000}s.` };
  }

  if (run.status !== "completed") {
    console.log(`Waiting for Audit on ${sha.slice(0, 8)}: ${run.url}`);
    await gh(["run", "watch", String(run.databaseId), "--interval", "10"], { show: true });
    const { ok, out } = await gh(["run", "view", String(run.databaseId), "--json", "status,conclusion,url"]);
    if (!ok) return { passed: false, reason: `Could not read how the Audit run ended: ${run.url}` };
    run = JSON.parse(out);
    if (run.status !== "completed") return { passed: false, reason: `The Audit run has not ended: ${run.url}` };
  }
  return run.conclusion === "success"
    ? { passed: true, url: run.url }
    : { passed: false, url: run.url, reason: `Audit ended in ${run.conclusion}.` };
}
