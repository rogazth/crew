// PROTOTYPE, throwaway. Values: every control names one, and one place reads and writes them.
// A key is "p.x" (PREF), "w.x" (the workspace), "rule.i", or a field of the routine or service that is open. Surfaces add their own to back and OPTS.
const PREF = {
  login: true,
  links: true,
  old: false,
  needs: true,
  ends: true,
  trouble: false,
  sound: true,
  volume: 60,
  dock: true,
  size: "Default",
  engine: "Google",
  perm: "Ask first",
  mail: true,
  cal: true,
  maps: true,
};
/* Keys with their own getter and setter */
const back = {};
const val = (k) => {
  const [a, b] = k.split(".");
  return back[k]
    ? back[k][0]()
    : a === "p"
      ? PREF[b]
      : a === "w"
        ? home()[b]
        : a === "rule"
          ? home().rules[b]
          : chosen()?.[b];
};
const setVal = (k, v) => {
  const [a, b] = k.split(".");
  if (back[k]) back[k][1](v);
  else if (a === "p") PREF[b] = v;
  else if (a === "w") home()[b] = v;
  else if (a === "rule") home().rules[b] = v;
  else {
    const x = chosen();
    if (x) x[b] = v;
  }
};
const plain = (...l) => l.map((v) => [v, v]);
/* The choices of each select and segmented control */
const OPTS = {};
Object.assign(RIGHT, { sel: 1 });
Object.assign(POPS, {
  sel: () =>
    `<div class="scroll">${OPTS[U.of]()
      .map(
        ([v, n, i]) =>
          mi(`data-set="${U.of}" data-v="${esc(v)}"`, i, n, { on: v === val(U.of) }),
      )
      .join("")}</div>`,
});
