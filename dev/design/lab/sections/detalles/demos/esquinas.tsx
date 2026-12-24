import { useState } from "react";
import { Range, Seg } from "../../../ui/ui";
import { Bar, Half, Pair, Piece, useMechanism, type Bench } from "../bench";
import homer from "../../../../art/homer.jpg";

const REAL = [{ id: "18/6", label: "Composer" }, { id: "12/5", label: "Menú" }, { id: "44/16", label: "Exagerado" }];
const W = 340, H = 200;
const px = (n: number) => `${n.toFixed(1).replace(".0", "").replace(".", ",")} px`;

function Side({ good, r, gap, mech }: { good: boolean; r: number; gap: number; mech: boolean }) {
  const inner = good ? Math.max(0, r - gap) : r;
  // How thick the frame is along the diagonal of the corner.
  const corner = r * (Math.SQRT2 - 1);
  const start = gap * Math.SQRT2 + inner * (Math.SQRT2 - 1);
  const thick = start - corner;
  return (
    <Half label={good ? r >= gap ? `Radio menos hueco: ${r} − ${gap} = ${inner}` : "El hueco es mayor que el radio: esquina recta" : `El mismo radio: ${r} y ${r}`} good={good} bad={!good && Math.abs(thick - gap) > 1.5} height={270} out={`El marco mide ${px(gap)} en los lados y ${px(thick)} en la esquina`}>
      <Piece>
        <div className="d-corner">
          <div style={{ width: W, height: H, borderRadius: r, padding: gap, background: "var(--card)", boxShadow: "var(--sh-pop)" }}>
            <div style={{ height: "100%", borderRadius: inner, background: `url(${homer}) 50% 50% / cover` }} />
          </div>
          {mech && (
            <svg className="d-circles" width={W} height={H} aria-hidden>
              <circle cx={r} cy={r} r={r} />
              <circle data-in cx={gap + inner} cy={gap + inner} r={inner} />
              <circle className="d-dot" cx={r} cy={r} r="3.5" />
              <circle className="d-dot" data-in cx={gap + inner} cy={gap + inner} r="3.5" />
              <path data-bad={Math.abs(thick - gap) > 1.5 || undefined} d={`M${corner * Math.SQRT1_2} ${corner * Math.SQRT1_2}L${start * Math.SQRT1_2} ${start * Math.SQRT1_2}`} />
            </svg>
          )}
        </div>
      </Piece>
    </Half>
  );
}

function Demo() {
  const [mech, toggle] = useMechanism(true);
  const [r, setR] = useState(44);
  const [gap, setGap] = useState(16);
  const real = REAL.find((x) => x.id === `${r}/${gap}`)?.id ?? "";
  return (
    <>
      <Bar text="Mueve el radio y el hueco, y mira el grosor del marco en la esquina.">
        <div className="d-knobs"><Range label="Radio de afuera" value={r} min={0} max={64} unit=" px" onChange={setR} /><Range label="Hueco" value={gap} min={0} max={28} unit=" px" onChange={setGap} /></div>
        <Seg label="Medidas" value={real} options={REAL} onChange={(v) => { const [a, b] = v.split("/").map(Number) as [number, number]; setR(a); setGap(b); }} />
        {toggle}
      </Bar>
      <Pair><Side good={false} r={r} gap={gap} mech={mech} /><Side good r={r} gap={gap} mech={mech} /></Pair>
    </>
  );
}

export const esquinas: Bench = {
  id: "esquinas",
  group: "Forma",
  name: "Esquinas",
  title: "Dos esquinas que comparten centro",
  why: "Una esquina redonda es un cuarto de círculo. Con el mismo radio adentro y afuera, los dos círculos tienen centros distintos y el marco engorda en la curva: siempre un 41 % más que en los lados. Restando el hueco, los dos círculos comparten centro y el marco mide lo mismo en todo el borde. Nadie sabe decir qué estaba mal, pero se ve torpe.",
  number: ["adentro = afuera − hueco", "Si el hueco es más grande que el radio, lo de adentro va con esquina recta y ya no importa: están demasiado lejos para compararse."],
  proof: [{ kind: "Oficio", says: "Es geometría, así que se puede comprobar: el número de abajo sale de las medidas.", links: [["Jakub Krehel", "https://jakub.kr/writing/details-that-make-interfaces-feel-better"]] }],
  crew: ["Sí", "Se escribe una vez como `calc(var(--r) - var(--gap))` y no se vuelve a pensar. Importa en el composer con su botón de enviar, los menús con su fila marcada y las hojas de la ventana."],
  Demo,
};
