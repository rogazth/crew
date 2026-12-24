import { type ReactNode, useEffect } from "react";
import { type Layout, LAYOUTS, setBar, setLayout, setTheme, type Theme, THEMES, toggleBar, useShell } from "./store";

/** Tool chrome to review the shells. It is not part of the app: nothing in the shell imports it. */

const names: Record<Layout, string> = { inset: "Inset", flat: "Flat", floating: "Floating", island: "Island" };
const themeNames: Record<Theme, string> = { light: "Claro", dark: "Oscuro", system: "Sistema" };

export function Picker() {
  const { bar, layout, theme } = useShell((s) => s);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      if (e.target instanceof Element && e.target.closest("input, textarea, [contenteditable], [role=menu], [role=dialog]")) return;
      const picked = LAYOUTS[Number(e.key) - 1];
      if (picked) setLayout(picked);
      else if (e.key === ".") toggleBar();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!bar) return null;
  return (
    <div className="picker" role="toolbar" aria-label="Selector de diseño" lang="es">
      <div className="picker-group" role="group" aria-label="Diseño">
        {LAYOUTS.map((name, i) => (
          <button key={name} type="button" className="picker-layout" aria-pressed={name === layout} aria-keyshortcuts={String(i + 1)} onClick={() => setLayout(name)}>
            <Diagram of={name} />
            {names[name]}
            <kbd>{i + 1}</kbd>
          </button>
        ))}
      </div>
      <div className="picker-group" role="group" aria-label="Tema">
        <span className="picker-label">Tema</span>
        {THEMES.map((name) => (
          <button key={name} type="button" aria-pressed={name === theme} onClick={() => setTheme(name)}>
            {themeNames[name]}
          </button>
        ))}
      </div>
      <div className="picker-group">
        <button type="button" aria-keyshortcuts="." onClick={() => setBar(false)}>
          Ocultar <kbd>.</kbd>
        </button>
        <a href="/">Taller</a>
      </div>
    </div>
  );
}

/** Filled is a sheet above the page; a line is a change of plane without one. */
const diagrams: Record<Layout, ReactNode> = {
  inset: <><rect x="8" y="2" width="11" height="13" rx="2" /><rect x="20.5" y="2" width="6" height="13" rx="2" /></>,
  flat: <><path d="M7.5 0v17M20.5 0v17M7.5 4.5h19.5" className="picker-line" /></>,
  floating: <><rect x="1.5" y="2" width="6" height="13" rx="2" /><rect x="20.5" y="2" width="6" height="13" rx="2" /></>,
  island: <><rect x="1.5" y="2" width="6" height="13" rx="2" className="picker-sunken" /><rect x="20.5" y="2" width="6" height="13" rx="2" className="picker-sunken" /></>,
};

function Diagram({ of }: { of: Layout }) {
  return (
    <svg width={28} height={17} viewBox="0 0 28 17" aria-hidden>
      {diagrams[of]}
    </svg>
  );
}
