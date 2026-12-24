import { Copy, Pencil, Pin, Trash2 } from "lucide-react";
import { useState } from "react";
import { useLabTheme } from "../../../store";
import type { Theme } from "../../../types";
import { Range, ThemeSeg } from "../../../ui/ui";
import { Bar, Flip, Half, Pair, Piece, useMechanism, type Bench } from "../bench";

const ROWS = [["Rename", Pencil], ["Pin", Pin], ["Copy link", Copy], ["Delete", Trash2]] as const;
type Layer = "filo" | "contacto" | "cercana" | "ambiente";
const NAMES: Record<Layer, string> = { filo: "Filo", contacto: "Contacto", cercana: "Cercana", ambiente: "Ambiente" };
const r = (n: number) => Math.round(n * 10) / 10;
/** One light from above: the higher the thing, the further its shadow falls and the softer it gets. The edge does not change. */
const layers = (h: number, dark: boolean): Record<Layer, string> => dark
  ? { filo: "0 0 0 1px rgb(255 255 255 / .14), inset 0 1px 0 rgb(255 255 255 / .05)", contacto: "0 1px 2px rgb(0 0 0 / .4)", cercana: `0 ${r(h / 4)}px ${r(h / 2)}px ${r(-h / 8)}px rgb(0 0 0 / .4)`, ambiente: `0 ${h}px ${h * 2}px ${r(-h / 3)}px rgb(0 0 0 / .6)` }
  : { filo: "0 0 0 1px rgb(0 0 0 / .07)", contacto: "0 1px 1.5px rgb(0 0 0 / .07)", cercana: `0 ${r(h / 4)}px ${r(h / 2)}px ${r(-h / 8)}px rgb(0 0 0 / .09)`, ambiente: `0 ${h}px ${h * 2}px ${r(-h / 3)}px rgb(0 0 0 / .17)` };

const Popup = ({ shadow, border }: { shadow: string; border: string }) => (
  <div className="k-menu" style={{ width: 200, boxShadow: shadow, border }}>
    {ROWS.map(([label, Icon], i) => <div key={label} className="k-item" data-highlighted={i === 1 ? "" : undefined} data-danger={i === 3 || undefined}><Icon /><span>{label}</span></div>)}
  </div>
);
function Side({ theme, shadow, border, lens }: { theme: Theme; shadow: string; border: string; lens: boolean }) {
  return (
    <Piece theme={theme} style={{ background: "var(--bg)" }}>
      <div className="d-shade">
        <div className="d-lines" aria-hidden><p>The new prices are on the page, with the photos you sent this morning.</p><p>The cardamom bun went up to 4.20 and the mulled apple to 5.00. I left the photo of the buns on top, it is the one people click.</p><p>Do you want me to tell the suppliers?</p></div>
        <Popup shadow={shadow} border={border} />
        {lens && <div className="d-lens" aria-hidden><div><Popup shadow={shadow} border={border} /></div></div>}
      </div>
    </Piece>
  );
}

function Demo() {
  const lab = useLabTheme();
  const [own, setOwn] = useState<Theme | null>(null);
  const theme = own ?? lab;
  const dark = theme === "dark";
  const [h, setH] = useState(16);
  const [on, setOn] = useState<Record<Layer, boolean>>({ filo: true, contacto: true, cercana: true, ambiente: true });
  const [lens, setLens] = useState(true);
  const [mech, toggle] = useMechanism();
  const all = layers(h, dark);
  const shadow = (Object.keys(all) as Layer[]).filter((k) => on[k]).map((k) => all[k]).join(", ") || "none";
  const one = dark ? `0 0 ${h * 2 + 8}px rgb(0 0 0 / .9)` : `0 0 ${h * 2 + 8}px rgb(0 0 0 / .3)`;
  return (
    <>
      <Bar text="Cambia entre claro y oscuro y compara el borde. Luego apaga capas una por una con “Ver el mecanismo”.">
        <div className="d-knobs" data-one><Range label="Altura" value={h} min={4} max={32} onChange={setH} /></div>
        <ThemeSeg value={theme} onChange={setOwn} />
        <Flip on={lens} set={setLens}>Lupa</Flip>
        {toggle}
      </Bar>
      <Pair>
        <Half label={dark ? "Borde gris y una sombra grande" : "Una sombra grande"} height={290} out={mech ? <code>{one}</code> : dark ? "El borde gris encierra el menú en una caja" : "La mancha sale igual hacia todos lados"}><Side theme={theme} shadow={one} border={dark ? "1px solid #5c5c62" : "0"} lens={lens} /></Half>
        <Half label={dark ? "Filo de luz y capas" : "Un filo y tres capas"} good height={290}
          out={mech ? <span className="d-layers">{(Object.keys(all) as Layer[]).map((k) => <label key={k}><input type="checkbox" checked={on[k]} onChange={(e) => setOn({ ...on, [k]: e.target.checked })} />{NAMES[k]}</label>)}</span> : dark ? "Lo separan la superficie más clara y un filo apenas visible" : "La luz viene de arriba y el borde queda nítido"}>
          <Side theme={theme} shadow={shadow} border="0" lens={lens} />
        </Half>
      </Pair>
    </>
  );
}

export const sombras: Bench = {
  id: "sombras",
  group: "Forma",
  name: "Sombras",
  title: "Una sombra creíble son varias",
  why: "Una sola sombra muy difusa sale igual por los cuatro lados, así que se lee como una mancha y el borde del menú se pierde. En la realidad hay una línea oscura donde el objeto toca, otra cercana y una suave más abajo. En oscuro la sombra casi no se ve: ahí separan una superficie más clara y un filo de luz al 14 %, porque un borde gris opaco dibuja una caja encima de todo.",
  number: ["2 capas o más", "con la misma luz. Mientras más alto está algo, más lejos cae su sombra y más se difumina."],
  proof: [
    { kind: "Oficio", says: "Capas con una sola fuente de luz.", links: [["Josh Comeau", "https://www.joshwcomeau.com/css/designing-shadows/"], ["Jakub Krehel", "https://jakub.kr/writing/details-that-make-interfaces-feel-better"]] },
    { kind: "Guía de plataforma", says: "En oscuro, lo que está más arriba es más claro.", links: [["Material", "https://codelabs.developers.google.com/codelabs/design-material-darktheme"]] },
  ],
  crew: ["Sí", "Tres alturas y nada más: hoja, menú y diálogo, guardadas como variables. El filo va a 1 px y no a 0,5, que solo se ve limpio en algunas pantallas. Una sombra no reemplaza el contraste de un control."],
  Demo,
};
