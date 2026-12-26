// The window as `window.mjs` counts its drawings: a production build with React's profiling one in it, names kept, and its stores within
// reach as `window.stores`, by the name of their file.
import { mergeConfig } from "vite";
import base from "../../vite.config.ts";

export default mergeConfig(base, {
  build: { minify: false },
  resolve: { alias: [{ find: /^react-dom\/client$/, replacement: "react-dom/profiling" }] },
  plugins: [
    {
      name: "stores-within-reach",
      enforce: "pre" as const,
      transform(code: string, id: string) {
        if (!id.endsWith("/src/main.tsx")) return;
        return `${code}\nObject.assign(window, { stores: import.meta.glob(["./state/*.ts", "!./state/*.test.ts"], { eager: true }) });`;
      },
    },
  ],
});
