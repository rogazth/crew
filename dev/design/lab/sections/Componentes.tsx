import { Copy as CopyIcon, FileSpreadsheet, Folder, Globe, Mail, Pencil, Pin, Plus, Search, Share2, SquarePen, Trash2, X } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { DIRECTIONS, directionOf } from "../directions";
import { Bars, Composer, Dressed, NewBotForm, SettingRow, variantsOf } from "../scene/Crew";
import { MODELS, ProviderMark, SESSIONS } from "../scene/data";
import { Badge, Button, Checkbox, Face, Field, IconButton, Kbd, MenuStill, Progress, Quota, Radios, Segmented, Select, Slider, State, Switch, Toast, Working, type MenuEntry } from "../scene/kit";
import { setQuery, useRoute } from "../store";
import type { Direction, Theme } from "../types";
import { Mark, Seg, ThemeSeg } from "../ui/ui";

/** A lone piece on the direction's real surfaces, with its backdrop: glass on a plain page would prove nothing. */
export function Specimen({ d, theme, on = "main", children }: { d: Direction | undefined; theme: Theme; on?: "main" | "side"; children: ReactNode }) {
  const { Backdrop, Canvas } = d?.slots ?? {};
  return (
    <Dressed direction={d} theme={theme} className="cw-window cw-specimen" data-layout={d?.layout ?? "inset"} data-view="chat" data-side="open" data-panel="closed" data-on={on}>
      <div className="cw-backdrop">{Backdrop && <Backdrop theme={theme} view="chat" variants={variantsOf(d)} layout={d?.layout ?? "inset"} live={false} />}</div>
      {on === "side" ? <aside className="cw-side">{children}</aside> : <main className="cw-main"><div className="cw-canvas">{Canvas && <Canvas theme={theme} view="chat" variants={variantsOf(d)} layout={d?.layout ?? "inset"} live={false} />}</div><div className="cw-specimen-in">{children}</div></main>}
    </Dressed>
  );
}

