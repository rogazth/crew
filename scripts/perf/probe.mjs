// The page side of the perf suite. `probe` is serialized into the window before the
// app's own scripts run (Playwright's addInitScript), so it must stay self-contained.
//
// It records, into `window.__perf`:
//   long tasks and long animation frames (with the scripts that ran), event timing
//   (input to next paint), frame times, WebSocket traffic to crewd by method and
//   event name, DOM mutations, and, through a stand-in for the React DevTools hook,
//   every commit: components rendered, their self time (profiling build), and why.
export function probe() {
  const FRAMES = 1 << 18;
  const P = {
    t0: performance.now(),
    long: [],
    loaf: [],
    events: [],
    frames: new Float64Array(FRAMES),
    frameCount: 0,
    lastInput: 0,
    lastMutation: 0,
    mutations: 0,
    // WebSocket traffic since the last reset.
    ws: { out: 0, outBytes: 0, inResp: 0, inEvt: 0, inBin: 0, inBytes: 0, methods: {}, events: {}, slow: [], biggest: [] },
    pending: new Map(),
    // React: commits and what rendered.
    react: { on: false, commits: [], rendered: 0, mounted: 0, byName: new Map(), commitMs: 0, lastCommit: 0, walkMs: 0 },
    // Timers created by the app, by creation site, and how often each fired.
    timers: { on: true, sites: new Map() },
    keys: [],
    reset() {
      P.long = [];
      P.loaf = [];
      P.events = [];
      P.frameCount = 0;
      P.mutations = 0;
      P.ws = { out: 0, outBytes: 0, inResp: 0, inEvt: 0, inBin: 0, inBytes: 0, methods: {}, events: {}, slow: [], biggest: [] };
      P.pending = new Map();
      P.react.commits = [];
      P.react.rendered = 0;
      P.react.mounted = 0;
      P.react.byName = new Map();
      P.react.commitMs = 0;
      P.react.walkMs = 0;
      for (const site of P.timers.sites.values()) site.fired = 0;
      P.keys = [];
    },
  };
  window.__perf = P;

  // ---- long tasks, long animation frames, event timing ----
  const observe = (init, handle) => {
    try {
      new PerformanceObserver((list) => list.getEntries().forEach(handle)).observe(init);
    } catch {
      // This Chromium lacks the entry type.
    }
  };
  observe({ type: "longtask", buffered: true }, (e) => P.long.push({ t: e.startTime, d: e.duration }));
  observe({ type: "long-animation-frame", buffered: true }, (e) => {
    P.loaf.push({
      t: e.startTime,
      d: e.duration,
      block: e.blockingDuration,
      render: e.renderStart ? e.startTime + e.duration - e.renderStart : 0,
      style: e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0,
      scripts: (e.scripts || []).slice(0, 6).map((s) => ({ d: Math.round(s.duration), who: s.invoker || s.sourceFunctionName || "", src: (s.sourceURL || "").split("/").pop(), line: s.sourceCharPosition })),
    });
  });
  observe({ type: "event", durationThreshold: 16, buffered: true }, (e) => P.events.push({ name: e.name, t: e.startTime, d: e.duration, delay: e.processingStart - e.startTime }));
  for (const type of ["keydown", "pointerdown"]) addEventListener(type, (event) => void (P.lastInput = event.timeStamp), true);
  // Key to painted: the next frame after the key's handlers, and a task after that frame's paint.
  addEventListener(
    "keydown",
    (event) => {
      const t = event.timeStamp;
      requestAnimationFrame(() => setTimeout(() => P.keys.push(performance.now() - t), 0));
    },
    true,
  );

  // ---- frames ----
  const tick = (now) => {
    if (P.frameCount < FRAMES) P.frames[P.frameCount++] = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  // ---- DOM churn ----
  addEventListener("DOMContentLoaded", () => {
    new MutationObserver((records) => {
      P.lastMutation = performance.now();
      P.mutations += records.length;
    }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  });

  // ---- WebSocket to crewd ----
  const Native = window.WebSocket;
  const nativeSend = Native.prototype.send;
  const bytesOf = (data) => (typeof data === "string" ? data.length : (data.byteLength ?? data.size ?? 0));
  Native.prototype.send = function (data) {
    const w = P.ws;
    w.out++;
    w.outBytes += bytesOf(data);
    if (typeof data === "string" && data.charCodeAt(0) === 123) {
      const m = /^\{"id":(\d+),"method":"([^"]+)"/.exec(data) || /"method":"([^"]+)"/.exec(data);
      const id = m && m.length === 3 ? Number(m[1]) : (/^\{"id":(\d+)/.exec(data) || [])[1];
      const method = m ? m[m.length - 1] : "?";
      w.methods[method] = (w.methods[method] || 0) + 1;
      if (id !== undefined) P.pending.set(Number(id), { method, sent: performance.now(), bytes: data.length });
    }
    return nativeSend.call(this, data);
  };
  window.WebSocket = class extends Native {
    constructor(url, protocols) {
      super(url, protocols);
      this.addEventListener("message", (event) => {
        const w = P.ws;
        const data = event.data;
        const size = bytesOf(data);
        w.inBytes += size;
        if (typeof data !== "string") {
          w.inBin++;
          return;
        }
        const head = data.slice(0, 160);
        const evt = /"event":"([^"]+)"/.exec(head);
        if (evt) {
          w.inEvt++;
          const entry = w.events[evt[1]] || (w.events[evt[1]] = { n: 0, bytes: 0 });
          entry.n++;
          entry.bytes += size;
          return;
        }
        w.inResp++;
        const id = /^\{"id":(\d+)/.exec(head);
        const req = id ? P.pending.get(Number(id[1])) : undefined;
        if (req) {
          P.pending.delete(Number(id[1]));
          const ms = performance.now() - req.sent;
          const entry = w.methods[req.method + ":resp"] || (w.methods[req.method + ":resp"] = { n: 0, bytes: 0, ms: 0, maxMs: 0 });
          entry.n++;
          entry.bytes += size;
          entry.ms += ms;
          entry.maxMs = Math.max(entry.maxMs, ms);
          if (size > 100000) w.biggest.push({ method: req.method, bytes: size, ms: Math.round(ms) });
        }
      });
    }
  };

  // ---- timers: who creates them and how often they fire ----
  const wrapTimer = (name) => {
    const native = window[name];
    window[name] = function (fn, ms, ...rest) {
      if (!P.timers.on || typeof fn !== "function") return native.call(window, fn, ms, ...rest);
      const stack = (new Error().stack || "").split("\n").slice(2, 5).map((l) => l.trim().replace(/^at /, "").replace(/\(.*\/([^/)]+)\)/, "($1)")).join(" < ");
      const key = `${name}(${ms ?? 0}) ${stack}`;
      const site = P.timers.sites.get(key) || { fired: 0, created: 0 };
      site.created++;
      P.timers.sites.set(key, site);
      const wrapped = function (...args) {
        site.fired++;
        return fn.apply(this, args);
      };
      return native.call(window, wrapped, ms, ...rest);
    };
  };
  wrapTimer("setInterval");
  wrapTimer("setTimeout");

  // ---- React: a stand-in for the DevTools hook ----
  const COMPONENTS = new Set([0, 1, 11, 14, 15]);
  const PERFORMED_WORK = 1;
  const nameOf = (fiber) => {
    let type = fiber.type;
    if (!type) return "?";
    if (type.type) type = type.type;
    if (type.render) type = type.render;
    const named = type.displayName || type.name;
    if (named) return named;
    // An unnamed component is known by where it sits: its nearest named ancestor, and the start of its source.
    let up = fiber.return;
    while (up && !(COMPONENTS.has(up.tag) && up.type && (up.type.displayName || up.type.name || (up.type.type && up.type.type.name)))) up = up.return;
    const parent = up ? up.type.displayName || up.type.name || up.type.type.name : "root";
    return `anon<${parent}> ${String(type).replace(/\s+/g, " ").slice(0, 60)}`;
  };
  const shallowEqual = (a, b) => {
    if (a === b) return true;
    if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
    const ka = Object.keys(a);
    if (ka.length !== Object.keys(b).length) return false;
    for (const k of ka) if (a[k] !== b[k]) return false;
    return true;
  };
  const walk = (root) => {
    const R = P.react;
    const stack = [[root.current, root.current.alternate]];
    while (stack.length) {
      const [next, prev] = stack.pop();
      if (COMPONENTS.has(next.tag)) {
        const kind = !prev ? "mount" : next.flags & PERFORMED_WORK ? "render" : null;
        if (kind) {
          const name = nameOf(next);
          let row = R.byName.get(name);
          if (!row) R.byName.set(name, (row = { render: 0, mount: 0, self: 0, origin: 0, wasted: 0 }));
          if (kind === "mount") {
            R.mounted++;
            row.mount++;
          } else {
            R.rendered++;
            row.render++;
            // The same props object: this component's own state, a store or a context started it.
            if (next.memoizedProps === prev.memoizedProps) row.origin++;
            // A new props object with equal contents: its parent drew again and a memo would have stopped here.
            else if (shallowEqual(next.memoizedProps, prev.memoizedProps)) row.wasted++;
          }
          if (next.actualDuration > 0) {
            let children = 0;
            for (let c = next.child; c; c = c.sibling) if (c.flags & PERFORMED_WORK || !c.alternate) children += c.actualDuration || 0;
            row.self += Math.max(0, next.actualDuration - children);
          }
        }
      }
      const child = next.child;
      // A subtree that did no work keeps its old child: nothing under it rendered.
      if (!child || (prev && child === prev.child)) continue;
      for (let c = child; c; c = c.sibling) stack.push([c, prev ? c.alternate : null]);
    }
  };
  let renderers = 0;
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    isDisabled: false,
    renderers: new Map(),
    inject() {
      return ++renderers;
    },
    checkDCE() {},
    onScheduleFiberRoot() {},
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    onCommitFiberRoot(_id, root) {
      const R = P.react;
      const now = performance.now();
      R.commits.push(now);
      R.lastCommit = now;
      if (R.on) {
        walk(root);
        R.walkMs += performance.now() - now;
      }
    },
  };
}
