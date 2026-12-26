import { useState } from "react";
import { DateField } from "../../kit/DateField";
import { Field } from "../../kit/Field";
import { Select } from "../../kit/Select";
import { TimeField } from "../../kit/TimeField";
import { DAY_NAMES, followsClock, planProblem, type Plan, type Repeat } from "../../lib/schedule";

const REPEATS: readonly { value: Repeat; label: string }[] = [
  { value: "day", label: "Every day" },
  { value: "weekdays", label: "Weekdays" },
  { value: "days", label: "Chosen days" },
  { value: "month", label: "Every month" },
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
  const { repeat } = plan;
  const problem = touched ? planProblem(plan) : null;
  return (
    <>
      <Select label="Repeats" className="min-w-40 flex-1" options={REPEATS} value={repeat} disabled={locked} onChange={(next) => change({ repeat: next })} />
      {repeat === "month" && <Select label="Day" className="min-w-24 flex-1" options={DATES} value={String(plan.date)} disabled={locked} onChange={(date) => change({ date: Number(date) })} />}
      {repeat === "once" && <DateField label="Day" className="min-w-28 flex-1" value={plan.day} disabled={locked} onChange={(day) => change({ day })} />}
      {(repeat === "hours" || repeat === "minutes") && (
        <span className="flex min-w-24 flex-1 items-center gap-2">
          <Field
            aria-label={repeat === "hours" ? "Hours" : "Minutes"}
            inputMode="numeric"
            maxLength={3}
            className="w-16"
            readOnly={locked}
            value={plan[repeat] || ""}
            onChange={(event) => change({ [repeat]: Number(event.target.value.replace(/\D/g, "")) })}
          />
          {plan[repeat] === 1 ? repeat.slice(0, -1) : repeat}
        </span>
      )}
      {repeat === "cron" && (
        <Field aria-label="Cron" placeholder="0 9 * * 1" className="min-w-32 flex-1 font-mono text-label" readOnly={locked} value={plan.expression} onChange={(event) => change({ expression: event.target.value })} />
      )}
      {["day", "weekdays", "days", "month", "once"].includes(repeat) && (
        <span className="flex min-w-28 flex-1 items-center gap-2">
          at
          <TimeField label="Time" className="flex-1" hour={plan.hour} minute={plan.minute} disabled={locked} onChange={change} />
        </span>
      )}
      {zone && followsClock(plan) && <span className="flex-none text-t3">{zone}</span>}
      {repeat === "days" && <Days days={plan.days} locked={locked} onChange={(days) => change({ days })} />}
      {problem && (
        <p role="alert" className="basis-full text-small text-bad">
          {problem}
        </p>
      )}
    </>
  );
}

function Days({ days, locked, onChange }: { days: number[]; locked: boolean; onChange: (days: number[]) => void }) {
  return (
    <div role="group" aria-label="Days" className="grid basis-full grid-cols-7 gap-1.5">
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
