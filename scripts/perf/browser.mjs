// Opens a browser on this Mac (its Chrome) or on Linux (Playwright's own).
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright-core");
export const launch = () => chromium.launch(process.platform === "darwin" ? { channel: "chrome" } : { args: ["--font-render-hinting=none"] }); // without it Linux snaps glyphs to whole pixels: jagged edges, uneven spacing
