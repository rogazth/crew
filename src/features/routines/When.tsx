import { useState } from "react";
import { DateField } from "../../kit/DateField";
import { Field } from "../../kit/Field";
import { Select } from "../../kit/Select";
import { TimeField } from "../../kit/TimeField";
import { DAY_NAMES, followsClock, planProblem, type Plan, type Repeat } from "../../lib/schedule";

/** Every hour is said as one, and not as every few of one. */
type Choice = Repeat | "hour";
const REPEATS: readonly { value: Choice; label: string }[] = [
  { value: "day", label: "Every day" },
  { value: "weekdays", label: "Weekdays" },
  { value: "days", label: "Chosen days" },
  { value: "month", label: "Every month" },
  { value: "hour", label: "Every hour" },
  { value: "hours", label: "Every few hours" },
  { value: "minutes", label: "Every few minutes" },
  { value: "once", label: "Once" },
  { value: "cron", label: "Cron" },
];
const DATES = Array.from({ length: 31 }, (_, at) => ({ value: String(at + 1), label: `Day ${at + 1}` }));
/** The week starts on Monday. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];

type WhenProps = { plan: Plan; /** Said beside its times, when they are by another clock than this one. */ zone: string | null; locked: boolean; onChange: (plan: Plan) => void };

/** When it runs: how often, and whatever that still leaves to say. */
export function When({ plan, zone, locked, onChange }: WhenProps) {
  // What is wrong is said once something was changed here, not of what was already there.
  const [touched, setTouched] = useState(false);
  const change = (to: Partial<Plan>) => {
    setTouched(true);
    onChange({ ...plan, ...to });
  };
  /** The count being typed: a 1 may be the start of a 12, and its field stays. */
  const [typed, setTyped] = useState<number | null>(null);
  const { repeat } = plan;
  const choice: Choice = repeat === "hours" && plan.hours === 1 && typed !== 1 ? "hour" : repeat;
  const choose = (next: Choice) => {
    setTyped(null);
    if (next === "hour") change({ repeat: "hours", hours: 1 });
    else change({ repeat: next, ...(next === "hours" && plan.hours === 1 && { hours: 3 }) });
  };
  const problem = touched ? planProblem(plan) : null;
  return (
    <div className="grid basis-full grid-cols-[minmax(0,1fr)] gap-x-5 gap-y-2 @min-[560px]:grid-cols-[repeat(2,minmax(0,1fr))]">
      <Select label="Repeats" options={REPEATS} value={choice} disabled={locked} onChange={choose} />
      <div className="flex min-w-0 items-center gap-2 empty:hidden">
        {repeat === "month" && <Select label="Day" className="flex-1" options={DATES} value={String(plan.date)} disabled={locked} onChange={(date) => change({ date: Number(date) })} />}
        {repeat === "once" && <DateField label="Day" className="flex-1" value={plan.day} disabled={locked} onChange={(day) => change({ day })} />}
        {(repeat === "minutes" || choice === "hours") && (
          <>
            <Field
              aria-label={repeat === "hours" ? "Hours" : "Minutes"}
              inputMode="numeric"
              maxLength={3}
              className="w-16"
              readOnly={locked}
              value={plan[repeat as "hours" | "minutes"] || ""}
              onChange={(event) => {
                const count = Number(event.target.value.replace(/\D/g, ""));
                setTyped(count);
                change({ [repeat]: count });
              }}
            />
            {plan[repeat as "hours" | "minutes"] === 1 ? repeat.slice(0, -1) : repeat}
          </>
        )}
        {repeat === "cron" && (
          <Field aria-label="Cron" placeholder="Minute, hour, day, month and weekday" className="flex-1 font-mono text-label" readOnly={locked} value={plan.expression} onChange={(event) => change({ expression: event.target.value })} />
        )}
        {["day", "weekdays", "days", "month", "once"].includes(repeat) && (
          // Its word is inside, so the field starts where the ones over it do.
          <span className="relative flex min-w-0 flex-1">
            <span aria-hidden className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-t3">
              at
            </span>
            <TimeField label="Time" className="flex-1 pl-7.5" hour={plan.hour} minute={plan.minute} disabled={locked} onChange={change} />
          </span>
        )}
        {zone && followsClock(plan) && <span className="flex-none text-t3">{zone}</span>}
      </div>
      {repeat === "days" && <Days days={plan.days} locked={locked} onChange={(days) => change({ days })} />}
      {problem && (
        <p role="alert" className="col-span-full text-small text-bad">
          {problem}
        </p>
      )}
    </div>
  );
}

function Days({ days, locked, onChange }: { days: number[]; locked: boolean; onChange: (days: number[]) => void }) {
  return (
    <div role="group" aria-label="Days" className="col-span-full grid grid-cols-7 gap-1.5">
      {WEEK.map((day) => {
        const on = days.includes(day);
        return (
          <button
            key={day}
            type="button"
            aria-pressed={on}
            aria-label={DAY_NAMES[day]}
            disabled={locked}
            className={`h-8 rounded-r2 font-medium transition-colors duration-120 disabled:opacity-60 ${on ? "bg-ink text-onink" : "bg-card text-t2 shadow-lift hover:text-t1"}`}
            onClick={() => onChange(on ? days.filter((held) => held !== day) : [...days, day].sort((a, b) => a - b))}
          >
            {DAY_NAMES[day]!.slice(0, 2)}
          </button>
        );
      })}
    </div>
  );
}
