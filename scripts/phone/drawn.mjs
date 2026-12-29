// Opens a compiled page in a browser with nobody behind it, and says what is
// wrong with it, or null: one that throws as it loads would leave the phone or the window blank.
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { pointTo } from "./releases.mjs";
import { phoneServer } from "./server.mjs";

const OWNER = { login: "me@example.com", name: "phone.invalid" };

export async function drawn(folder) {
  const home = mkdtempSync(join(tmpdir(), "crew-phone-"));
  symlinkSync(resolve(folder), join(home, "0"));
  pointTo(home, "0");
  // Nobody answers where it points.
  const machines = { installed: { name: "here", where: () => ({ url: "ws://127.0.0.1:9", token: "none" }) } };
  const server = phoneServer({ owner: async () => OWNER, machines, releases: home });
  try {
    return await looked(server, ".win", { viewport: { width: 390, height: 844 }, extraHTTPHeaders: { "tailscale-user-login": OWNER.login } });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

/** Opens what `server` answers and waits for `selector`. Closes the server. */
export async function looked(server, selector, options) {
  await new Promise((up) => server.listen(0, "127.0.0.1", up));
  const browser = await chromium.launch().catch((error) => error);
  try {
    if (browser instanceof Error) return `no browser to look at it with (${browser.message.split("\n")[0]})`;
    const page = await browser.newPage(options);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const shows = await page.waitForSelector(selector, { timeout: 15_000 }).then(() => true, () => false);
    await page.waitForTimeout(500);
    if (errors.length > 0) return `the page fails as it opens: ${errors[0]}`;
    return shows ? null : "the page draws nothing";
  } finally {
    if (!(browser instanceof Error)) await browser.close();
    server.closeAllConnections();
    server.close();
  }
}
