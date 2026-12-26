// A Chrome with nothing in between, for what Playwright does not let happen: it keeps every page as if it were in front, so none is ever hidden.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { chromium } = createRequire(import.meta.url)("playwright-core");
const ON_A_MAC = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

export async function bareChrome() {
  const profile = mkdtempSync(join(tmpdir(), "crew-chrome-"));
  // It only opens what this script serves, as Playwright's do. And with none of the trials Chrome has going, which Electron has not: one of them draws
  // the page 30 times a second while anything in it turns.
  const args = ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--window-size=1440,900", "--no-first-run", "--disable-field-trial-config", "--no-sandbox", "about:blank"];
  const child = spawn(process.platform === "darwin" ? ON_A_MAC : chromium.executablePath(), args, { stdio: ["ignore", "ignore", "pipe"] });
  // Nobody else ends it if this script is ended.
  process.once("exit", () => child.kill());
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => process.exit(1));
  const gone = new Promise((exited) => child.once("exit", exited));
  const address = await new Promise((found, failed) => {
    let text = "";
    child.stderr.on("data", (more) => {
      const [at] = /ws:\/\/\S+/.exec((text += more)) ?? [];
      if (at) found(at);
    });
    child.once("error", failed);
    void gone.then(() => failed(new Error(`Chrome did not start: ${text.slice(0, 300)}`)));
  });
  const socket = new WebSocket(address);
  await new Promise((opened) => (socket.onopen = opened));
  const waiting = new Map();
  socket.onmessage = ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    waiting.get(id)?.(result ?? { error });
    waiting.delete(id);
  };
  let sent = 0;
  const send = (method, params = {}, sessionId) =>
    new Promise((answered) => {
      waiting.set(++sent, answered);
      socket.send(JSON.stringify({ id: sent, method, params, sessionId }));
    });

  /** A page that runs `first` before what it opens. */
  async function open(url, first = "") {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const page = {
      send: (method, params) => send(method, params, sessionId),
      async run(code, ...given) {
        const expression = `(${code})(${given.map((one) => JSON.stringify(one)).join(", ")})`;
        const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
      },
      async until(code) {
        const deadline = Date.now() + 20_000;
        while (!(await page.run(code))) {
          if (Date.now() > deadline) throw new Error(`It never came to be: ${code}`);
          await new Promise((again) => setTimeout(again, 50));
        }
      },
      inFront: () => send("Target.activateTarget", { targetId }),
      close: () => send("Target.closeTarget", { targetId }),
    };
    await page.send("Page.enable");
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: first });
    await page.send("Page.navigate", { url });
    return page;
  }

  return {
    send,
    open,
    async close() {
      child.kill();
      await gone;
      socket.close();
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}
