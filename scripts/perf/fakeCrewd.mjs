// The crewd that scripts/perf/window.mjs opens the window on: two machines, 20 workspaces, 60 bots, 500 sessions and 10 services, made up.
// It runs in a worker of the page, so what it costs is not the window's: the window's own thread only gets its messages, as from a socket.
//
// Both functions go into the page as text, so neither can use anything from outside it.

/** In the page, before the window's own scripts. `workerText` is `machines` as text, `trip` the milliseconds a call and its answer are on the way. */
export function sockets(workerText, trip = 0) {
  const later = trip ? (run) => setTimeout(run, trip / 2) : (run) => run();
  const worker = new Worker(URL.createObjectURL(new Blob([`(${workerText})()`], { type: "text/javascript" })));
  const open = new Map();
  let made = 0;
  let asked = 0;
  const waiting = new Map();
  /** What the window asked for, by method, since `traffic(true)`. */
  let asks = {};
  worker.onmessage = ({ data }) => {
    if (data.done) return void waiting.get(data.done)?.(data.answer);
    const socket = open.get(data.socket);
    if (!socket) return;
    if (data.close) return socket.shut();
    later(() => socket.hear(new MessageEvent("message", { data: data.text ?? data.bytes })));
  };
  window.WebSocket = class extends EventTarget {
    static OPEN = 1;
    readyState = 0;
    constructor(url) {
      super();
      this.id = ++made;
      open.set(this.id, this);
      worker.postMessage({ dial: this.id, far: url.includes("far") });
      setTimeout(() => {
        if (this.readyState !== 0) return;
        this.readyState = 1;
        this.onopen?.({});
      });
    }
    hear(event) {
      if (this.readyState !== 1) return;
      this.onmessage?.(event);
      this.dispatchEvent(event);
    }
    shut() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      open.delete(this.id);
      this.onclose?.({ code: 1006, wasClean: false });
    }
    send(text) {
      const method = /"method":"([^"]+)"/.exec(text)?.[1];
      if (method) asks[method] = (asks[method] ?? 0) + 1;
      later(() => worker.postMessage({ socket: this.id, text }));
    }
    close() {
      worker.postMessage({ hangUp: this.id });
      setTimeout(() => this.shut());
    }
  };
  window.crewd = {
    /** Has the machines do something, and waits until they did. */
    do: (what, ...with_) =>
      new Promise((resolve) => {
        waiting.set(++asked, resolve);
        worker.postMessage({ asked, what, with: with_ });
      }),
    traffic(over) {
      const was = asks;
      if (over) asks = {};
      return was;
    },
  };
  const nothing = async () => {};
  window.crewHost = {
    daemonInfo: async () => ({ url: "ws://here/ws", token: "t" }),
    homeDir: async () => "/home/me",
    onNotificationClick: () => () => {},
    notify: nothing,
    notifications: { beep() {}, status: async () => "granted", openSettings: nothing, setBadge() {}, dismiss() {} },
    remotes: { token: async () => "t", endpoint: async () => "ws://far:1", revive: async () => false, onWake: nothing },
  };
}

