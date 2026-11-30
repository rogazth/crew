// The renderer as the perf suite builds it: production (minified, no StrictMode double
// renders) but with React's profiling build, so a render has an actual duration, and with
// component names kept, so a census reads `TurnChat` and not `jt`.
//
//   VITE_CREW_PERF=1 npx vite build --config scripts/perf/vite.perf.config.ts
import { mergeConfig } from "vite";
import base from "../../vite.config.ts";

export default mergeConfig(base, {
  resolve: {
    alias: [
      { find: /^react-dom\/client$/, replacement: "react-dom/profiling" },
    ],
  },
  esbuild: { keepNames: true },
});
