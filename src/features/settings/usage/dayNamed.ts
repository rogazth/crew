import { dateOf } from "../../../lib/time";

export const dayNamed = (days: readonly number[], at: number) => (at === days.length - 1 ? "Today" : dateOf(new Date(days[at]!)));
