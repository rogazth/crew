import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vitest/config";
import { devDaemon } from "./dev/daemon";

// `npm run web:design` names the data dir whose crewd the dev server runs.
const daemonDir = process.env.CREW_WEB_DAEMON;
// Names the tailnet reaches the dev server by, besides its IP (scripts/web-design.mjs).
const allowedHosts = process.env.CREW_WEB_HOSTS?.split(",").filter(Boolean);

export default defineConfig({
  plugins: [react(), tailwindcss(), ...(daemonDir ? [devDaemon(daemonDir)] : [])],
  // pdf.js's CMaps and Type 1 standard fonts, imported inline when a PDF needs one (src/lib/pdfAssets.ts).
  assetsInclude: ["**/*.bcmap", "**/*.pfb"],
  base: "./",
  test: { include: ["src/lib/**/*.test.ts", "electron/**/*.test.ts", "scripts/**/*.test.mjs"], environment: "node" },
  clearScreen: false,
  // The stress specs' render census names components; a minified build would name them `jt`.
  ...(process.env.CREW_KEEP_NAMES ? { esbuild: { keepNames: true } } : {}),
  // The diffs worker lazy-loads Shiki grammars, so it needs a code-splittable
  // format. Vite's IIFE default cannot split.
  worker: { format: "es" },
  server: {
    host: "127.0.0.1",
    port: Number(process.env.CREW_PORT) || 1420,
    strictPort: true,
    watch: { ignored: ["**/reference/**", "**/.crew-dev/**", "**/.crew-dev-design/**"] },
    ...(allowedHosts?.length ? { allowedHosts } : {}),
  },
});
