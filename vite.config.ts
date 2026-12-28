import { readFileSync } from "node:fs";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { devDaemon } from "./dev/daemon.ts";
import { mouseHover } from "./dev/hover.ts";

// `npm run web:design` names the data dir whose crewd the dev server runs.
const daemonDir = process.env.CREW_WEB_DAEMON;

const port = Number(process.env.CREW_PORT) || 1420;

// What the window only acts out (src/lib/pretend.ts) never gets into a release: such a file is empty there, so one that is asked for by name
// from real code stops the build, and one that comes later has nothing in it. The phone's page (VITE_PRETEND=designs) has only the designs.
// Which are the designs is asked for as it builds: were it imported above, the dev server and its crewd would start again whenever the list changes.
let isLeftOut: (path: string, pretend: string | undefined) => boolean;
const nothingPretended = {
  name: "crew:nothing-pretended",
  enforce: "pre" as const,
  apply: (_: unknown, { command }: { command: string }) => command === "build",
  async buildStart() {
    ({ isLeftOut } = await import(new URL("src/lib/designs.ts", import.meta.url).href));
  },
  load: (id: string) => (isLeftOut(id.split("?")[0]!, process.env.VITE_PRETEND) ? "export {};" : null),
  // Data made of numbers alone has no words to be found by in what came out (scripts/phone/acted.mjs): that its file gave nothing is seen here.
  // Asked for whole (import * as), an empty one still gives an empty object: so it is what went in that is looked at.
  generateBundle(this: { error: (message: string) => never; getModuleInfo: (id: string) => { code: string | null } | null }, _: unknown, bundle: Record<string, { modules?: Record<string, unknown> }>) {
    for (const { modules = {} } of Object.values(bundle))
      for (const id of Object.keys(modules))
        if (isLeftOut(id.split("?")[0]!, process.env.VITE_PRETEND) && this.getModuleInfo(id)?.code?.trim() !== "export {};") this.error(`${id} is only acted out, and got into the page`);
  },
};

// What pdf.js decodes two rare kinds of picture with, in plain code. Its worker asks for them by their own names (src/kit/view/openPdf.ts).
const pdfDecoders = {
  name: "crew:pdf-decoders",
  apply: "build" as const,
  generateBundle(this: { emitFile: (file: { type: "asset"; fileName: string; source: string }) => void }) {
    for (const name of ["jbig2_nowasm_fallback.js", "openjpeg_nowasm_fallback.js"]) this.emitFile({ type: "asset", fileName: `pdf/${name}`, source: readFileSync(`node_modules/pdfjs-dist/wasm/${name}`, "utf8") });
  },
};

export default defineConfig({
  // One for each port: Vite locks the folder to one server, and `app:host` and `web:design` run side by side from one checkout.
  cacheDir: `node_modules/.vite/${port}`,
  // React Compiler writes the memoization: no useMemo, useCallback or memo by hand (eslint.config.js).
  plugins: [nothingPretended, pdfDecoders, react(), babel({ presets: [reactCompilerPreset()] }), tailwindcss(), ...(daemonDir ? [devDaemon(daemonDir)] : [])],
  base: "./",
  test: { include: ["src/**/*.test.ts", "electron/**/*.test.ts", "scripts/**/*.test.mjs"], environment: "node" },
  css: { postcss: { plugins: [mouseHover] } },
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    watch: { ignored: ["**/reference/**", "**/target/**", "**/dev/prototype/**", "**/.crew-dev/**", "**/.crew-dev-design/**"] },
  },
});
