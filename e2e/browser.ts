// What the browser's specs share: a small web of their own, and the way to a page and into it.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import type { Locator } from "playwright-core";
import { launchCrew, waitFor, type Crew, type LaunchOptions } from "./harness.ts";

type Answer = string | ((request: IncomingMessage, response: ServerResponse) => void);
export type Web = {
  origin: string;
  host: string;
  port: number;
  /** Every path that was asked for, in order, but for the icon. */
  asked: string[];
  /** Lets a page of `/slow/…` through. They wait until then. */
  release: (path: string) => void;
  close: () => Promise<void>;
};

const HTML = { "content-type": "text/html; charset=utf-8" };
export const html = (title: string, body = ""): string => `<!doctype html><meta name="viewport" content="width=device-width"><title>${title}</title><body style="font:15px system-ui;margin:24px">${body || `<h1>${title}</h1>`}`;

/** Pages by path: their whole text, or what answers. A path that is not named is a page titled with it. */
export async function serveWeb(pages: Record<string, Answer> = {}, over: (listener: (request: IncomingMessage, response: ServerResponse) => void) => Server = createServer, on = "127.0.0.1"): Promise<Web> {
  const asked: string[] = [];
  const held = new Map<string, () => void>();
  const server = over((request, response) => {
    const path = new URL(request.url ?? "/", "http://web").pathname;
    const answer = pages[path];
    if (path === "/favicon.ico" && !answer) return void response.writeHead(404).end();
    asked.push(path);
    const send = () => {
      if (typeof answer === "function") return answer(request, response);
      response.writeHead(200, HTML).end(answer ?? html(path));
    };
    if (path.startsWith("/slow/")) held.set(path, send);
    else send();
  });
  // An upgraded one is no longer the server's to close.
  const sockets = new Set<Socket>();
  server.on("connection", (socket: Socket) => void sockets.add(socket));
  await new Promise<void>((resolve) => server.listen(0, on, resolve));
  const { port } = server.address() as AddressInfo;
  const host = `127.0.0.1:${port}`;
  return {
    port,
    origin: `http://${host}`,
    host,
    asked,
    release: (path) => {
      held.get(path)?.();
      held.delete(path);
    },
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

export type Side = "middle" | "right";
const STRIPS = { middle: "Tabs", right: "Right side tabs" };
const PANELS = { middle: "Open tab", right: "Open tab on the right side" };

export const stripOf = (crew: Crew, side: Side = "right") => crew.window.getByRole("tablist", { name: STRIPS[side], exact: true });
export const tabNamed = (crew: Crew, name: string | RegExp, side: Side = "right") => stripOf(crew, side).getByRole("tab", { name });
/** Leaves the right side shown, with one new tab. It closes with its last one, so it is opened again. */
export async function closePages(crew: Crew): Promise<void> {
  const shut = crew.window.getByRole("button", { name: "Show the right side" });
  if ((await shut.count()) > 0) await shut.click();
  const pages = stripOf(crew).getByRole("tab").and(crew.window.locator(":not([title='New tab'])"));
  while ((await pages.count()) > 0) await pages.first().click({ button: "middle" });
  if ((await shut.count()) > 0) await shut.click();
}
/** The strip as it reads, the open tab in brackets. */
export const strip = (crew: Crew, side: Side = "right") =>
  stripOf(crew, side)
    .getByRole("tab")
    .evaluateAll((tabs: HTMLElement[]) => tabs.map((tab) => (tab.ariaSelected === "true" ? `[${tab.title}]` : tab.title)).join(" "));
export async function stripIs(crew: Crew, said: string, side: Side = "right"): Promise<void> {
  await waitFor(async () => (await strip(crew, side)) === said, { message: `the ${side} strip is "${said}"` }).catch(async (error: Error) => {
    throw new Error(`${error.message}; it is "${await strip(crew, side)}"`);
  });
}

export const panel = (crew: Crew, side: Side = "right") => crew.window.getByRole("tabpanel", { name: PANELS[side], exact: true });
export const address = (crew: Crew, side: Side = "right") => panel(crew, side).getByRole("combobox", { name: "Address" });
export const bar = (crew: Crew, name: string | RegExp, side: Side = "right") => panel(crew, side).getByRole("toolbar", { name: "Page" }).getByRole("button", { name });
/** What lies over the page that is shown on a side: its card, its find bar, why it did not load. */
export const over = (crew: Crew, side: Side = "right"): Locator => crew.window.locator(`.pg[data-side=${side}][data-shown]`);

/** Opens an address in a new tab of the browser, by the right side's new tab and its field. */
export async function openPage(crew: Crew, url: string): Promise<void> {
  const { window } = crew;
  const strips = window.getByRole("complementary", { name: "Right side" });
  const blank = tabNamed(crew, "New tab");
  if ((await blank.count()) > 0) await blank.click();
  else await strips.getByRole("button", { name: "New tab" }).click();
  await panel(crew).getByRole("option", { name: "Browser" }).click();
  await address(crew).fill(url);
  await address(crew).press("Enter");
}

/** An app ready for pages. Playwright answers their questions itself unless something listens; here the window is what does. */
export async function launchBrowser(options?: LaunchOptions): Promise<Crew> {
  return prepare(await launchCrew(options));
}
export async function prepare(crew: Crew): Promise<Crew> {
  crew.app.context().removeAllListeners("dialog");
  crew.app.context().on("dialog", () => {});
  // One that is not shown draws once a second with a page in it. On a Mac the harness keeps it from the person's screen.
  if (process.platform === "linux") await crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.showInactive());
  return crew;
}

/** Types an address over the page on screen and goes to it. */
export async function goTo(crew: Crew, url: string, side: Side = "right"): Promise<void> {
  await address(crew, side).click();
  await address(crew, side).fill(url);
  await address(crew, side).press("Enter");
}

export async function addressIs(crew: Crew, url: string, side: Side = "right"): Promise<void> {
  await waitFor(async () => (await address(crew, side).inputValue()) === url, { message: `the address is ${url}` }).catch(async (error: Error) => {
    throw new Error(`${error.message}; it is ${await address(crew, side).inputValue()}`);
  });
}

/** Runs `code` in the page whose address starts with `url`, as the page's own. Null while there is none, or when it went on before it answered. */
export function inPage<T = unknown>(crew: Crew, url: string, code: string, gesture = true): Promise<T | null> {
  return crew.app.evaluate(
    async ({ webContents }, [start, source, gesture]) => {
      const guest = webContents.getAllWebContents().find((contents) => contents.getType() === "webview" && contents.getURL().startsWith(start as string));
      if (!guest) return null;
      // One whose document goes meanwhile is never answered.
      let gone = () => {};
      const left = new Promise<null>((resolve) => (gone = () => guest.once("did-stop-loading", () => setTimeout(resolve, 300, null))));
      guest.once("did-navigate", gone);
      return Promise.race([guest.executeJavaScript(source as string, gesture as boolean), left]).finally(() => guest.off("did-navigate", gone));
    },
    [url, code, gesture] as const,
  ) as Promise<T | null>;
}

/** Waits until a page is there and its document is whole. */
export const loaded = (crew: Crew, url: string) => waitFor(async () => (await inPage(crew, url, "document.readyState").catch(() => null)) === "complete", { message: `${url} is loaded` });

/** Presses keys in a page, as if it had the keyboard. */
export async function keysInPage(crew: Crew, url: string, key: string, modifiers: ("control" | "meta" | "shift" | "alt")[] = []): Promise<void> {
  await crew.app.evaluate(
    ({ webContents }, [start, key, modifiers]) => {
      const guest = webContents.getAllWebContents().find((contents) => contents.getType() === "webview" && contents.getURL().startsWith(start as string))!;
      const keyCode = key as string;
      const typed = keyCode.length === 1 && modifiers!.length === 0;
      for (const type of ["keyDown", ...(typed ? (["char"] as const) : []), "keyUp"] as const) guest.sendInputEvent({ type, keyCode, modifiers: modifiers as [] });
    },
    [url, key, modifiers] as const,
  );
}

/** Presses the mouse inside a page, where it is. */
export async function pressInPage(crew: Crew, url: string, x = 20, y = 20): Promise<void> {
  await crew.app.evaluate(
    ({ webContents }, [start, x, y]) => {
      const guest = webContents.getAllWebContents().find((contents) => contents.getType() === "webview" && contents.getURL().startsWith(start as string))!;
      for (const type of ["mouseDown", "mouseUp"] as const) guest.sendInputEvent({ type, x: x as number, y: y as number, button: "left", clickCount: 1 });
    },
    [url, x, y] as const,
  );
}

/** How many pages are loaded, seen or not. */
export const loadedPages = (crew: Crew) => crew.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((contents) => contents.getType() === "webview").length);
