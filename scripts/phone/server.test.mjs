import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AGAIN, codeNow, followCode, memoryLeft, publishInTurn, TYPES_FAILED } from "./code.mjs";
import { readOwner, refusal } from "./gate.mjs";
import { currentOf, dropOld, pointTo, releasesIn } from "./releases.mjs";
import { phoneServer, writePace } from "./server.mjs";
import { firstLength } from "./socket.mjs";

const OWNER = { login: "me@example.com", name: "box.tail1.ts.net" };
const TOKEN = "crewd-secret-0123456789";
/** What `tailscale serve` hands on for the owner's phone. */
const MINE = { host: OWNER.name, origin: `https://${OWNER.name}`, "tailscale-user-login": OWNER.login };

const hasFlock = spawnSync("flock", ["--version"]).status === 0;

let home, crewd, server, port, logged;

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), "phone-test-"));
  release("1", { "index.html": "<p>one</p>", "assets/one-aa.js": "1" });
  pointTo(home, "1");
  crewd = await fakeCrewd();
  logged = [];
  const machines = {
    installed: { name: "box", where: () => ({ url: `ws://127.0.0.1:${crewd.port}`, token: TOKEN }) },
    dev: { name: "box dev", where: () => ({ url: "ws://127.0.0.1:9", token: TOKEN }) },
  };
  server = phoneServer({ owner: async () => OWNER, machines, releases: home, pace: join(home, "pace.jsonl"), log: (line) => logged.push(line) });
  port = await listen(server);
});
afterEach(() => {
  server.closeAllConnections();
  server.close();
  crewd.close();
  rmSync(home, { recursive: true, force: true });
});

describe("who gets in", () => {
  it("lets the owner in, by the name of this machine and on loopback", () => {
    expect(refusal(MINE, OWNER, { socket: true })).toBe(null);
    expect(refusal({ ...MINE, host: "127.0.0.1:1460", origin: "http://127.0.0.1:1460" }, OWNER, { socket: true })).toBe(null);
    expect(refusal({ ...MINE, "tailscale-user-login": "Me@Example.com" }, OWNER)).toBe(null);
  });

  it("turns away nobody, someone else, another name and another site", () => {
    const { "tailscale-user-login": _, ...nobody } = MINE;
    expect(refusal(nobody, OWNER)).toBe("login");
    expect(refusal({ ...MINE, "tailscale-user-login": "you@example.com" }, OWNER)).toBe("login");
    expect(refusal({ ...MINE, host: "evil.example" }, OWNER)).toBe("host");
    expect(refusal({ ...MINE, host: undefined }, OWNER)).toBe("host");
    expect(refusal({ ...MINE, origin: "https://evil.example" }, OWNER)).toBe("origin");
    expect(refusal({ ...MINE, origin: "null" }, OWNER)).toBe("origin");
    expect(refusal({ ...MINE, origin: undefined, "sec-fetch-site": "cross-site", "sec-fetch-mode": "no-cors" }, OWNER)).toBe("origin");
  });

  it("wants a socket to say where it comes from, and a page need not", () => {
    expect(refusal({ ...MINE, origin: undefined }, OWNER, { socket: true })).toBe("origin");
    expect(refusal({ ...MINE, origin: undefined }, OWNER)).toBe(null);
  });

  it("reads the owner from tailscale", async () => {
    const status = { Self: { UserID: 7, DNSName: "Box.tail1.ts.net." }, User: { 7: { LoginName: "Me@example.com" }, 8: { LoginName: "you@example.com" } } };
    expect(await readOwner(async () => JSON.stringify(status))).toEqual(OWNER);
    await expect(readOwner(async () => JSON.stringify({ Self: {} }))).rejects.toThrow("signed in");
  });
});

