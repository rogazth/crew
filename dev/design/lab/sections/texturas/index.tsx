import type { Section } from "../../main";
import { setQuery, useRoute } from "../../store";
import { Seg } from "../../ui/ui";
import { Luz } from "./Luz";
import { Relieve } from "./Relieve";
import { Trama } from "./Trama";
import { Vidrio } from "./Vidrio";
import "./texturas.css";

const BENCHES = { trama: Trama, vidrio: Vidrio, relieve: Relieve, luz: Luz };
export type BenchId = keyof typeof BENCHES;

export function BenchTabs() {
  const { query } = useRoute();
  return <Seg label="Banco" value={(query.banco as BenchId) ?? "trama"} onChange={(b) => setQuery({ banco: b === "trama" ? undefined : b })} options={[{ id: "trama", label: "Trama" }, { id: "vidrio", label: "Vidrio" }, { id: "relieve", label: "Relieve" }, { id: "luz", label: "Luz y grano" }]} />;
}
function Texturas() {
  const { query } = useRoute();
  const Bench = BENCHES[query.banco as BenchId] ?? Trama;
  return <Bench />;
}
export const section: Section = { path: "texturas", name: "Texturas", order: 3, Page: Texturas };
