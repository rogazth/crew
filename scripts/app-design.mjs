// The app on the seeded design profile, on a port of its own, so it runs next
// to a regular `npm run app` without sharing its data. `npm run web:design` is
// the same profile in a browser.
//
//   npm run app:design                              → seeds on first run, then opens the app
//   npm run app:design -- --reseed                  → wipes the profile and seeds it again
//   npm run app:design -- --missing=grok,opencode   → those CLIs read as not installed
import { spawn } from "node:child_process";
import { join } from "node:path";
import { designEnv, linked, prepare, root, startMachines, startRuns } from "./design-env.mjs";

const argv = process.argv.slice(2);
const env = await designEnv(argv);
// A linked worktree lets app.mjs take a free port, so it runs beside the main
// checkout's app:design instead of colliding on 1421.
if (!linked) env.CREW_PORT ||= "1421";
prepare(argv, env);
const machines = startMachines(env);

const launchedAt = Date.now();
const app = spawn(process.execPath, [join(root, "scripts/app.mjs")], { cwd: root, env, stdio: "inherit" });
app.on("exit", (code) => {
  for (const machine of machines) machine.kill("SIGTERM");
  process.exit(code ?? 0);
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => app.kill(signal));

startRuns(launchedAt, "app:design").catch((error) => console.warn(`app:design: the seeded processes did not start: ${error.message ?? error}`));
