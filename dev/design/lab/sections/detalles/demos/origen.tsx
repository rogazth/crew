import { Archive, Copy, MoreHorizontal, Paperclip, Pencil, Share2, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { MODELS, ProviderMark } from "../../../scene/data";
import { MenuStill, type MenuEntry } from "../../../scene/kit";
import { Bar, Flip, Half, Pair, Piece, useMechanism, useMotion, type Bench } from "../bench";

const MORE: MenuEntry[] = [{ label: "Rename", icon: Pencil }, { label: "Copy link", icon: Copy }, { label: "Archive", icon: Archive }, "-", { label: "Delete", icon: Trash2, danger: true }];
const PICK = MODELS.slice(0, 5) as MenuEntry[];
const SMALL = 0.9;

function Side({ good, slow, move, mech }: { good: boolean; slow: boolean; move: boolean; mech: boolean }) {
  const [open, setOpen] = useState<"more" | "model" | null>(null);
  const room = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => { if (!(e.target as Element).closest("[data-menu]") || !room.current!.contains(e.target as Node)) setOpen(null); };
    addEventListener("pointerdown", out);
    return () => removeEventListener("pointerdown", out);
  }, [open]);
  const menu = (id: "more" | "model", items: MenuEntry[], width: number, at: React.CSSProperties, from: string) => (
    <div className="d-pop" data-menu data-open={open === id} inert={open !== id} onClick={() => setOpen(null)} style={{ ...at, "--o": good ? from : "50% 50%", "--t": `${move ? (slow ? 1400 : 180) : 0}ms`, "--e": "cubic-bezier(.22,1,.36,1)" } as React.CSSProperties}>
      <MenuStill items={items} width={width} active={id === "model" ? 1 : -1} />
      {mech && open === id && <Origin at={good ? from : "50% 50%"} />}
    </div>
  );
  return (
    <Half label={good ? "Nace de su botón" : "Nace de su centro"} good={good} height={330} out={good ? "Origen: la esquina que toca el botón" : "Origen: el centro del menú"}>
      <Piece>
        <div ref={room} className="d-shell" onKeyDown={(e) => { if (e.key === "Escape") setOpen(null); }}>
          <div className="cw-tabs"><span className="cw-tab" data-on><ProviderMark of="claude" /><b>Winter menu page</b></span><span className="cw-grow" /><button type="button" className="k-ibtn" aria-label="Share" inert><Share2 /></button><button type="button" data-menu className="k-ibtn" aria-label="More" aria-expanded={open === "more"} onClick={() => setOpen(open === "more" ? null : "more")}><MoreHorizontal /></button></div>
          <div className="d-dock">
            <div className="cw-composer"><span className="d-hint">Write to Claude</span><div className="cw-bar"><button type="button" className="k-ibtn" aria-label="Attach" inert><Paperclip /></button><button type="button" data-menu className="cw-chip" aria-expanded={open === "model"} onClick={() => setOpen(open === "model" ? null : "model")}><ProviderMark of="claude" />Opus 5.6</button></div></div>
          </div>
          {menu("more", MORE, 170, { top: 42, right: 8 }, "100% 0%")}
          {menu("model", PICK, 190, { bottom: 54, left: 46 }, "0% 100%")}
        </div>
      </Piece>
    </Half>
  );
}

/** Where the menu starts, its size there, and the way each corner travels. */
function Origin({ at }: { at: string }) {
  const [x, y] = at.split(" ").map((n) => parseFloat(n)) as [number, number];
  const small = (v: number, o: number) => o + (v - o) * SMALL;
  const corners = [[0, 0], [100, 0], [100, 100], [0, 100]] as const;
  return (
    <span className="d-from" aria-hidden>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none">
        <polygon points={corners.map(([a, b]) => `${small(a, x)},${small(b, y)}`).join(" ")} />
        {corners.map(([a, b]) => <path key={`${a}${b}`} d={`M${x} ${y}L${a} ${b}`} />)}
      </svg>
      <i style={{ left: `${x}%`, top: `${y}%` }} />
    </span>
  );
}

function Demo() {
  const [mech, toggle] = useMechanism();
  const [move, gate] = useMotion();
  const [slow, setSlow] = useState(false);
  return (
    <>
      <Bar text="Abre los dos menús de cada ventana: el de los tres puntos y el del modelo.">{gate}<Flip on={slow} set={setSlow}>Cámara lenta</Flip>{toggle}</Bar>
      <Pair><Side good={false} slow={slow} move={move} mech={mech} /><Side good slow={slow} move={move} mech={mech} /></Pair>
    </>
  );
}

export const origen: Bench = {
  id: "origen",
  group: "Movimiento",
  name: "De dónde nace",
  title: "Un menú que sale de su botón",
  why: "Cuando el menú crece desde su propio centro, aparece como un objeto nuevo y hay que buscar de qué botón es. Cuando crece desde la esquina que toca el botón, el movimiento mismo responde esa pregunta. Se nota más en cámara lenta, pero a velocidad normal también guía la vista hacia la primera opción.",
  number: ["0,9 o más", "es el tamaño con que empieza. Desde cero parece un truco; desde 0,9 parece que ya estaba ahí."],
  proof: [{ kind: "Oficio", says: "Escalar desde el botón, y nunca desde cero.", links: [["Emil Kowalski", "https://emilkowal.ski/ui/7-practical-animation-tips"]] }],
  crew: ["Sí", "Base UI entrega el punto exacto en la variable `--transform-origin`, también cuando el menú se da vuelta por falta de espacio. Un diálogo es la excepción: no tiene botón del que salir, así que crece desde su centro."],
  Demo,
};
