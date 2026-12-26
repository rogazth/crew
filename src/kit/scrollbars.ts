import "./scrollbars.css";

/** Says on the page whether the system's scrollbars take room, as on Linux, on Windows and on a Mac with a mouse, which can be plugged in at any time. */
export function startScrollbars() {
  const probe = document.createElement("div");
  probe.className = "scrollbar-probe";
  const inside = probe.appendChild(document.createElement("div"));
  document.body.append(probe);
  // Its size changes when the bar beside it comes or goes.
  new ResizeObserver(() => document.documentElement.toggleAttribute("data-bars", probe.clientWidth < probe.offsetWidth)).observe(inside);
}
