// PROTOTYPE, throwaway. Services: things that stay on while Crew is open.
/* Its state: running, stopped, starting, restarting, or crashed (it exited on its own, with a code). */
const stateOf = (s) => s.st ?? (s.bad ? "crashed" : s.up ? "running" : "stopped"),
  exitOf = (s) => +(/code (\d+)/.exec(s.out ?? "")?.[1] ?? 1),
  /* The line that says what went wrong: the error, or the last thing it wrote. */
  whyOf = (s) => {
    const l = (s.out ?? "").split("\n").filter((t) => t.trim() && !/exited with code/i.test(t));
    return l.find((t) => /error|refused|denied|not found|failed/i.test(t)) ?? l[l.length - 1] ?? "";
  },
  stateWords = (s) =>
    ({ running: "Running", stopped: "Stopped", starting: "Starting", restarting: "Restarting", crashed: `Exited with code ${exitOf(s)}` })[stateOf(s)];
/* What a row ends with: what you can do with it now. */
const stopGo = (s, o = {}) => {
  const t = stateOf(s),
    x = `data-id="${s.id}"`;
  if (t === "starting" || t === "restarting") return press("", t === "starting" ? "Start" : "Restart", spin, `${x} disabled`, o);
  if (t === "crashed") return press("restartIt", "Restart", "refresh-cw", x, o);
  return press(t === "running" ? "stopIt" : "startIt", t === "running" ? "Stop" : "Start", ic(t === "running" ? "square" : "play", 13), x, t === "running" ? { ...o, k: "" } : o);
};
/* Running is the normal case, and its Stop button says so: a row names its state only when it is something else. */
/* A crash shows its first clause in the row; the whole error is in its last lines. */
const firstClause = (t) => t.replace(/^error:\s*/i, "").split(/\s+at\s+|[;(]/)[0].trim();
about.services = (s) => (stateOf(s) === "crashed" ? firstClause(whyOf(s)) || stateWords(s) : stateOf(s) === "running" ? "" : stateWords(s));
endOf.services = (s) => stopGo(s);
WORDS.services = [
  "Services",
  "",
  "New service",
  "service",
  "No services yet",
  "",
];
const serviceGap = (x) => (!x.name.trim() ? "Give it a name" : !x.command.trim() ? "Write the command" : "");
/* The one that is open, or a draft: the same form at the same width, so making one moves nothing. What it writes goes under its settings,
   where it can grow. */
function servicePage(x) {
  const draft = x === draftNow(),
    t = stateOf(x),
    gap = draft && serviceGap(x);
  return pageIn(
    `<h1>${esc(x.name.trim() || "New service")}</h1>`,
    sec("", [
        ln("Name", "", input("s.name", "Name", 'maxlength="80" placeholder="Preview site"')),
        /* The whole command, under its name: it wraps, never cut. */
        ln(
          "Command",
          "",
          `<textarea class="fld mono svcmd" data-box="s.command" rows="1" aria-label="Command" placeholder="npm run dev" spellcheck="false">${esc(val("s.command") ?? "")}</textarea>`,
          { tall: true },
        ),
        ln("Folder", "", input("s.folder", "Folder", 'placeholder="~/Developer/crew"')),
        ln("Environment", "", input("s.env", "Environment", 'placeholder="PORT=3000"', "mono")),
        ln("Restart on crash", "", toggle("s.auto", "Restart on crash")),
      ]) +
      (x.out && !draft ? sec(t === "crashed" ? "Last lines" : "Output", [code(x.out.split("\n").slice(-12).join("\n"))], { bare: true }) : ""),
    {
      form: true,
      back: wayBack(),
      lead: thing("service", 24),
      right: draft
        ? `${press("cancelDraft", "Cancel", "", "", { sm: true })}${press("makeService", "Create service", "", gap ? `disabled title="${gap}"` : "", { k: "main", sm: true })}`
        : `<span class="when" ${t === "crashed" ? "data-bad" : ""}>${esc(stateWords(x))}</span>${moreBtn()}${t === "running" ? press("restartIt", "Restart", "refresh-cw", `data-id="${x.id}"`, { sm: true }) : ""}${x.command.trim() ? stopGo(x, { k: "main", sm: true }) : ""}`,
    },
  );
}
/* A command is one line: Enter does not break it. */
document.addEventListener("keydown", (e) => e.key === "Enter" && e.target.matches?.("textarea.svcmd") && e.preventDefault());
/* Starting and restarting take a moment; then it runs, and says so in its output. */
function bootIt(x, st, line) {
  x.st = st;
  x.bad = false;
  later(1200, () => {
    if (x.st !== st) return;
    x.st = null;
    x.up = true;
    x.out = `${x.out ? x.out + "\n" : ""}${line}\n$ ${x.command}\nReady`;
    draw();
  });
}
Object.assign(ACT, {
  service() {
    startDraft("services", { name: "", command: "", folder: home().folders[0] ?? "~", env: "", auto: true, up: false, out: "" });
    later(0, () => $('[data-box="s.name"]')?.focus());
  },
  makeService() {
    const x = draftNow();
    if (!x || serviceGap(x)) return;
    const y = { ...x, id: "sn" + uid() };
    delete y.of;
    home().services.push(y);
    U.fresh = null;
    U.sel["services" + U.ws] = y.id;
    bootIt(y, "starting", "Started");
  },
  startIt(q, b) {
    bootIt(
      home().services.find((n) => n.id === b.dataset.id),
      "starting",
      "Started",
    );
  },
  restartIt(q, b) {
    const x = home().services.find((n) => n.id === b.dataset.id);
    x.up = false;
    bootIt(x, "restarting", "Restarted");
  },
  stopIt(q, b) {
    const x = home().services.find((n) => n.id === b.dataset.id);
    x.up = false;
    x.st = null;
    x.out = `${x.out ? x.out + "\n" : ""}Stopped`;
  },
});
