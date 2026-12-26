import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { devDaemon } from "./dev/daemon.ts";

// `npm run web:design` names the data dir whose crewd the dev server runs.
const daemonDir = process.env.CREW_WEB_DAEMON;

const port = Number(process.env.CREW_PORT) || 1420;

// dicebear checks each style against its schema as it reads it. Ours are the package's own, and the check is 160 KB of compiled code.
const trustedAvatarStyles = {
  name: "crew:trusted-avatar-styles",
  enforce: "pre" as const,
  resolveId: (id: string, importer?: string) => (id.endsWith("/StyleValidator.js") && importer?.includes("@dicebear") ? "\0trusted-style" : null),
  load: (id: string) => (id === "\0trusted-style" ? "export class StyleValidator { static validate() {} }" : null),
};

export default defineConfig({
  // One for each port: Vite locks the folder to one server, and `app:host` and `web:design` run side by side from one checkout.
  cacheDir: `node_modules/.vite/${port}`,
  // React Compiler writes the memoization: no useMemo, useCallback or memo by hand (eslint.config.js).
  plugins: [trustedAvatarStyles, react(), babel({ presets: [reactCompilerPreset()] }), tailwindcss(), ...(daemonDir ? [devDaemon(daemonDir)] : [])],
  base: "./",
  test: { include: ["src/**/*.test.ts", "electron/**/*.test.ts", "scripts/**/*.test.mjs"], environment: "node" },
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    watch: { ignored: ["**/reference/**", "**/target/**", "**/dev/prototype/**", "**/.crew-dev/**", "**/.crew-dev-design/**"] },
  },
});
