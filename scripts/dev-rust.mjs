// Builds this checkout's crewd and CLI, and again on every edit to a crate.
import { spawn } from "node:child_process";
import { watch } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;

export function buildRust(env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn("cargo", ["build", "-p", "crewd", "-p", "crew-cli"], { cwd: root, stdio: "inherit", env });
    child.on("error", reject);
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`cargo build exited ${code}`))));
  });
}

/** Edits during a build queue one more. `onBuilt` runs after each build that worked. */
export function watchRust({ env = process.env, onBuilt = () => {} } = {}) {
  let building = false;
  let again = false;
  let timer;
  const build = async () => {
    if (building) {
      again = true;
      return;
    }
    building = true;
    do {
      again = false;
      console.log("crew: rust changed, rebuilding crewd");
      await buildRust(env).then(onBuilt).catch((error) => console.error(error.message));
    } while (again);
    building = false;
  };
  const changed = (_event, name) => {
    if (!name || !/\.(rs|toml)$|Cargo\.lock$/.test(name)) return;
    clearTimeout(timer);
    timer = setTimeout(build, 300);
  };
  watch(join(root, "crates"), { recursive: true }, changed);
  watch(root, changed);
}
