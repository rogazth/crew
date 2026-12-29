/** What a clock reads at a moment, as a date whose UTC parts say it: so a day is a day on any of them, whatever their zone does to it. */
function wallOf(at: number, timeZone?: string): Date {
  const parts = timeZone ? partsIn(timeZone, at) : null;
  if (parts) return new Date(Date.UTC(parts.year!, parts.month! - 1, parts.day, parts.hour, parts.minute));
  const day = new Date(at);
  return new Date(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate(), day.getHours(), day.getMinutes()));
}

function partsIn(timeZone: string, at: number): Record<string, number> | null {
  try {
    const clock = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
    return Object.fromEntries(clock.formatToParts(at).map(({ type, value }) => [type, Number(value)]));
  } catch {
    // A zone this computer does not know: it is read by its own clock.
    return null;
  }
}

/** What is said beside a time of a zone whose clock is not this one's: "Santiago time". Null when they read the same now, or it is not known. */
export function zoneSaid(timeZone: string | undefined, now = Date.now()): string | null {
  if (!timeZone || wallOf(now, timeZone).getTime() === wallOf(now).getTime()) return null;
  return `${timeZone.split("/").at(-1)!.replace(/_/g, " ")} time`;
}

const WEEKDAY = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long" });
const DATE = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
const DATE_YEAR = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });

const dateIn = (day: Date, today: Date) => (day.getUTCFullYear() === today.getUTCFullYear() ? DATE : DATE_YEAR).format(day);

function nameIn(day: Date, today: Date): string {
  const away = Math.floor(day.getTime() / 86_400_000) - Math.floor(today.getTime() / 86_400_000);
  if (Math.abs(away) < 2) return away === 0 ? "Today" : away === 1 ? "Tomorrow" : "Yesterday";
  return Math.abs(away) < 7 ? WEEKDAY.format(day) : dateIn(day, today);
}

/** "8:00 am", always with its minutes. */
export const clockOf = (hour: number, minute: number): string => `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "am" : "pm"}`;

export function timeOfDay(at: number, timeZone?: string): string {
  const wall = wallOf(at, timeZone);
  return clockOf(wall.getUTCHours(), wall.getUTCMinutes());
}

/** A time as a person writes one: "8", "8:05 pm", "20:15". */
export function readClock(text: string): { hour: number; minute: number } | null {
  const [, hours, minutes = "0", half] = /^\s*(\d{1,2})(?:[:.](\d{2}))?\s*([ap])?\.?(?:m\.?)?\s*$/i.exec(text) ?? [];
  if (hours === undefined) return null;
  const [hour, minute] = [Number(hours), Number(minutes)];
  if (minute > 59 || (half ? hour < 1 || hour > 12 : hour > 23)) return null;
  return { hour: half ? (hour % 12) + (half.toLowerCase() === "p" ? 12 : 0) : hour, minute };
}

/** "Dec 28", or "Dec 28, 2027" in another year. */
export const dateOf = (day: Date, now = Date.now()): string => dateIn(wallOf(day.getTime()), wallOf(now));

/** "Today", "Yesterday", "Tomorrow", "Tuesday", "Mar 3", "Mar 3, 2025": a day by how near it is, on either side of `now`. */
export const dayName = (at: number, now = Date.now(), timeZone?: string): string => nameIn(wallOf(at, timeZone), wallOf(now, timeZone));

/** "Today at 8:00 am", "Friday at 8:00 am", "Dec 28 at 8:00 am": by this clock, or by a zone's. */
export const momentOf = (at: number, now = Date.now(), timeZone?: string): string => `${dayName(at, now, timeZone)} at ${timeOfDay(at, timeZone)}`;

/** "9 s", "3 min 12 s", "1 h 4 min": how long, in the room of a column. */
export function shortTime(ms: number): string {
  const total = Math.max(1, Math.floor(ms / 1000));
  if (total < 60) return `${total} s`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes < 60) return seconds ? `${minutes} min ${seconds} s` : `${minutes} min`;
  const rest = minutes % 60;
  return rest ? `${Math.floor(minutes / 60)} h ${rest} min` : `${Math.floor(minutes / 60)} h`;
}

/** "0.8 s", "4.2 s", and from ten on as `shortTime`: how long a step took, where most are over at once. */
export const stepTime = (ms: number): string => (ms < 9950 ? `${(Math.max(ms, 100) / 1000).toFixed(1)} s` : shortTime(ms));

/** "2 minutes", "1 hour 30 seconds", "0.5 seconds": a length of time in full, with nothing rounded away. */
export function timeInWords(ms: number): string {
  const units = [["hour", Math.floor(ms / 3_600_000)], ["minute", Math.floor(ms / 60_000) % 60], ["second", (ms % 60_000) / 1000]] as const; // prettier-ignore
  const said = units.flatMap(([unit, count]) => (count > 0 ? [`${count} ${unit}${count === 1 ? "" : "s"}`] : []));
  return said.join(" ") || "0 seconds";
}

/** Compact elapsed label: 2h 19m, 4m, now. */
export function elapsed(since: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - since) / 60_000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours < 24) return rest ? `${hours}h ${rest}m` : `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

/** How far off a moment is, as a list column says it: "in 12m", "in 3h", "in 2d", or "due". */
export function until(at: number, now = Date.now()): string {
  const minutes = Math.floor((at - now) / 60_000);
  if (minutes < 1) return "due";
  if (minutes < 60) return `in ${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `in ${hours}h`;
  return `in ${Math.floor(hours / 24)}d`;
}

/** How long ago, to one unit as a list column says it: "now", "12m ago", "8h ago", "3d ago". */
export function ago(at: number, now = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}
