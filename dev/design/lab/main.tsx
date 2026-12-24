import { StrictMode, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Componentes } from "./sections/Componentes";
import { Compare, Gallery, Stage } from "./sections/Direcciones";
import { Inicio } from "./sections/Inicio";
import { Marcas } from "./sections/Marcas";
import { href, setLabTheme, useLabTheme, useRoute } from "./store";
import { ThemeSeg } from "./ui/ui";

/** The rest of the sections: a file in sections/ that exports `section`. */
export interface Section { path: string; name: string; order: number; Page: ComponentType }
const extra = Object.values(import.meta.glob<{ section?: Section }>("./sections/*/index.tsx", { eager: true })).flatMap((m) => (m.section ? [m.section] : []));
const NAV: Section[] = [
  { path: "", name: "Empieza aquí", order: 0, Page: Inicio },
  { path: "direcciones", name: "Estilos", order: 1, Page: Gallery },
  { path: "componentes", name: "Componentes", order: 2, Page: Componentes },
  { path: "marcas", name: "Tus marcas", order: 9, Page: Marcas },
  ...extra,
].sort((a, b) => a.order - b.order);

function Lab() {
  const { parts } = useRoute();
  const theme = useLabTheme();
  const at = parts[0] ?? "";
  const current = NAV.find((s) => s.path === (at === "comparar" ? "direcciones" : at)) ?? NAV[0]!;
  return (
    <div className="lab">
      <nav className="l-nav" aria-label="Secciones">
        <b>Taller</b>
        {NAV.map((s) => <a key={s.path} href={href(s.path)} aria-current={s === current || undefined}>{s.name}</a>)}
        <span className="l-grow" />
        <a href="/shell.html">App shell</a>
        <ThemeSeg value={theme} onChange={setLabTheme} />
      </nav>
      <div className="l-body" key={parts.join("/")}>
        {at === "direcciones" && parts[1] ? <Stage id={parts[1]} /> : at === "comparar" ? <Compare /> : <current.Page />}
      </div>
    </div>
  );
}
// Vite runs this file again when a section changes: one root for all of them.
const el = document.getElementById("root") as HTMLElement & { lab?: Root };
(el.lab ??= createRoot(el)).render(<StrictMode><Lab /></StrictMode>);
