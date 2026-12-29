// The compiled page as scripts/phone-host.mjs serves it, in a browser with a small screen and no mouse.
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, webkit, type Page } from "playwright-core";
// @ts-expect-error A script, with no types of its own.
import { dress } from "../scripts/phone/dress.mjs";
// @ts-expect-error A script, with no types of its own.
import { pointTo } from "../scripts/phone/releases.mjs";
// @ts-expect-error A script, with no types of its own.
import { phoneServer } from "../scripts/phone/server.mjs";
import type { Crew } from "./harness.ts";

const OWNER = { login: "me@example.com", name: "box.tail1.ts.net" };
type Server = { address(): AddressInfo; listen(port: number, host: string, up: () => void): void; close(): void; closeAllConnections(): void };

export type Phone = {
  page: Page;
  /** What failed in the page. */
  errors: string[];
  /** Gives the phone a page, as `phone:publish` leaves it. */
  publish(name: string): void;
  close(): Promise<void>;
};

/**
 * `where`: the crewd it is a window of, when it is not that Crew's own. `scale`: the screen's own pixels per CSS pixel, 3 on a phone.
 * With PHONE_ENGINE=webkit it is drawn by WebKit, started by PHONE_WEBKIT where Playwright's own does not run.
 */
export async function openPhone(
  crew: Pick<Crew, "userData">,
  where: () => unknown = () => JSON.parse(readFileSync(path.join(crew.userData, "daemon.json"), "utf8")),
  opts: { scale?: number; width?: number } = {},
): Promise<Phone> {
  const releases = mkdtempSync(path.join(tmpdir(), "crew-phone-e2e-"));
  const publish = (name: string) => {
    cpSync(path.join(process.env.CREW_E2E_APP!, "dist"), path.join(releases, name), { recursive: true });
    dress(path.join(releases, name), name);
    pointTo(releases, name);
  };
  publish("1");
  const server: Server = phoneServer({ owner: async () => OWNER, machines: { installed: { name: "box", where } }, releases });
  await new Promise<void>((up) => server.listen(0, "127.0.0.1", up));
  const browser = process.env.PHONE_ENGINE === "webkit" ? await webkit.launch(process.env.PHONE_WEBKIT ? { executablePath: process.env.PHONE_WEBKIT } : {}) : await chromium.launch();
  const context = await browser.newContext({ viewport: { width: opts.width ?? 390, height: 844 }, deviceScaleFactor: opts.scale ?? 1, isMobile: true, hasTouch: true, extraHTTPHeaders: { "tailscale-user-login": OWNER.login } });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const errors: string[] = [];
  page.on("pageerror", ({ message }) => errors.push(message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  return {
    page,
    errors,
    publish,
    close: async () => {
      await browser.close();
      server.closeAllConnections();
      server.close();
      rmSync(releases, { recursive: true, force: true });
    },
  };
}
