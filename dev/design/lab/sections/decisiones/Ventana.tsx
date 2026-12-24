import { type CSSProperties } from "react";
import type { Lugar } from "./reglas";
import "./ventana.css";

export type Dibujo = "form" | "terminal" | "pregunta" | "borrar" | "deshacer" | "secciones" | "lineas";
interface Props {
  /** `tapa`: ocupa el chat sin irse de su pestaña. `nada`: cerrado. */
  lugar: Lugar | "tapa" | "nada";
  dibujo?: Dibujo;
  titulo?: string;
  /** Pequeña: solo las manchas. */
  mini?: boolean;
  tono?: "hoy" | "nuevo";
  label?: string;
}
const DIBUJO: Record<Lugar | "tapa" | "nada", Dibujo> = { conversacion: "pregunta", aviso: "lineas", dialogo: "form", menu: "lineas", popover: "lineas", panel: "form", pestana: "form", pagina: "form", sitio: "lineas", tapa: "terminal", nada: "lineas" };
const w = (n: number) => ({ "--w": `${n}%` }) as CSSProperties;

/** Crew en cuatro trazos, y dónde vive la cosa. Es siempre la misma pieza que cambia de sitio, para que se vea el viaje. */
export function Ventana({ lugar, dibujo = DIBUJO[lugar], titulo, mini, tono = "nuevo", label }: Props) {
  return (
    <div className="q-ventana" data-lugar={lugar} data-mini={mini || undefined} data-tono={tono} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <div className="q-v-lado">
        <i style={w(58)} data-fuerte />
        {[66, 52, 74, 48, 62, 56].map((n, i) => <i key={i} style={w(n)} data-aqui={i === 1 || undefined} />)}
      </div>
      <div className="q-v-tira">
        <span className="q-v-migas">Crew<b>/</b><em>{titulo ?? "Settings"}</em></span>
        <span className="q-v-tab" data-chat>Chat</span>
        <span className="q-v-tab" data-otra>{titulo ?? "Tab"}</span>
      </div>
      <div className="q-v-chat">
        <div className="q-v-log">
          <i data-mio style={w(46)} />
          <i style={w(92)} /><i style={w(84)} /><i style={w(60)} />
          <span className="q-v-hueco" />
          <i style={w(88)} /><i style={w(70)} />
        </div>
        <div className="q-v-caja"><i style={w(38)} /><span><b data-chip /><b data-chip /><b data-enviar /></span></div>
      </div>
      <div className="q-v-velo" />
      <div className="q-v-cosa" data-dibujo={dibujo}>
        {!mini && (
          <>
            {titulo && <strong>{titulo}</strong>}
            {dibujo === "form" && <><u /><u data-alto /><u /><span className="q-v-pie"><b>Cancel</b><b data-main>Save</b></span></>}
            {dibujo === "terminal" && <pre>{"$ npm run build\n✓ 214 modules\n✓ built in 3.2s\n$ npm test\n  41 passed\n  2 failed"}</pre>}
            {dibujo === "pregunta" && <><i style={w(86)} /><span className="q-v-pie"><b>Deny</b><b data-main>Allow</b></span></>}
            {dibujo === "borrar" && <><i style={w(90)} /><i style={w(64)} /><span className="q-v-pie"><b>Cancel</b><b data-main>Delete</b></span></>}
            {dibujo === "secciones" && <div className="q-v-secciones"><span><b data-on>General</b><b>Connectors</b><b>Rules</b></span><span><u /><u data-alto /><u /></span></div>}
            {dibujo === "deshacer" && <span className="q-v-pie" data-solo><b data-main>Undo</b></span>}
            {dibujo === "lineas" && <><i style={w(80)} /><i style={w(62)} /><i style={w(72)} /></>}
          </>
        )}
      </div>
    </div>
  );
}
