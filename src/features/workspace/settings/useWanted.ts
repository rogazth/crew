import { useState } from "react";

const without = (all: Record<string, boolean>, key: string) => Object.fromEntries(Object.entries(all).filter(([other]) => other !== key));

/** What was turned on or off here, shown as asked for until it is done. */
export function useWanted() {
  const [wanted, setWanted] = useState<Record<string, boolean>>({});
  const during = async <T>(key: string, on: boolean, work: () => Promise<T>): Promise<T> => {
    setWanted((all) => ({ ...all, [key]: on }));
    const done = await work();
    setWanted((all) => without(all, key));
    return done;
  };
  return { wanted, during };
}