const SESSION_MENU: MenuEntry[] = [{ label: "Rename", icon: Pencil }, { label: "Pin", icon: Pin }, { label: "Move to", icon: Folder, sub: [] }, { label: "Copy link", icon: CopyIcon }, "-", { label: "Delete", icon: Trash2, danger: true }];
const row = (style?: CSSProperties): CSSProperties => ({ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", ...style });

interface Family { id: string; name: string; why: string; on?: "main" | "side"; cell?: number; demo: () => ReactNode }
export const FAMILIES: Family[] = [
  { id: "botones", name: "Botones", why: "Un solo botón lleno por pantalla: es la respuesta que esperamos. Los demás bajan de tono según cuánto importan, así la vista sabe a dónde ir sin leer.", demo: () => <><div style={row()}><Button kind="primary">Allow</Button><Button>Always allow</Button><Button kind="quiet">Deny</Button></div><div style={row()}><Button icon={Plus}>New bot</Button><Button kind="danger" icon={Trash2}>Delete</Button><Button disabled>Save</Button></div><div style={row()}><Button small kind="primary">Open</Button><Button small>Open</Button><IconButton icon={Share2} label="Share" /><IconButton icon={Pencil} label="Rename" /><IconButton icon={X} label="Close" /></div></> },
  { id: "campos", name: "Campos", why: "Todos los campos se ven igual, también un nombre. Si uno se ve distinto, la persona duda de si se puede escribir ahí. El foco se nota sin gritar.", demo: () => <><Field label="Name" defaultValue="Milo" /><Field lead={Search} placeholder="Find sessions" aria-label="Find" trail={<Kbd>/</Kbd>} /><div style={row()}><Select label="Model" options={["Opus 5.6", "GPT-6 Astra"]} icons={[<ProviderMark key="a" of="claude" />, <ProviderMark key="b" of="codex" />]} /><Select label="Language" options={["English", "Español"]} /></div></> },
  { id: "elegir", name: "Elegir y ajustar", why: "Dos o tres opciones que caben se muestran todas (segmentado), porque ver las alternativas ahorra un clic. Prender algo que aplica al momento es un switch; marcar algo que se confirma después es una casilla.", demo: () => <><div style={row({ justifyContent: "space-between" })}><Segmented label="Theme" options={["System", "Light", "Dark"]} /><div style={row()}><Switch label="On" defaultChecked /><Switch label="Off" /></div></div><Slider label="Effort" initial={66} step={33} marks={4} /><div style={row({ gap: 26, alignItems: "start" })}><div><Checkbox label="cafe-site" initial /><Checkbox label="recipes" /></div><Radios label="Permissions" options={["Auto", "Full access"]} /></div></> },
  { id: "menu", name: "Menú", why: "El menú crece desde el botón que lo abrió, para que se entienda de quién es. Lo que borra va al final y separado: el error más caro queda lejos del clic más común.", demo: () => <div style={row({ justifyContent: "center", alignItems: "start" })}><MenuStill items={SESSION_MENU} active={1} width={180} /></div> },
  { id: "modelo", name: "Selector de modelo", why: "Agrupado por proveedor, porque la primera pregunta es de quién es el modelo. El elegido se marca con un check, no con color: el color se guarda para lo que necesita atención.", demo: () => <div style={row({ justifyContent: "center" })}><MenuStill items={MODELS as MenuEntry[]} active={4} width={220} /></div> },
  { id: "sesiones", name: "Filas y estados", why: "Una sesión en calma no dice nada. Solo hablan las que trabajan, te esperan o fallaron, así cuatro señales no compiten con veinte puntos de adorno.", on: "side", demo: () => <div className="cw-sessions">{SESSIONS.slice(0, 5).map((s, i) => <div key={s.title} className="cw-row" data-session data-status={s.status} aria-current={i === 0 || undefined}><ProviderMark of={s.provider} /><span>{s.title}</span><time>{s.when}</time><State of={s.status} /></div>)}</div> },
  { id: "bots", name: "Bots", why: "Una cara se reconoce antes que un nombre. La cara que trabaja se mueve apenas: se nota de reojo, sin pedir que la mires.", on: "side", demo: () => <><div className="cw-label"><span>Bots</span></div><div className="cw-bots"><button type="button" className="cw-bot"><Face bot="Iris" size={30} busy /><span>Iris</span><State of="working" /></button><button type="button" className="cw-bot"><Face bot="Otto" size={30} /><span>Otto</span></button><button type="button" className="cw-bot"><Face bot="Nora" size={30} /><span>Nora</span><State of="unread" /></button></div></> },
  { id: "tabs", name: "Tabs", why: "El tab abierto se conecta con lo que muestra; los otros se apagan. La X solo aparece donde hace falta y tiene su espacio reservado, para que el nombre no salte.", demo: () => <div className="cw-tabs" style={{ padding: 0 }}><span className="cw-tab" data-on><ProviderMark of="claude" /><b>Winter menu page</b><button type="button" aria-label="Close"><X /></button></span><span className="cw-tab"><FileSpreadsheet /><b>winter-menu.xlsx</b><button type="button" aria-label="Close"><X /></button></span><IconButton icon={Plus} label="New tab" /></div> },
  { id: "permiso", name: "Pedir permiso", why: "Va dentro del chat y no en un dialog: para decidir hay que poder leer lo que pasó arriba. Dice qué va a pasar y quién lo verá antes de los botones, porque la gente aprueba casi todo sin leer.", cell: 440, demo: () => <div className="cw-ask"><div className="cw-ask-head"><Face bot="Iris" size={22} /><b>Iris wants to publish cafenorte.com</b></div><dl><div><dt>Changes</dt><dd>1 page, 14 photos</dd></div><div><dt>Visible to</dt><dd>Everyone</dd></div></dl><div className="cw-ask-foot"><Button kind="quiet">Deny</Button><span className="cw-grow" /><Button>Always allow</Button><Button kind="primary">Allow</Button></div></div> },
  { id: "composer", name: "Composer", why: "Es el lugar más usado, así que es lo más grande y lo más quieto. Enviar está apagado hasta que hay algo que enviar.", cell: 440, demo: () => <><Composer placeholder="Ask anything…" /><Composer placeholder="" still="Send the menu to the printer too" /></> },
  { id: "progreso", name: "Trabajo en curso", why: "Un agente puede tardar minutos. El signo tiene que decir que sigue vivo sin robar la mirada: poco movimiento, pequeño y siempre en el mismo sitio.", demo: () => <><div className="cw-now"><Working size={16} /><span>Publishing</span></div><div className="cw-now"><Working size={28} /></div><Progress label="Upload" value={62} /><div style={row()}><Quota left={0.62} label="Claude" /><Quota left={0.88} label="Codex" /><Quota left={0.09} label="Grok" /></div></> },
  { id: "avisos", name: "Avisos y etiquetas", why: "Un aviso que desaparece solo sirve para lo que no hace falta contestar. Si hay que decidir algo, se queda en la lista. El color solo aparece cuando significa algo.", demo: () => <><Toast title="Nora finished December invoices" bot="Nora" action="Open" /><div style={row()}><Badge>Draft</Badge><Badge tone="needs">Needs you</Badge><Badge tone="ok">Live</Badge><Badge tone="warn">9% left</Badge><Badge tone="fail">Failed</Badge></div><div style={row()}><Kbd>⌘</Kbd><Kbd>K</Kbd><span className="k-tip">Hide sidebar</span></div></> },
  { id: "ajustes", name: "Ajustes", why: "Cada fila es una pregunta y su respuesta en la misma línea. Se aplica al momento: no hay botón de guardar que olvidar.", cell: 440, demo: () => <div className="cw-group"><SettingRow label="Theme"><Segmented label="Theme" options={["System", "Light", "Dark"]} /></SettingRow><SettingRow label="Keep this computer awake"><Switch label="Awake" defaultChecked /></SettingRow><SettingRow label="Language"><Select label="Language" options={["English", "Español"]} /></SettingRow></div> },
  { id: "grafico", name: "Uso", why: "Una cifra que se lee de un vistazo y barras que solo muestran la forma de los días. Hoy lleva el acento; el resto es contexto.", cell: 440, demo: () => <div className="cw-group" data-pad><div className="cw-figure"><b>41.5</b><span>hours of work</span></div><Bars /></div> },
  { id: "dialog", name: "Dialog", why: "Crear un bot es corto, poco frecuente y no necesita mirar lo de atrás: por eso sí es un dialog. Si hubiera que comparar con el chat, sería un panel.", cell: 440, demo: () => <div className="cw-dialog" style={{ width: "100%" }}><header><h2>New bot</h2><IconButton icon={X} label="Close" /></header><div className="cw-dialog-body"><NewBotForm /></div><footer><Button kind="quiet">Cancel</Button><Button kind="primary">Create bot</Button></footer></div> },
  { id: "inicio", name: "Accesos de inicio", why: "Tres salidas y no nueve: en una pantalla vacía, muchas opciones paralizan. El campo es el protagonista y estas son la alternativa.", demo: () => <div className="cw-ways" style={{ justifyContent: "flex-start" }}><button type="button" className="cw-way"><SquarePen /><span>Make a bot</span></button><button type="button" className="cw-way"><Globe /><span>Open a browser tab</span></button><button type="button" className="cw-way"><Mail /><span>Read my email</span></button></div> },
];

/** Either one component in every style, or every component in one style. */
export function Componentes() {
  const { query } = useRoute();
  const by = query.por === "estilo" ? "estilo" : "componente";
  const family = FAMILIES.find((f) => f.id === query.c) ?? FAMILIES[0]!;
  const dir = directionOf(query.d) ?? DIRECTIONS[0];
  const theme = query.theme ?? "suyo";
  const themeFor = (d: Direction | undefined): Theme => (theme === "suyo" ? d?.native ?? "light" : (theme as Theme));
  return (
    <div className="l-kit">
      <nav aria-label={by === "componente" ? "Componentes" : "Estilos"}>
        {by === "componente"
          ? FAMILIES.map((f) => <button key={f.id} type="button" aria-current={f === family || undefined} onClick={() => setQuery({ c: f.id })}>{f.name}</button>)
          : DIRECTIONS.map((d) => <button key={d.id} type="button" aria-current={d === dir || undefined} onClick={() => setQuery({ d: d.id })}>{d.name}</button>)}
      </nav>
      <div>
        <div className="l-kit-head">
          <div><h1 className="l-h2">{by === "componente" ? family.name : dir?.name}</h1><p>{by === "componente" ? family.why : dir?.line}</p></div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <Seg label="Ver por" value={by} options={[{ id: "componente", label: "Un componente, todos los estilos" }, { id: "estilo", label: "Un estilo, todos los componentes" }]} onChange={(v) => setQuery({ por: v === "estilo" ? v : undefined })} />
            {theme === "suyo" ? <button type="button" className="l-btn" onClick={() => setQuery({ theme: "light" })}>Elegir tema</button> : <ThemeSeg value={theme as Theme} onChange={(t) => setQuery({ theme: t })} />}
          </div>
        </div>
        <div className="l-cells" style={{ "--cell": `${by === "componente" ? family.cell ?? 340 : 400}px` } as CSSProperties}>
          {by === "componente"
            ? DIRECTIONS.map((d) => <Cell key={d.id + family.id} name={d.name} id={`comp:${family.id}:${d.id}`} title={`${family.name} en ${d.name}`}><Specimen d={d} theme={themeFor(d)} on={family.on}><family.demo /></Specimen></Cell>)
            : FAMILIES.map((f) => <Cell key={f.id + dir?.id} name={f.name} id={`comp:${f.id}:${dir?.id}`} title={`${f.name} en ${dir?.name}`}><Specimen d={dir} theme={themeFor(dir)} on={f.on}><f.demo /></Specimen></Cell>)}
        </div>
      </div>
    </div>
  );
}
const Cell = ({ name, id, title, children }: { name: string; id: string; title: string; children: ReactNode }) => (
  <div className="l-cell"><header><b style={{ fontWeight: 550 }}>{name}</b><Mark id={id} title={title} /></header><div className="l-cell-box">{children}</div></div>
);