describe("the code it is made of", () => {
  const tick = (ms) => new Promise((over) => setTimeout(over, ms));

  it("tells a change, and not one in a test", () => {
    mkdirSync(join(home, "src"));
    writeFileSync(join(home, "src/a.ts"), "1");
    const before = codeNow(home);
    writeFileSync(join(home, "src/a.test.ts"), "1");
    expect(codeNow(home)).toBe(before);
    writeFileSync(join(home, "src/a.ts"), "22");
    expect(codeNow(home)).not.toBe(before);
  });

  it("compiles once it rests, and not again what did not come out", async () => {
    let code = "a";
    const compiled = [];
    const made = { b: null, c: "c" };
    const stop = followCode({ read: () => code, code: "a", look: 5, rest: 60, apart: 0, compile: async () => (compiled.push(code), made[code]) });
    await tick(100);
    expect(compiled).toEqual([]);
    code = "half";
    await tick(25);
    code = "b";
    await tick(200);
    expect(compiled).toEqual(["b"]);
    code = "c";
    await tick(200);
    stop();
    expect(compiled).toEqual(["b", "c"]);
  });

  it("tries the same code again when its types did not hold", async () => {
    let code = "a";
    const answers = [AGAIN, AGAIN, "b"];
    let times = 0;
    const stop = followCode({ read: () => code, code: "a", look: 5, rest: 10, apart: 0, again: 80, compile: async () => answers[times++] });
    code = "b";
    await tick(60);
    expect(times).toBe(1);
    await tick(400);
    stop();
    expect(times).toBe(3);
  });

  it("reads what memory is left", () => {
    expect(memoryLeft(() => "MemTotal: 9 kB\nMemAvailable:    2048 kB\n")).toBe(2048 * 1024);
    expect(memoryLeft(() => "")).toBe(null);
    expect(memoryLeft(() => { throw new Error("no such file"); })).toBe(null);
  });

  it.runIf(hasFlock)("publishes in its turn, or once there is memory to spare", async () => {
    const turns = join(home, "turns");
    writeFileSync(turns, "");
    const said = join(home, "said");
    const times = () => (existsSync(said) ? readFileSync(said, "utf8") : "").length;
    const publish = ["sh", "-c", `printf x >> '${said}'; printf made > '${join(home, "code")}'`];
    const other = spawn("flock", [turns, "sh", "-c", "echo; exec sleep 30"], { detached: true });
    // What it runs holds the turn too.
    const letGo = () => other.exitCode ?? other.signalCode ?? process.kill(-other.pid);
    const gone = new Promise((over) => other.once("close", over));
    await new Promise((held) => other.stdout.once("data", held));
    const [LITTLE, PLENTY] = [1e9, 64e9];
    try {
      expect(await publishInTurn(home, { publish, turns, look: 10, left: () => PLENTY })).toBe("made");
      expect(times()).toBe(1);
      let left = LITTLE;
      const waits = publishInTurn(home, { publish, turns, look: 10, left: () => left });
      await tick(150);
      expect(times()).toBe(1);
      left = PLENTY;
      expect(await waits).toBe("made");
      expect(times()).toBe(2);
      // What a machine does not say is not taken for room.
      const turn = publishInTurn(home, { publish, turns, look: 10, left: () => null });
      await tick(150);
      expect(times()).toBe(2);
      letGo();
      await gone;
      expect(await turn).toBe("made");
      expect(times()).toBe(3);
      expect(await publishInTurn(home, { publish: ["false"], turns, look: 10, left: () => LITTLE })).toBe(null);
      const types = ["sh", "-c", `exit ${TYPES_FAILED}`];
      for (const left of [LITTLE, PLENTY]) expect(await publishInTurn(home, { publish: types, turns, look: 10, left: () => left })).toBe(AGAIN);
    } finally {
      letGo();
    }
  });
});

