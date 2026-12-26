// What scripts/perf/window.mjs measures from inside the page. It goes in as text before the window's own scripts, so it can use nothing from
// outside, and it has nothing running unless it is asked to.
export function windowProbe() {
  const painted = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
  const native = { raf: window.requestAnimationFrame.bind(window), timeout: window.setTimeout.bind(window), interval: window.setInterval.bind(window) };

  // ---- what runs by itself ----
  let counting = false;
  let ran = {};
  const count = (what) => counting && (ran[what] = (ran[what] ?? 0) + 1);
  const site = () => (new Error().stack ?? "").split("\n")[3]?.trim().replace(/^at /, "").replace(/\(?https?:\/\/[^/]+\/(?:assets\/)?/, "(") ?? "?";
  window.requestAnimationFrame = (run) => native.raf((now) => (count("frame"), run(now)));
  for (const name of ["setTimeout", "setInterval"]) {
    const make = native[name === "setTimeout" ? "timeout" : "interval"];
    window[name] = (run, ms, ...rest) => {
      if (typeof run !== "function") return make(run, ms, ...rest);
      const label = `${name} ${Math.round(ms ?? 0)} ms${counting || name === "setInterval" ? `, ${site()}` : ""}`;
      return make((...given) => (count(label), run(...given)), ms, ...rest);
    };
  }

  // ---- what watches ----
  const watching = {};
  for (const name of ["ResizeObserver", "IntersectionObserver", "MutationObserver"]) {
    const Native = window[name];
    watching[name] = 0;
    window[name] = class extends Native {
      held = new Set();
      observe(target, ...rest) {
        if (!this.held.has(target)) (this.held.add(target), (watching[name] += 1));
        return super.observe(target, ...rest);
      }
      unobserve(target) {
        if (this.held.delete(target)) watching[name] -= 1;
        return super.unobserve(target);
      }
      disconnect() {
        watching[name] -= this.held.size;
        this.held.clear();
        return super.disconnect();
      }
    };
  }

  // ---- the first load ----
  const seen = {};
  const long = [];
  new PerformanceObserver((list) => long.push(...list.getEntries().map(({ startTime, duration }) => ({ at: startTime, ms: duration })))).observe({ type: "longtask", buffered: true });
  const wanted = { sidebar: ".win-list [data-bot]", chat: ".win-main .talk-row .md, .win-main .talk-bubble" };
  const look = () => {
    for (const [what, where] of Object.entries(wanted)) {
      if (seen[what] !== undefined || !document.querySelector(where)) continue;
      seen[what] = NaN;
      native.raf(() => native.timeout(() => (seen[what] = performance.now())));
    }
    if (Object.keys(seen).length < 2) native.raf(look);
  };
  native.raf(look);

  // ---- keys ----
  let keys = [];
  addEventListener(
    "keydown",
    (event) => {
      const from = event.timeStamp;
      // Up to its letter being on screen, less the wait for the frame, which is not work.
      const begun = performance.now();
      native.raf(() => {
        const frame = performance.now();
        native.timeout(() => keys.push(begun - from + (performance.now() - frame)));
      });
    },
    true,
  );

  let times = [];
  let stop = () => {};
  window.probe = {
    seen,
    long,
    watching,
    painted,
    /** Counts what runs by itself, until it is asked again. */
    count(on) {
      counting = on;
      const was = ran;
      ran = {};
      return was;
    },
    /** How far apart the frames come, from one call to the next. */
    frames(on) {
      stop();
      if (!on) return times;
      times = [];
      let last = performance.now();
      const next = (now) => {
        times.push(now - last);
        last = now;
        frame = native.raf(next);
      };
      let frame = native.raf(next);
      stop = () => cancelAnimationFrame(frame);
    },
    keys() {
      const was = keys;
      keys = [];
      return was;
    },
    /** From the next press to `where` being on screen. Ask for `shown` after it. */
    arm(where) {
      this.shown = new Promise((resolve) => {
        const pressed = (event) => {
          for (const type of ["click", "keydown"]) removeEventListener(type, pressed, true);
          const from = event.timeStamp;
          const look = () => (document.querySelector(where) ? native.raf(() => native.timeout(() => resolve(performance.now() - from))) : native.raf(look));
          native.raf(look);
        };
        for (const type of ["click", "keydown"]) addEventListener(type, pressed, true);
      });
    },
  };
}

/** In a build that says who draws (React's profiling one, with its names): the commits, and in them who drew, and why. */
export function whoDraws() {
  const COMPONENTS = new Set([0, 1, 11, 14, 15]);
  let commits = 0;
  let who = {};
  const nameOf = ({ type }) => type?.displayName ?? type?.name ?? type?.render?.name ?? type?.type?.name ?? "?";
  const walk = (next, prev) => {
    if (COMPONENTS.has(next.tag) && (!prev || next.flags & 1)) {
      const name = nameOf(next);
      const row = (who[name] ??= { drawn: 0, made: 0, ms: 0 });
      row[prev ? "drawn" : "made"] += 1;
      let own = next.actualDuration ?? 0;
      for (let child = next.child; child; child = child.sibling) if (!child.alternate || child.flags & 1) own -= child.actualDuration ?? 0;
      row.ms += Math.max(0, own);
    }
    // One that did no work keeps its old child: nothing under it was drawn.
    if (prev && next.child === prev.child) return;
    for (let child = next.child; child; child = child.sibling) walk(child, prev ? child.alternate : null);
  };
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true, isDisabled: false, renderers: new Map(), inject: () => 1, checkDCE() {}, onScheduleFiberRoot() {}, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {},
    onCommitFiberRoot(_, root) {
      commits += 1;
      walk(root.current, root.current.alternate);
    },
  }; // prettier-ignore
  window.drawn = () => {
    const was = { commits, who };
    commits = 0;
    who = {};
    return was;
  };
}
