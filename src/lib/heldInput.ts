// What is typed into a terminal before its process is up. Its machine may take
// a while to have a folder for it, and a key that went nowhere would leave the
// end of a command to run without its beginning: all of it waits, and goes in
// order, or none of it does.

/** One start of the process: only the latest one counts. */
export type Starting = {
  /** It is up: `first` goes ahead of what was typed meanwhile. */
  up: (first?: string) => void;
  /** It never will be: what was typed for it is forgotten. */
  failed: () => void;
};

export function heldInput(send: (data: string) => void) {
  let held: string[] | null = null;
  let running = false;
  let latest = 0;
  return {
    starting(): Starting {
      const mine = ++latest;
      running = false;
      held = [];
      return {
        up(first = "") {
          if (mine !== latest || !held) return;
          const all = first + held.join("");
          held = null;
          running = true;
          if (all) send(all);
        },
        failed() {
          if (mine === latest) held = null;
        },
      };
    },
    type(data: string) {
      if (running) send(data);
      else held?.push(data);
    },
    /** The process ended: nothing reads it until another one starts. */
    ended() {
      latest++;
      running = false;
      held = null;
    },
  };
}
