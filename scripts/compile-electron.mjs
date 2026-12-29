import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";

function sha() {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

/** `release` marks the published build, the only one on the installed app's data. */
/** `updateFeed` ({ releases, key }) and `outdir` are for scripts/update-e2e.mjs only: a local feed, its signing key, and a folder of its own. */
export async function compileElectron({ release = false, updateFeed = null, outdir = "electron-dist" } = {}) {
  await build({
    entryPoints: [
      { in: "electron/main.ts", out: "main" },
      { in: "electron/preload.ts", out: "preload" },
      { in: "electron/browser/guest-preload.ts", out: "guest-preload" },
      { in: "electron/browser/popup-preload.ts", out: "popup-preload" },
      { in: "electron/browser/worker-preload.ts", out: "worker-preload" },
    ],
    outdir,
    outExtension: { ".js": ".cjs" },
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    external: ["electron"],
    define: {
      __CREW_SHA__: JSON.stringify(sha()),
      __CREW_RELEASE__: JSON.stringify(release),
      __CREW_UPDATE_FEED__: JSON.stringify(updateFeed),
    },
    logLevel: "warning",
  });
}

/** What compiled Electron code came to, but for the commit it names: another one asks the window to open again (scripts/app-window.sh). */
export function shellOf(dir) {
  const commit = sha();
  const hash = createHash("sha256");
  for (const file of readdirSync(dir).sort()) hash.update(readFileSync(join(dir, file), "utf8").replaceAll(commit, ""));
  return hash.digest("hex").slice(0, 16);
}

if (import.meta.url === new URL(process.argv[1] ?? "", "file:").href) {
  await compileElectron();
}
