import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const here = import.meta.dirname;
const marksFile = path.join(here, "data/marks.json");
/** Screenshots of other people's work. They stay out of the repo, which is public. */
const refs = path.join(homedir(), "crew-design-refs");

/** What the user marks in the lab is written to data/marks.json, so whoever continues the work can read it. */
const lab: Plugin = {
  name: "crew-design",
  configureServer(server) {
    server.middlewares.use("/api/marks", (req, res) => {
      res.setHeader("content-type", "application/json");
      if (req.method !== "POST") return void res.end(existsSync(marksFile) ? readFileSync(marksFile) : "{}");
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        try {
          writeFileSync(marksFile, JSON.stringify(JSON.parse(body), null, 2) + "\n");
          res.end("{}");
        } catch {
          res.statusCode = 400;
          res.end("{}");
        }
      });
    });
    server.middlewares.use("/refs", (req, res) => {
      const file = path.normalize(path.join(refs, decodeURIComponent((req.url ?? "").split("?")[0]!)));
      if (!file.startsWith(refs + path.sep) || !/\.(png|jpg|webp)$/.test(file) || !existsSync(file)) {
        res.statusCode = 404;
        return void res.end();
      }
      res.setHeader("content-type", `image/${path.extname(file).slice(1).replace("jpg", "jpeg")}`);
      res.setHeader("cache-control", "max-age=300");
      res.end(readFileSync(file));
    });
  },
};

export default defineConfig({
  root: here,
  cacheDir: path.join(here, "../../node_modules/.vite-design"),
  plugins: [react(), lab],
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port: Number(process.env.PORT) || 1450,
    strictPort: true,
    hmr: { overlay: false },
    watch: { ignored: ["**/data/**"] },
  },
  build: { outDir: path.join(here, "../../out/design"), rollupOptions: { input: { lab: path.join(here, "index.html"), shell: path.join(here, "shell.html") } } },
});