/** In the worker: the machines. */
export function machines() {
  const WORDS = "the ledger keeps every amount in cents and the worker reads them back once a night to compare both sides before it writes".split(" ");
  const prose = (seed, count) => Array.from({ length: count }, (_, at) => WORDS[(seed * 7 + at * 3) % WORDS.length]).join(" ");
  const title = (seed) => prose(seed, 2 + (seed % 4)).replace(/^./, (letter) => letter.toUpperCase());
  const START = Date.now() - 6e8;

  const spaces = Array.from({ length: 20 }, (_, at) => ({ id: `w${at + 1}`, name: at === 0 ? "Home" : title(at), path: `/repo/w${at + 1}`, createdAt: at, ...(at === 0 && { home: true }) }));
  // The first after Home is the one on screen, and has the most.
  const MAIN = "w2";
  const FAR = new Set(["w2", "w3", "w4", "w5", "w6"]);
  const spaceOf = (at, share) => (at < share ? MAIN : spaces[2 + (at % 18)].id);
  const session = (id, workspaceId, kind, at) => ({
    id, workspaceId, kind, name: kind === "bot" ? `${title(at + 40).split(" ")[0]} ${at + 1}` : `${title(at)} ${at + 1}`, provider: ["claude", "codex", "opencode", "grok"][kind === "bot" ? 0 : at % 4], model: "", effort: "",
    providerSessionId: null, worktree: null, description: prose(at, 6), notifications: true, autonomy: "auto", status: "idle", createdAt: START, updatedAt: START + 1e7 - at * 1000, cursor: 40, userSeen: 40,
    lastMessage: { text: prose(at, 12), at: START, from: at % 2 ? "agent" : "user" },
  }); // prettier-ignore
  const all = [
    ...Array.from({ length: 60 }, (_, at) => session(`bot${at + 1}`, spaceOf(at, 12), "bot", at)),
    ...Array.from({ length: 500 }, (_, at) => session(`s${at + 1}`, spaceOf(at, 100), "terminal", at)),
  ];
  // The other machine has some of the sessions of five workspaces.
  const isFar = (row) => FAR.has(row.workspaceId) && row.kind !== "bot" && Number(row.id.slice(1)) % 4 === 3;
  const known = new Map(all.map((row) => [row.id, row]));
  const services = Array.from({ length: 10 }, (_, at) => ({
    id: `p${at + 1}`, workspaceId: MAIN, createdBy: null, revision: 1, name: `service ${at + 1}`, command: "npm run dev", cwd: "", env: {}, autoRestart: true,
    runs: [{ worktree: null, state: "running", pid: 100 + at, streamId: at + 1, startedAt: START, exitCode: null, restarts: 0, ptyId: `process:p${at + 1}:1`, runCursor: 0, logCursor: 0 }],
  })); // prettier-ignore

  const output = (seed, lines) => Array.from({ length: lines }, (_, at) => `${String(at).padStart(5, "0")}  ok  src/ledger/part${(seed + at) % 90}.ts  ${prose(seed + at, 9)}`).join("\n");
  const TOOLS = [
    (n) => ({ kind: "command", command: `npm test -- ledger${n}`, exitCode: 0, output: output(n, 60) }),
    (n) => ({ kind: "file", path: `/repo/src/ledger/part${n}.ts`, preview: output(n, 60) }),
    (n) => ({ kind: "edit", path: `/repo/src/ledger/part${n}.ts`, added: 3, removed: 1, hunks: [{ before: prose(n, 12), after: prose(n + 1, 30) }] }),
  ];
  const COUNT = { s1: 1500, s2: 600, bot1: 600 };
  const chats = new Map();
  /** A question, two thoughts, some calls and an answer, again and again. A chat is written when it is first asked for. */
  function chatOf(id) {
    let blocks = chats.get(id);
    if (blocks) return blocks;
    const seed = Number(id.replace(/\D/g, ""));
    blocks = Array.from({ length: COUNT[id] ?? 60 + (seed % 5) * 30 }, (_, at) => {
      const step = at % 8;
      const n = seed + Math.floor(at / 8);
      const block = { id: `${id}-${at}`, at: START + at * 9000, text: "" };
      if (step === 0) return { ...block, role: "user", text: `Message ${n}: ${prose(n, 8 + (n % 30))}` };
      if (step === 7) return { ...block, role: "assistant", text: `## Message ${n}\n\n${prose(n, 50)}. **${prose(n + 1, 4)}**, then \`amount_${n}\`.\n\n- ${prose(n, 12)}\n- ${prose(n + 4, 9)}\n\n${n % 3 ? prose(n, 40) : `\`\`\`ts\n${output(n, 8)}\n\`\`\``}` };
      if (step === 1) return { ...block, role: "reasoning", text: `${prose(at, 40)}.` };
      const detail = TOOLS[at % 3](at);
      return { ...block, role: "tool", text: detail.kind, tool: { callId: `${id}-c${at}`, name: detail.kind, title: detail.kind, status: "completed", detail } };
    });
    chats.set(id, blocks);
    return blocks;
  }

  const kept = new Map([["session_order:w2:pinned", JSON.stringify(["bot1", "bot2", "bot3"])]]);
  const seqs = {};
  const attached = new Map();
  const METHODS = {
    ping: () => null,
    workspace_home: () => spaces[0],
    workspace_list: (_, far) => spaces.filter(({ id }) => !far || FAR.has(id)),
    session_list: ({ workspaceId }, far) => all.filter((row) => row.workspaceId === workspaceId && isFar(row) === far),
    session_get: ({ id }) => known.get(id) ?? null,
    window_snapshot(_, far) {
      const workspaces = METHODS.workspace_list(_, far);
      const by = (list) => Object.fromEntries(workspaces.map(({ id }) => [id, METHODS[list]({ workspaceId: id }, far)]));
      return { workspaces, sessions: by("session_list"), processes: by("process_list"), settings: [] };
    },
    settings_list: () => [],
    active_workspace_get: () => MAIN,
    active_workspace_set: () => null,
    workspace_icon_get: () => ({ image: null, choice: "auto", stamp: "1" }),
    workspace_icons_get: ({ icons }) => ({ icons: Object.fromEntries(icons.map(({ id }) => [id, METHODS.workspace_icon_get()])) }),
    state_get: ({ key }) => kept.get(key) ?? null,
    state_set: ({ key, value }) => void kept.set(key, value),
    state_delete: ({ key }) => void kept.delete(key),
    state_keys: () => [],
    remote_list: () => [{ id: "far", name: "Far", host: "far", port: 1, user: "me", ssh: "" }],
    daemon_info: (_, far) => ({ version: "1", protocol: 1, os: "Linux", arch: "x64", hostname: far ? "far" : "here", home: far ? "/home/far" : "/home/me", cpus: 8, load: 1, memoryTotal: 1, agentsRunning: 0, installed: ["claude"] }),
    routine_list: (_, far) => all.slice(0, far ? 0 : 20).map((row, at) => ({ routine: { id: `r${at}`, sessionId: row.id, name: `Routine ${at}`, enabled: true, prompt: "", schedule: "0 8 * * *", runsJson: "[]", createdBy: null }, session: row, cwd: "/repo" })),
    process_list: ({ workspaceId }, far) => (far ? [] : services.filter((one) => one.workspaceId === workspaceId)),
    worktree_list: () => [],
    pty_attach: ({ id }, _, socket) => {
      const stream = Number(id.split(":")[1].slice(1));
      attached.set(stream, socket);
      return { start: 0, emitted: 0, stream, ended: false };
    },
    pty_ack: () => null,
    agent_models: () => [],
    agent_installed: () => ["claude", "codex"],
    provider_status: () => [],
    connectors_list: () => [],
    vault_status: () => ({ holds: true }),
    mailbox_pending: () => [],
    messages_search: () => [],
    session_reorder: () => null,
    session_mark_seen: () => null,
    session_mark_read: () => null,
    transcript_tail: ({ sessionId, limit = 200, beforePos }) => {
      const blocks = chatOf(sessionId);
      const end = beforePos === undefined ? blocks.length : Math.max(0, beforePos - 1);
      const from = Math.max(0, end - Math.min(limit, 500));
      const row = known.get(sessionId);
      return { blocks: blocks.slice(from, end), fromPos: end > from ? from + 1 : 0, toPos: end, more: from > 0, working: row.status === "working", status: row.status, seq: seqs[sessionId] ?? 0 };
    },
  };

  const sockets = new Map();
  let down = new Set();
  const say = (socket, text) => postMessage({ socket, text });
  const tell = (far, event, payload) => {
    const text = JSON.stringify({ event, payload });
    for (const [id, one] of sockets) if (one.far === far) say(id, text);
  };
  const apply = (sessionId, event) => tell(isFar(known.get(sessionId)), "transcript-apply", { sessionId, seq: (seqs[sessionId] = (seqs[sessionId] ?? 0) + 1), event });
  function change(id, now) {
    const row = known.get(id);
    Object.assign(row, now, { updatedAt: Date.now() });
    return row;
  }
  const status = (id, now) => {
    const { updatedAt } = change(id, { status: now });
    tell(isFar(known.get(id)), "session-status", { sessionId: id, status: now, updatedAt });
  };
  const updated = (id, text) => {
    const session = change(id, { lastMessage: { text, at: Date.now(), from: "agent" } });
    tell(isFar(session), "session-updated", { session });
  };

  const running = new Map();
  const stop = (name) => {
    clearInterval(running.get(name));
    running.delete(name);
  };
  const PIECES = ["The ", "**ledger** ", "keeps `cents`", ", and the worker reads them back once a night. ", "\n\n", "- one more ", "thing\n", "- and another\n\n", "```ts\nconst a = 1;\n", "const b = 2;\n```\n\n"];
  const DO = {
    /** They work, and say nothing. */
    work: (ids) => ids.forEach((id) => status(id, "working")),
    rest: (ids) => ids.forEach((id) => (stop(id), status(id, "idle"))),
    /** Each writes an answer, 30 pieces a second, and its row says so once a second. */
    stream(ids) {
      for (const id of ids) {
        status(id, "working");
        let at = 0;
        running.set(id, setInterval(() => {
          apply(id, { type: "message.delta", text: PIECES[at % PIECES.length] });
          if (++at % 30 === 0) updated(id, `${prose(at, 10)} ${at}`);
        }, 33)); // prettier-ignore
      }
    },
    /** The services print `lines` a second each. crewd sends only what a window reads (`pty_attach`). */
    print(lines) {
      let at = 0;
      running.set("print", setInterval(() => {
        at += 1;
        for (const [stream, socket] of attached) {
          if (!sockets.has(socket)) continue;
          const text = new TextEncoder().encode(Array.from({ length: Math.ceil(lines / 20) }, (_, line) => `\u001b[32m${at}.${line}\u001b[0m GET /ledger/${stream} 200 ${prose(at + line, 8)}\r\n`).join(""));
          const bytes = new Uint8Array(4 + text.length);
          new DataView(bytes.buffer).setUint32(0, stream, true);
          bytes.set(text, 4);
          postMessage({ socket, bytes: bytes.buffer }, [bytes.buffer]);
        }
      }, 50)); // prettier-ignore
    },
    quiet: () => [...running.keys()].forEach(stop),
    /** `count` changes of the sessions, spread over a second: a status, or a last line. */
    async burst(count) {
      for (let tenth = 0; tenth < 20; tenth += 1) {
        for (let at = 0; at < count / 20; at += 1) {
          const id = all[(tenth * 37 + at * 11) % all.length].id;
          if (at % 2) updated(id, `${prose(at, 10)} ${tenth}`);
          else status(id, ["working", "idle", "done", "needs-input"][(tenth + at) % 4]);
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    },
    /** Its links fall, and it takes no other until `up`. */
    down(far) {
      down.add(far);
      for (const [id, one] of sockets) if (one.far === far) sockets.delete(id), postMessage({ socket: id, close: true });
    },
    up: (far) => void down.delete(far),
  };

  onmessage = async ({ data }) => {
    if (data.dial) {
      if (down.has(data.far)) return void setTimeout(() => postMessage({ socket: data.dial, close: true }), 5);
      return void sockets.set(data.dial, { far: data.far });
    }
    if (data.hangUp) return void sockets.delete(data.hangUp);
    if (data.what) return postMessage({ done: data.asked, answer: await DO[data.what](...data.with) });
    const socket = sockets.get(data.socket);
    if (!socket) return;
    const { id, auth, method, params } = JSON.parse(data.text);
    if (auth) return say(data.socket, JSON.stringify({ event: "hello", payload: { protocol: 1, version: "0", boot: "b", node: socket.far ? "far" : "here", caps: [], methods: Object.keys(METHODS) } }));
    const does = METHODS[method];
    say(data.socket, JSON.stringify(does ? { id, ok: true, result: does(params, socket.far, data.socket) ?? null } : { id, ok: false, error: "Unknown method" }));
  };
}
