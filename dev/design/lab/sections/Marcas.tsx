import { useMarks, type Verdict } from "../store";
import { Copy, Mark, Page } from "../ui/ui";

const GROUPS: { v: Verdict | undefined; title: string }[] = [{ v: "si", title: "Me gusta" }, { v: "partes", title: "Solo partes" }, { v: "no", title: "No" }, { v: undefined, title: "Solo con nota" }];
export function Marcas() {
  const marks = useMarks();
  const all = Object.entries(marks);
  const text = GROUPS.flatMap((g) => { const own = all.filter(([, m]) => m.v === g.v); return own.length ? [`## ${g.title}`, ...own.map(([id, m]) => `- ${m.title ?? id} (${id})${m.note ? `: ${m.note}` : ""}`), ""] : []; }).join("\n");
  return (
    <Page title="Tus marcas" lead="Todo lo que marques en el Taller queda aquí y en dev/design/data/marks.json, para que yo lo lea en la próxima vuelta. No hace falta que me lo copies.">
      {all.length === 0 && <p className="l-dim">Todavía no has marcado nada. En cada estilo y componente hay tres botones: me gusta, solo partes y no.</p>}
      {GROUPS.map((g) => {
        const own = all.filter(([, m]) => m.v === g.v);
        if (!own.length) return null;
        return (
          <section key={g.title} style={{ marginBottom: 34 }}>
            <h2 className="l-h2" style={{ marginBottom: 12 }}>{g.title}</h2>
            <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))" }}>
              {own.map(([id, m]) => <div key={id} className="l-card" style={{ padding: 14, display: "grid", gap: 10 }}><b style={{ fontWeight: 600 }}>{m.title ?? id}</b><Mark id={id} title={m.title ?? id} full /></div>)}
            </div>
          </section>
        );
      })}
      {all.length > 0 && <Copy text={text} label="Copiar como texto" />}
    </Page>
  );
}
