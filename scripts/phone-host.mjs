// Crew on the phone, for development: this machine's crewds in a browser, over
// the tailnet's HTTPS. It touches none of what runs already.
//
//   npm run phone:host              → serves the page on loopback (CREW_PHONE_PORT, 1460), and compiles it again when
//                                     the code changes and rests a while; -- --still: never by itself
//   npm run phone:publish           → compiles it now and gives it to the phone, only if it comes out whole
//   npm run phone:publish -- --back → gives it the one before
//
// `tailscale serve` puts it on the tailnet, once and for good, and `tailscale
// serve --https=443 off` takes it out:
//
//   tailscale serve --bg --https=443 http://127.0.0.1:1460
//
// Never Funnel: that is the whole internet, and has nobody's name.
//
// The page's own crewd is the one of the Crew installed here (~/.crew), which
// goes on whatever happens to the checkout's; that one (~/.crew-dev, run by
// `app:host`) is there as another machine. Both are asked where they listen
// and for their token on each dial. The tokens stay in this process.
import { lookup } from "node:dns/promises";
import { existsSync, readFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openAt } from "../electron/links/get.ts";
import { linkReader } from "../electron/links/reader.ts";
import { releaseReader } from "../src/lib/releases.ts";
import { codeNow, codeOf, followCode, publishInTurn, stopPublishing } from "./phone/code.mjs";
import { readOwner } from "./phone/gate.mjs";
import { currentOf } from "./phone/releases.mjs";
import { phoneServer } from "./phone/server.mjs";

const port = Number(process.env.CREW_PHONE_PORT) || 1460;
const releases = process.env.CREW_PHONE_RELEASES || join(homedir(), ".crew-dev/phone");
const pace = process.env.CREW_PHONE_PACE || join(homedir(), ".crew-dev/phone-pace.jsonl");
const installed = process.env.CREW_PHONE_DATA || join(homedir(), ".crew/data");
const dev = join(homedir(), ".crew-dev/data");

const machines = { installed: { name: hostname(), where: () => JSON.parse(readFileSync(join(installed, "daemon.json"), "utf8")) } };
// As scripts/app-host.mjs runs it.
if (existsSync(join(dev, "token")) && !process.env.CREW_PHONE_DATA) machines.dev = { name: `${hostname()} dev`, where: () => ({ url: "ws://127.0.0.1:17881", token: readFileSync(join(dev, "token"), "utf8").trim() }) };

let known = null;
/** Asked until it is known: this can be up before tailscale is. */
const owner = () => (known ??= readOwner().catch((error) => {
  known = null;
  throw error;
}));

const { name } = await owner().catch((error) => ({ name: `(${error.message})` }));
const log = (line) => console.log(`phone:host: ${line}`);
const links = linkReader({ resolve: async (host) => (await lookup(host, { all: true })).map(({ address }) => address), open: openAt });
const server = phoneServer({ owner, machines, releases, links, published: releaseReader(), pace, log });
server.on("error", (error) => {
  console.error(`phone:host: ${error.message}`);
  process.exit(1);
});
server.listen(port, "127.0.0.1", () => log(`on 127.0.0.1:${port}, for https://${name} through tailscale serve`));
if (!currentOf(releases)) log("there is no page yet");

if (!process.argv.includes("--still")) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  followCode({ read: () => codeNow(root), code: currentOf(releases) && codeOf(releases), compile: () => publishInTurn(releases), log });
}
process.on("exit", stopPublishing);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(0));
