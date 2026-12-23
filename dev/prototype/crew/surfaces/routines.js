// PROTOTYPE, throwaway. Routines: work your bots start on their own.
/* The prototype's clock: Wednesday, December 23, 2026, at 10:40 am. */
const RNOW = new Date(2026, 11, 23, 10, 40),
  WEEK = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  MONTH3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  REPEATS = ["Every 30 minutes", "Every hour", "Every 3 hours", "Every day", "Weekdays", "Every week", "Once"],
  TIMES = Array.from({ length: 48 }, (_, i) => `${String(i >> 1).padStart(2, "0")}:${i % 2 ? "30" : "00"}`),
  clock = (t) => {
    const [h, m] = t.split(":").map(Number);
    return `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""} ${h < 12 ? "am" : "pm"}`;
  },
  iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
  dayOf = (s) => {
    const [y, m, d] = s.split("-").map(Number);
    return new Date(y, m - 1, d);
  },
  plusDays = (n) => new Date(RNOW.getFullYear(), RNOW.getMonth(), RNOW.getDate() + n);
/* How a day reads: Today, Tomorrow, a weekday this week, then the date. */
const dayName = (d) => {
  const n = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - plusDays(0)) / 864e5);
  return n === 0 ? "Today" : n === 1 ? "Tomorrow" : n > 1 && n < 7 ? WEEK[d.getDay()] : `${MONTH3[d.getMonth()]} ${d.getDate()}`;
};
/* Old ones say "Mondays": that is every week, on Monday. */
const tidyRoutine = (x) => {
  const m = /^(Sun|Mon|Tues|Wednes|Thurs|Fri|Satur)days$/.exec(x.days);
  if (m) Object.assign(x, { days: "Every week", wd: m[1] + "day" });
  x.wd ??= "Monday";
  x.date ??= iso(plusDays(1));
  return x;
};
const hm = (t) => t.split(":").map(Number),
  at = (d, t) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), ...hm(t)),
  /* When it runs next, or why it never will. */
  nextRun = (x) => {
    tidyRoutine(x);
    const now = RNOW,
      day = (ok) => {
        for (let i = 0; i < 8; i++) {
          const d = at(plusDays(i), x.at);
          if (d > now && ok(d)) return d;
        }
      };
    switch (x.days) {
      case "Every 30 minutes":
        return new Date(+now + (30 - (now.getMinutes() % 30)) * 6e4);
      case "Every hour":
        return at(now, `${now.getHours() + 1}:00`);
      case "Every 3 hours": {
        const [h] = hm(x.at);
        for (let k = 0; k < 9; k++) {
          const d = at(now, `${h % 3 + k * 3}:${hm(x.at)[1]}`);
          if (d > now) return d;
        }
        return at(plusDays(1), `${h % 3}:00`);
      }
      case "Every day":
        return day(() => true);
      case "Weekdays":
      case "Every weekday except public holidays":
        return day((d) => d.getDay() % 6 !== 0);
      case "Every week":
        return day((d) => WEEK[d.getDay()] === x.wd);
      case "First of the month":
        return at(new Date(now.getFullYear(), now.getMonth() + 1, 1), x.at);
      case "Once": {
        const d = at(dayOf(x.date), x.at);
        return d > now ? d : "past";
      }
    }
  },
  whenOf = (d) => `${dayName(d)} at ${clock(`${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`)}`,
  /* Under its schedule: when it runs next, or why it will not. */
  nextLine = (x) => {
    const d = nextRun(x);
    if (d === "past") return ln("Next run", "", '<span class="when" data-bad>This time has passed</span>', { k: "next" });
    if (!d) return "";
    return ln("Next run", "", `<span class="when">${x.on || x === draftNow() ? whenOf(d) : "Paused"}</span>`, { k: "next" });
  },
  /* Its schedule, in a few words. */
  schedOf = (x) => {
    tidyRoutine(x);
    if (/^Every (30 minutes|hour|3 hours)$/.test(x.days)) return x.days;
    if (x.days === "Every week") return `${x.wd}s at ${clock(x.at)}`;
    if (x.days === "Once") return `Once, ${dayName(dayOf(x.date))} at ${clock(x.at)}`;
    return `${x.days} at ${clock(x.at)}`;
  };
about.routines = schedOf;
/* A word on a run, or on a routine that is not as it should be: grey when it went as it should, red when it failed, blue when it waits on you. */
const rtag = (t, k = "", tip = "") => `<span class="rtag" ${k ? `data-k="${k}"` : ""} ${tip ? `title="${esc(tip)}"` : ""}>${t}</span>`;
/* What is wrong with it, only when something is: it failed last time, or it cannot run without you. */
const routineIll = (r) =>
  !r.prompt.trim()
    ? rtag("Needs you", "wait", "Write what it should do")
    : !routineBot(r)
      ? rtag("Needs you", "wait", "Pick a bot")
      : r.runs[0]?.[1] === 0
        ? rtag("Failed", "bad", r.runs[0][2] ?? "")
        : "";
/* What is wrong follows its name (only then); its row ends with when it runs next, and its switch. Paused says itself: dim, switch off. */
flagOf.routines = routineIll;
endOf.routines = (r) => {
  const d = r.on && r.prompt.trim() ? nextRun(r) : null;
  return `<span class="when nx">${r.on && d && d !== "past" ? whenOf(d) : ""}</span>${toggle("", r.name, { on: r.on, a: `data-act="flip" data-id="${r.id}"` })}`;
};
WORDS.routines = [
  "Routines",
  "",
  "New routine",
  "routine",
  "No routines yet",
  "",
];
const withNow = (l, v) => (l.some((o) => o[0] === v) || !v ? l : [[v, v], ...l]);
Object.assign(OPTS, {
  "r.days": () => withNow(plain(...REPEATS), val("r.days")),
  "r.wd": () => plain(...WEEK.slice(1), WEEK[0]),
  "r.date": () => Array.from({ length: 14 }, (_, i) => [iso(plusDays(i)), dayName(plusDays(i))]),
  "r.at": () => withNow(TIMES.map((t) => [t, clock(t)]), val("r.at")).map(([v]) => [v, clock(v)]),
  "r.bot": () => bag(U.ws).bots.map((b) => [b.name, b.name, face({ ...b, what: "" }, 18)]),
});
/* A run, in its row: what it came to, when, and how it went. It opens the chat it ran in. */
/* Done is the normal case and says nothing. */
const RUNS_SAY = { 0: rtag("Failed", "bad"), skip: rtag("Skipped"), run: spin };
const runRow = (x, b) => ([d, ok, said], i) =>
  ln(said || (ok === "run" ? "Running" : ok === 0 ? "It did not finish" : "Nothing new"), d === "Just now" ? d : `${d} at ${clock(x.at)}`, RUNS_SAY[ok] ?? "", {
    k: "run" + i,
    go: b ? `data-open="${esc(b.id)}"` : "",
  });
/* What is missing before a draft can be made. */
const routineGap = (x) =>
  !x.name.trim() ? "Give it a name" : !x.prompt.trim() ? "Write what it should do" : !x.bot ? "Pick a bot" : nextRun(x) === "past" ? "Pick a time that has not passed" : "";
/* The one that is open, or a draft */
function routinePage(x) {
  tidyRoutine(x);
  const b = routineBot(x),
    draft = x === draftNow(),
    gap = draft && routineGap(x),
    r = x.days,
    runs = draft ? "" : sec("Last runs", x.runs.length ? x.runs.map(runRow(x, b)) : [ln("No runs yet", "", "", { off: true })]),
    form = sec("", [
      ln("Name", "", input("r.name", "Name", 'maxlength="80" placeholder="Morning summary"')),
      ln("Instructions", "", area("r.prompt", "Instructions", "What should it do each time?", 3), { tall: true }),
      ln("Bot", "", pickOf("r.bot", "Bot")),
      ln("Repeats", "", pickOf("r.days", "Repeats")),
      ...(r === "Every week" ? [ln("Day", "", pickOf("r.wd", "Day"))] : []),
      ...(r === "Once" ? [ln("Day", "", pickOf("r.date", "Day"))] : []),
      ...(/^Every (30 minutes|hour)$/.test(r) ? [] : [ln(r === "Every 3 hours" ? "Starting at" : "Time", "", pickOf("r.at", "Time"))]),
      nextLine(x),
    ].filter(Boolean));
  /* What it did goes beside what it does, also before its first run, so nothing moves when there is one. A draft is one form. */
  return pageIn(
    `<h1>${esc(x.name.trim() || "New routine")}</h1>`,
    runs ? `<div class="beside"><div>${form}</div><aside>${runs}</aside></div>` : form,
    {
      form: draft,
      back: wayBack(),
      lead: leadOf(x, 24),
      right: draft
        ? `${press("cancelDraft", "Cancel", "", "", { sm: true })}${press("makeRoutine", "Create routine", "", gap ? `disabled title="${gap}"` : "", { k: "main", sm: true })}`
        : `${moreBtn()}${toggle("r.on", "On")}${x.prompt.trim() && b ? press("runNow", "Run now", "play", "", { k: "main", sm: true }) : ""}`,
    },
  );
}
Object.assign(ACT, {
  routine() {
    startDraft("routines", {
      name: "",
      prompt: "",
      bot: bag(U.ws).bots[0]?.name ?? "",
      days: "Weekdays",
      wd: "Monday",
      date: iso(plusDays(1)),
      at: "09:00",
      on: true,
      runs: [],
    });
    later(0, () => $('[data-box="r.name"]')?.focus());
  },
  makeRoutine() {
    const x = draftNow();
    if (!x || routineGap(x)) return;
    const y = { ...x, id: "rn" + uid() };
    delete y.of;
    home().routines.push(y);
    U.fresh = null;
    U.sel["routines" + U.ws] = y.id;
  },
  flip(q, b) {
    const x = home().routines.find((n) => n.id === b.dataset.id);
    x.on = !x.on;
  },
  runNow() {
    const r = chosen(),
      b = routineBot(r);
    if (!b) return;
    const x = b,
      id = run(x),
      mark = ["Just now", "run", "Running"];
    r.runs.unshift(mark);
    msgs(x);
    stopWork(x);
    say_(x, { me: r.prompt }, { work: r.name || "Working" });
    x.what = "work";
    show(it(x.id));
    later(0, toEnd);
    later(2200, () => {
      if (x.run !== id) return;
      stopWork(x);
      finish(x);
      mark[1] = 1;
      mark[2] = "Nothing needs you right now";
      say_(x, { t: "Done. Nothing needs you right now." });
      draw();
      toEnd();
    });
  },
});