describe("pages", () => {
  it("serves the current one to the owner, and nothing to the rest", async () => {
    const page = await get("/");
    expect([page.status, page.body]).toEqual([200, "<p>one</p>"]);
    expect(page.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    const { "tailscale-user-login": _, ...nobody } = MINE;
    for (const headers of [nobody, { ...MINE, "tailscale-user-login": "you@example.com" }, { ...MINE, origin: "https://evil.example" }, { ...MINE, host: "evil.example" }]) {
      const refused = await get("/", headers);
      expect([refused.status, refused.body]).toEqual([403, ""]);
    }
    expect(logged.join()).not.toContain("example.com");
  });

  it("reads nothing out of a release", async () => {
    writeFileSync(join(home, "secret"), "x");
    for (const path of ["/../secret", "/%2e%2e/secret", "/assets/..%2f..%2fsecret", "/nothing"]) expect((await get(path)).status).toBe(404);
  });

  it("gives a new release at once, and the pieces of the ones before", async () => {
    release("2", { "index.html": "<p>two</p>", "assets/two-bb.js": "2" });
    expect((await get("/")).body).toBe("<p>one</p>");
    pointTo(home, "2");
    expect((await get("/")).body).toBe("<p>two</p>");
    expect((await get("/assets/one-aa.js")).body).toBe("1");
    expect(JSON.parse((await get("/__crew/release")).body)).toEqual({ name: "2" });
  });

  it("keeps the last few, and the one in use", () => {
    for (const name of ["2", "3", "4", "5", "6"]) release(name, { "index.html": name });
    dropOld(home);
    expect(releasesIn(home)).toEqual(["1", "3", "4", "5", "6"]);
    expect(currentOf(home)).toBe("1");
  });
});

describe("sockets", () => {
  it("says the token itself, and carries the rest both ways", async () => {
    const page = await open();
    page.say('{"auth":"-"}');
    await until(() => crewd.heard.length > 0);
    page.say('{"id":1,"method":"ping"}');
    await until(() => page.text().includes('"echo"'));
    expect(crewd.heard).toEqual([`{"auth":"${TOKEN}"}`, '{"id":1,"method":"ping"}']);
    expect(page.text()).toContain('"hello"');
    expect(page.text()).not.toContain(TOKEN);
    page.end();
  });

  it("takes the first words with what comes right behind them", async () => {
    const page = await open();
    page.raw(Buffer.concat([frame('{"auth":"-"}'), frame("one"), frame("two")]));
    await until(() => crewd.heard.length === 3);
    expect(crewd.heard.slice(1)).toEqual(["one", "two"]);
    page.end();
  });

  it("never gives the token away", async () => {
    const answers = await Promise.all(["/", "/__crew/machines", "/__crew/daemon", "/__crew/ws/installed", "/daemon.json"].map((path) => get(path)));
    expect(JSON.stringify(answers) + logged.join()).not.toContain(TOKEN);
    expect(JSON.parse(answers[1].body)).toEqual([{ id: "dev", name: "box dev" }]);
  });

  it("gives the published versions, and none where nobody reads them", async () => {
    expect((await get("/__crew/releases")).status).toBe(404);
    const list = { releases: [{ version: "0.13.1", date: "2026-12-18", url: "", notes: [] }], stale: false };
    const other = phoneServer({ owner: async () => OWNER, machines: {}, releases: home, published: async () => list });
    const own = port;
    port = await listen(other);
    try {
      expect(JSON.parse((await get("/__crew/releases")).body)).toEqual(list);
    } finally {
      port = own;
      other.close();
    }
  });

  it("opens none to anyone else", async () => {
    const { "tailscale-user-login": _, ...nobody } = MINE;
    for (const headers of [nobody, { ...MINE, "tailscale-user-login": "you@example.com" }, { ...MINE, origin: "https://evil.example" }, { ...MINE, origin: undefined }]) expect((await open("installed", headers)).status).toBe(403);
    expect((await open("other")).status).toBe(404);
    expect((await open("constructor")).status).toBe(404);
    expect(crewd.heard).toEqual([]);
  });

  it("says so when a crewd is away, and the other goes on", async () => {
    expect((await open("dev")).status).toBe(502);
    expect((await open("installed")).status).toBe(101);
  });

  it("closes the page's when crewd goes, and reaches it when it is back elsewhere", async () => {
    const page = await open();
    page.say('{"auth":"-"}');
    await until(() => crewd.heard.length > 0);
    crewd.close();
    await until(() => page.closed());
    expect((await open()).status).toBe(502);
    crewd = await fakeCrewd();
    expect((await open()).status).toBe(101);
  });

  it("lets crewd's go when the page's goes", async () => {
    const page = await open();
    page.say('{"auth":"-"}');
    await until(() => crewd.open() === 1);
    page.end();
    await until(() => crewd.open() === 0);
  });

  it("takes only a whole short text for the first words", () => {
    const first = frame('{"auth":"-"}');
    expect(firstLength(first.subarray(0, 5))).toBe(null);
    expect(firstLength(first)).toBe(first.length);
    expect(firstLength(frame("x".repeat(300)))).toBe(308);
    expect(firstLength(Buffer.from([0x82, 0x81, 0, 0, 0, 0, 0]))).toBe(-1);
    expect(firstLength(Buffer.from([0x81, 0x01, 0x20]))).toBe(-1);
    expect(firstLength(Buffer.from([0x81, 0xff]))).toBe(-1);
  });
});

const GOOD = {
  idle: 16.7,
  ios: [18, 5],
  release: "20261229-153045",
  moves: [{ kind: "chat", ms: 420, frames: 25, mid: 16.8, p95: 22.1, worst: 41, writing: 1 }],
};

describe("pace", () => {
  it("keeps a batch from the owner, one line with the time", async () => {
    const sent = await post("/__crew/pace", GOOD);
    expect(sent.status).toBe(204);
    const [line] = readFileSync(join(home, "pace.jsonl"), "utf8").trim().split("\n");
    const row = JSON.parse(line);
    expect(row.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    expect(row.release).toBe(GOOD.release);
    expect(row.ios).toEqual([18, 5]);
    expect(row.idle).toBe(16.7);
    expect(row.moves).toEqual(GOOD.moves);
  });

  it("turns away another origin, another person, a large body, an unknown field and a number that is not finite", async () => {
    const before = existsSync(join(home, "pace.jsonl")) ? readFileSync(join(home, "pace.jsonl"), "utf8") : "";
    const other = await post("/__crew/pace", GOOD, { ...MINE, origin: "https://evil.example" });
    const someone = await post("/__crew/pace", GOOD, { ...MINE, "tailscale-user-login": "you@example.com" });
    const large = await post("/__crew/pace", "x".repeat(32 * 1024 + 1));
    const field = await post("/__crew/pace", { ...GOOD, title: "Design chat" });
    const kind = await post("/__crew/pace", { moves: [{ ...GOOD.moves[0], kind: "notes" }] });
    const gap = await post("/__crew/pace", JSON.stringify(GOOD).replace('"mid":16.8', '"mid":1e999'));
    expect([other.status, someone.status, large.status, field.status, kind.status, gap.status]).toEqual([403, 403, 413, 400, 400, 400]);
    const after = existsSync(join(home, "pace.jsonl")) ? readFileSync(join(home, "pace.jsonl"), "utf8") : "";
    expect(after).toBe(before);
    expect(after).not.toContain("Design");
  });

  it("answers no other path to a post", async () => {
    expect((await post("/", GOOD)).status).toBe(405);
    expect((await post("/__crew/release", GOOD)).status).toBe(405);
    expect((await post("/__crew/machines", GOOD)).status).toBe(405);
  });

  it("keeps the newer half of the log once it is past its cap", async () => {
    const file = join(home, "big.jsonl");
    let last;
    for (let i = 0; i < 40; i++) {
      last = writePace(file, { release: `20261229-${String(i).padStart(6, "0")}`, moves: [{ kind: "list", ms: 100, frames: 6, mid: 16, p95: 20, worst: 30, writing: 0 }] }, { max: 1500 });
    }
    await last;
    const text = readFileSync(file, "utf8");
    expect(text.length).toBeLessThanOrEqual(1500);
    expect(text.startsWith("{")).toBe(true);
    expect(text.endsWith("\n")).toBe(true);
    const lines = text.trim().split("\n");
    for (const line of lines) expect(JSON.parse(line).moves[0].kind).toBe("list");
    expect(JSON.parse(lines.at(-1)).release).toBe("20261229-000039");
    expect(text).not.toContain("20261229-000000");
  });

  it("takes where the worst gap began, which an older page does not send", async () => {
    const sent = await post("/__crew/pace", { moves: [{ ...GOOD.moves[0], at: 33 }] });
    const bad = await post("/__crew/pace", { moves: [{ ...GOOD.moves[0], at: "Design" }] });
    const lines = readFileSync(join(home, "pace.jsonl"), "utf8").trim().split("\n");
    expect([sent.status, bad.status]).toEqual([204, 400]);
    expect(JSON.parse(lines.at(-1)).moves[0].at).toBe(33);
  });
});

function release(name, files) {
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(home, name, "assets"), { recursive: true });
    writeFileSync(join(home, name, path), body);
  }
}

