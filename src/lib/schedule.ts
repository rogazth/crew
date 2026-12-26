import { nextCron, parseCron } from "./cron";
import { clockOf, dateOf } from "./time";

/** When a routine runs, as its machine keeps it, in that machine's own time. `once` is in epoch milliseconds. */
type Stored = { kind: "interval"; minutes: number } | { kind: "daily"; hour: number; minute: number; days: number[] } | { kind: "cron"; expression: string } | { kind: "once"; at: number };

export type Repeat = "day" | "weekdays" | "days" | "month" | "hours" | "minutes" | "once" | "cron";

/** A schedule as it is chosen. It holds every choice, not only the ones its `repeat` reads, so trying another and coming back loses nothing. */
export type Plan = {
  repeat: Repeat;
  hour: number;
  minute: number;
  /** Sunday is 0. */
  days: number[];
  /** Of the month. */
  date: number;
  /** Every so many; 0 while the field is empty. */
  hours: number;
  minutes: number;
  /** Counted by the clock (at 3, at 6, at 9), as cron does, and not from the last run. */
  onClock: boolean;
  /** The day it runs once, as `2026-12-28`. */
  day: string;
  expression: string;
};

const WEEKDAYS = [1, 2, 3, 4, 5];
export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const pad = (n: number) => String(n).padStart(2, "0");
export const isoDay = (day: Date): string => `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
export function dayFrom(iso: string): Date {
  const [year, month, date] = iso.split("-").map(Number) as [number, number, number];
  return new Date(year, month - 1, date);
}
const plusDays = (from: number, days: number) => {
  const day = new Date(from);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + days);
};

/** What a new routine starts from. */
export const newPlan = (now = Date.now()): Plan => ({
  repeat: "day",
  hour: 9,
  minute: 0,
  days: [1],
  date: 1,
  hours: 3,
  minutes: 30,
  onClock: false,
  day: isoDay(plusDays(now, 1)),
  expression: "0 9 * * 1",
});

/** A stored schedule as choices. A cron that says something they can is drawn as them; any other keeps its expression. */
export function planOf(raw: string, now = Date.now()): Plan {
  const plan = newPlan(now);
  const stored = read(raw);
  switch (stored?.kind) {
    case "interval":
      return stored.minutes % 60 === 0 ? { ...plan, repeat: "hours", hours: stored.minutes / 60 } : { ...plan, repeat: "minutes", minutes: stored.minutes };
    case "daily":
      return { ...plan, hour: stored.hour, minute: stored.minute, ...repeatOf(stored.days, plan.days) };
    case "once": {
      const at = new Date(stored.at);
      return { ...plan, repeat: "once", hour: at.getHours(), minute: at.getMinutes(), day: isoDay(at) };
    }
    case "cron":
      return { ...plan, repeat: "cron", expression: stored.expression, ...drawn(stored.expression, plan.days) };
    default:
      return { ...plan, repeat: "cron", expression: "" };
  }
}

function read(raw: string): Stored | null {
  try {
    const { kind, minutes, hour, minute = 0, days, expression, at } = JSON.parse(raw) as Record<string, unknown>;
    if (kind === "interval" && typeof minutes === "number" && minutes >= 1) return { kind, minutes };
    if (kind === "daily" && typeof hour === "number" && typeof minute === "number")
      return { kind, hour, minute, days: Array.isArray(days) ? days.filter((day): day is number => typeof day === "number") : [] };
    if (kind === "cron" && typeof expression === "string") return { kind, expression };
    if (kind === "once" && typeof at === "number") return { kind, at };
  } catch {
    // Not one of ours: it is written again from the start.
  }
  return null;
}

function repeatOf(chosen: readonly number[], otherwise: number[]): Pick<Plan, "repeat" | "days"> {
  const days = [...new Set(chosen)].sort((a, b) => a - b);
  if (days.length === 0 || days.length === 7) return { repeat: "day", days: otherwise };
  return { repeat: days.join() === WEEKDAYS.join() ? "weekdays" : "days", days };
}

const isNumber = (field: string) => /^\d+$/.test(field);

/** How many a field counts by (`*` is one), when it starts over evenly: every 7th hour of the day leaves a short gap at midnight, so it is not "every 7 hours". */
function stepOf(field: string, of: number): number | null {
  const step = field === "*" ? 1 : Number(/^\*\/(\d+)$/.exec(field)?.[1] ?? 0);
  return step > 0 && of % step === 0 ? step : null;
}

function drawn(expression: string, days: number[]): Partial<Plan> | null {
  const spec = parseCron(expression);
  const [minute, hour, date, month, weekday] = expression.trim().split(/\s+/) as [string, string, string, string, string];
  if (!spec || month !== "*") return null;
  const everyDay = date === "*" && weekday === "*";
  if (everyDay && hour === "*" && !isNumber(minute)) {
    const minutes = stepOf(minute, 60);
    return minutes ? { repeat: "minutes", minutes, onClock: true } : null;
  }
  if (!isNumber(minute)) return null;
  if (everyDay && !isNumber(hour)) {
    const hours = stepOf(hour, 24);
    return hours ? { repeat: "hours", hours, minute: Number(minute), onClock: true } : null;
  }
  if (!isNumber(hour)) return null;
  const at = { hour: Number(hour), minute: Number(minute) };
  if (date === "*") return { ...at, ...repeatOf(everyDay ? [] : spec.dow, days) };
  return weekday === "*" && isNumber(date) ? { ...at, repeat: "month", date: Number(date) } : null;
}

function store(plan: Plan): Stored {
  const { repeat, hour, minute, days, date, hours, minutes, onClock, day, expression } = plan;
  switch (repeat) {
    case "day":
      return { kind: "daily", hour, minute, days: [] };
    case "weekdays":
      return { kind: "daily", hour, minute, days: WEEKDAYS };
    case "days":
      return { kind: "daily", hour, minute, days };
    case "month":
      return { kind: "cron", expression: `${minute} ${hour} ${date} * *` };
    case "hours":
      return onClock && 24 % hours === 0 ? { kind: "cron", expression: `${minute} */${hours} * * *` } : { kind: "interval", minutes: hours * 60 };
    case "minutes":
      return onClock && 60 % minutes === 0 ? { kind: "cron", expression: `*/${minutes} * * * *` } : { kind: "interval", minutes };
    case "once":
      return { kind: "once", at: new Date(dayFrom(day).setHours(hour, minute)).getTime() };
    case "cron":
      return { kind: "cron", expression: expression.trim() };
  }
}

export const storedPlan = (plan: Plan): string => JSON.stringify(store(plan));

/** What keeps it from being a schedule, if anything does. */
export function planProblem(plan: Plan, now = Date.now()): string | null {
  if (plan.repeat === "days" && plan.days.length === 0) return "Pick a day";
  if (plan.repeat === "hours" && plan.hours < 1) return "Say how many hours";
  if (plan.repeat === "minutes" && plan.minutes < 1) return "Say how many minutes";
  if (plan.repeat === "once" && nextOf(plan, now) === null) return "That time has passed";
  if (plan.repeat !== "cron") return null;
  if (!parseCron(plan.expression)) return "Write it as cron: minute, hour, day, month and weekday";
  return nextOf(plan, now) === null ? "No day is like that" : null;
}

/** When it runs next, or null when it never will. */
export function nextOf(plan: Plan, from = Date.now()): number | null {
  const stored = store(plan);
  if (stored.kind === "interval") return from + stored.minutes * 60_000;
  if (stored.kind === "once") return stored.at > from ? stored.at : null;
  if (stored.kind === "cron") {
    const spec = parseCron(stored.expression);
    return spec && nextCron(spec, from);
  }
  for (let ahead = 0; ahead < 8; ahead++) {
    const at = plusDays(from, ahead);
    at.setHours(stored.hour, stored.minute);
    if (at.getTime() > from && (stored.days.length === 0 || stored.days.includes(at.getDay()))) return at.getTime();
  }
  return null;
}

const listed = (words: string[]) => (words.length < 2 ? words.join() : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

function daysSaid(days: readonly number[]): string {
  if (days.length === 0 || days.length === 7) return "Every day";
  if (days.join() === WEEKDAYS.join()) return "Weekdays";
  if (days.join() === "0,6") return "Weekends";
  // The week starts on Monday.
  const inOrder = days.toSorted((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((day) => DAY_NAMES[day]!);
  return listed(inOrder.length < 3 ? inOrder.map((name) => `${name}s`) : inOrder.map((name) => name.slice(0, 3)));
}

function ordinal(n: number): string {
  const teen = n % 100 > 10 && n % 100 < 14;
  return `${n}${(!teen && ["th", "st", "nd", "rd"][n % 10]) || "th"}`;
}

const everySaid = (count: number, unit: string) => (count === 1 ? `Every ${unit}` : `Every ${count} ${unit}s`);

/** Whether it runs at times its machine's clock says. A count has none, and a day chosen once was chosen by this window's. */
export const followsClock = ({ repeat }: Plan): boolean => repeat !== "once" && repeat !== "hours" && repeat !== "minutes";

/** A schedule in plain words. */
export function planSaid(plan: Plan, now = Date.now()): string {
  const at = clockOf(plan.hour, plan.minute);
  switch (plan.repeat) {
    case "day":
      return `Every day at ${at}`;
    case "weekdays":
      return `Weekdays at ${at}`;
    case "days":
      return `${daysSaid(plan.days)} at ${at}`;
    case "month":
      return `The ${ordinal(plan.date)} of every month at ${at}`;
    case "hours":
      return everySaid(plan.hours, "hour");
    case "minutes":
      return everySaid(plan.minutes, "minute");
    case "once":
      return `Once, ${dateOf(dayFrom(plan.day), now)} at ${at}`;
    case "cron":
      return cronSaid(plan.expression);
  }
}

/** A few times a day read as well as one; anything longer says its cron. */
function cronSaid(expression: string): string {
  const spec = parseCron(expression);
  const [minute, , date, month] = expression.trim().split(/\s+/);
  if (spec && isNumber(minute!) && date === "*" && month === "*" && spec.hour.length < 4)
    return `${daysSaid(spec.dow)} at ${listed(spec.hour.map((hour) => clockOf(hour, spec.minute[0]!)))}`;
  return expression ? `Cron ${expression}` : "No schedule";
}
