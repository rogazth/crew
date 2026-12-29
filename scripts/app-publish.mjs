// Gives the window of `npm run app:host -- --installed --still` the code as it
// is now, page and Electron together, only if all of it comes out whole. If not,
// the window goes on with what it has.
//
//   npm run app:publish             → compiles it and gives it to the window
//   npm run app:publish -- --back   → gives it the one before
//
// The page keeps what `npm run app:host` has from Vite and a release has not:
// what is only acted out (src/lib/pretend.ts).
import { copyFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { compileElectron, shellOf } from "./compile-electron.mjs";
import { codeNow } from "./phone/code.mjs";
import { looked } from "./phone/drawn.mjs";
import { pointTo } from "./phone/releases.mjs";
import { publish, root } from "./publishing.mjs";
import { windowServer } from "./window-server.mjs";

process.chdir(root);
const home = process.env.CREW_APP_RELEASES || join(homedir(), ".crew-dev/app");
const MADE_OF = ["src", "electron", "index.html", "vite.config.ts", "package.json", "package-lock.json"];

await publish({
  home,
  who: "app:publish",
  whom: "The window",
  projects: ["tsconfig.json", "tsconfig.electron.json"],
  async make({ making, build }) {
    const from = codeNow(root, MADE_OF);
    build({ VITE_PRETEND: "1", CREW_WEB_DAEMON: "" });
    const out = join(making, "electron-dist");
    try {
      await compileElectron({ outdir: out });
    } catch (error) {
      return `Electron's code did not compile (${error.message.split("\n")[0]})`;
    }
    writeFileSync(join(making, "shell"), shellOf(out));
    copyFileSync("package.json", join(making, "package.json"));
    copyFileSync("node_modules/electron/checksums.json", join(making, "electron-checksums.json"));
    writeFileSync(join(making, "electron-version"), JSON.parse(readFileSync("node_modules/electron/package.json", "utf8")).version);
    // Other hands are in the checkout: the page and Electron's code are of one moment or of none.
    if (codeNow(root, MADE_OF) !== from) return "the code changed while it was compiled; publish again";
    // Served as the window will get it, for the look.
    pointTo(making, ".");
    try {
      return await looked(windowServer(making), "#root > *");
    } finally {
      rmSync(join(making, "current"));
    }
  },
});