const listen = (of) => new Promise((resolve) => of.listen(0, "127.0.0.1", () => resolve(of.address().port)));

function post(path, body, headers = MINE) {
  const data = Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method: "POST", headers: { ...headers, "content-type": "application/json", "content-length": data.length } }, (response) => {
      let got = "";
      response.on("data", (chunk) => (got += chunk));
      response.on("end", () => resolve({ status: response.statusCode, body: got }));
    });
    req.on("error", reject);
    req.end(data);
  });
}

/** The path goes as it is written, which `fetch` would tidy up. */
function get(path, headers = MINE) {
  return new Promise((resolve, reject) => {
    request({ host: "127.0.0.1", port, path, headers }, (response) => {
      let body = "";
      response.on("data", (chunk) => (body += chunk));
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body }));
    })
      .on("error", reject)
      .end();
  });
}

/** A masked text frame, as a browser sends it. */
function frame(text) {
  const body = Buffer.from(text);
  const size = body.length < 126 ? [0x80 | body.length] : [0x80 | 126, body.length >> 8, body.length & 0xff];
  return Buffer.concat([Buffer.from([0x81, ...size, 1, 2, 3, 4]), body.map((byte, at) => byte ^ [1, 2, 3, 4][at % 4])]);
}

function open(id = "installed", headers = MINE) {
  return new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1");
    let got = "";
    let closed = false;
    socket.on("close", () => (closed = true));
    socket.on("error", reject);
    const lines = Object.entries({ ...headers, upgrade: "websocket", connection: "Upgrade", "sec-websocket-key": "a2V5a2V5a2V5a2V5a2V5aw==", "sec-websocket-version": "13" }).flatMap(([name, value]) => (value === undefined ? [] : [`${name}: ${value}`]));
    socket.write([`GET /__crew/ws/${id} HTTP/1.1`, ...lines, "", ""].join("\r\n"));
    socket.on("data", (chunk) => {
      got += chunk.toString("latin1");
      const status = Number(/^HTTP\/1\.1 (\d+)/.exec(got)?.[1]);
      if (status) resolve({ status, text: () => got, closed: () => closed, say: (text) => socket.write(frame(text)), raw: (bytes) => socket.write(bytes), end: () => socket.destroy() });
    });
  });
}

async function until(holds) {
  for (let tries = 0; !holds(); tries += 1) {
    if (tries > 200) throw new Error("it never happened");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Says hello to whoever has the token, and answers the rest. */
async function fakeCrewd() {
  const heard = [];
  const sockets = new Set();
  const fake = createServer();
  fake.on("upgrade", (request, socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.on("end", () => socket.destroy());
    socket.on("close", () => sockets.delete(socket));
    const accept = createHash("sha1").update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    let held = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      held = Buffer.concat([held, chunk]);
      for (let length = firstLength(held); length > 0; length = firstLength(held)) {
        const mask = held.subarray(2, 6);
        const text = held.subarray(6, length).map((byte, at) => byte ^ mask[at % 4]);
        heard.push(Buffer.from(text).toString());
        held = held.subarray(length);
        const answer = heard.length === 1 ? '{"event":"hello"}' : '{"echo":1}';
        socket.write(Buffer.concat([Buffer.from([0x81, answer.length]), Buffer.from(answer)]));
      }
    });
  });
  const at = await listen(fake);
  return {
    port: at,
    heard,
    open: () => sockets.size,
    close: () => {
      for (const socket of sockets) socket.destroy();
      fake.close();
    },
  };
}
