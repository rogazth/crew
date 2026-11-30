import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const mockTransport = fileURLToPath(new URL("./dev/tauri-mock/transport.ts", import.meta.url));
const liveTransport = fileURLToPath(new URL("./src/lib/client/transport.ts", import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // pdf.js's CMaps and Type 1 standard fonts, imported inline when a PDF needs one (src/lib/pdfAssets.ts).
  assetsInclude: ["**/*.bcmap", "**/*.pfb"],
  base: "./",
  resolve: {
    alias: {
      "crew-client-transport": process.env.CREW_MOCK ? mockTransport : liveTransport,
    },
  },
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
    watch: { ignored: ["**/reference/**"] },
    // The mock transport (CREW_MOCK) browses the official MCP Registry live,
    // and the registry sends no CORS headers.
    proxy: {
      "/mcp-registry": {
        target: "https://registry.modelcontextprotocol.io",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/mcp-registry/, ""),
      },
    },
  },
});
