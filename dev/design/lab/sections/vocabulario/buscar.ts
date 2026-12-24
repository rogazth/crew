/* Buscar por nombre o por lo que se siente mal. Lo segundo es lo que más sirve: se escribe la queja y salen los términos. */

export interface Sintoma {
  /** Como lo diría cualquiera. */
  t: string;
  /** Otras maneras de decirlo, para la búsqueda. */
  o: string;
  /** Qué suele estar pasando. */
  es: string;
  /** Qué mirar, en orden. */
  ids: string[];
}

export const SINTOMAS: Sintoma[] = [
  { t: "Se ve apretado", o: "amontonado agobiante ahogado junto encimado pegado respira espacio estrecho denso", es: "Falta espacio dentro de cada pieza o entre las filas.", ids: ["aire", "densidad", "interlineado"] },
  { t: "No sé dónde mirar", o: "perdido confuso ruido compite todo grita atencion caotico lio saturado principal", es: "Todo pesa lo mismo. Una sola cosa debería ganar.", ids: ["foco", "jerarquia", "acento"] },
  { t: "Parece barato", o: "amateur plantilla cutre feo hecho por programador poco profesional generico chafa casero descuidado", es: "Casi siempre son tres cosas: sombras duras, colores a tope y bordes que no se alinean.", ids: ["sombra", "saturacion", "alineacion", "concentricas"] },
  { t: "Se ve borroso", o: "nublado sucio lechoso desenfocado difuso no se distingue empanado", es: "O el texto tiene poco contraste, o hay algo translúcido detrás que se mezcla con él.", ids: ["cristal", "contraste", "sombra"] },
  { t: "Muy plano", o: "aburrido soso sin vida sin profundidad simple vacio todo igual pegado al fondo", es: "Nada parece estar encima de nada. Falta distinguir qué flota y qué es fondo.", ids: ["elevacion", "capas", "contorno"] },
  { t: "No se lee bien", o: "cuesta leer letra texto gris claro palido flojo vista cansa pequeno legible", es: "El gris está muy cerca del fondo, o las líneas están muy juntas.", ids: ["contraste", "interlineado", "peso"] },
  { t: "Se siente lento", o: "pesado tarda demora espera arrastra lag perezoso animacion larga", es: "La animación dura más de lo que tardas en decidir lo siguiente.", ids: ["duracion", "curva", "esqueleto"] },
  { t: "No sé si se puede pulsar", o: "boton clic click clicable parece texto no se nota pulsable tocar interactivo", es: "La pieza no da ninguna pista de que hace algo.", ids: ["affordance", "hover", "contorno"] },
  { t: "Se mueve todo", o: "salta brinca baila empuja se corre inestable desplaza tiembla", es: "Algo aparece o cambia de tamaño y empuja a sus vecinos.", ids: ["salto", "cifras", "peso"] },
  { t: "Muy chillón", o: "colores fuertes gritan infantil colorido estridente neon vibrante cansa llamativo", es: "Los colores van al máximo, y hay demasiados.", ids: ["saturacion", "acento", "resplandor"] },
  { t: "Se ve frío", o: "clinico hospital impersonal oficina serio distante gris triste", es: "Los grises tiran a azul y las formas son rectas.", ids: ["temperatura", "radio", "familia"] },
  { t: "Las esquinas se ven raras", o: "bordes curvas redondeado gordas no encajan esquina dentro doble marco", es: "La curva de dentro no acompaña a la de fuera.", ids: ["concentricas", "radio", "contorno"] },
  { t: "Está todo desordenado", o: "torcido descuadrado desalineado cada cosa por su lado sin orden irregular", es: "Los bordes de las piezas no comparten una misma línea.", ids: ["alineacion", "proximidad", "densidad"] },
  { t: "No sé qué va con qué", o: "agrupar grupos pertenece relacion separado juntos etiqueta campo mezcla", es: "El espacio entre cosas de un grupo es igual al que separa los grupos.", ids: ["proximidad", "contorno", "jerarquia"] },
  { t: "Tapa lo que necesito ver", o: "estorba cubre encima interrumpe molesta diálogo dialogo modal ventana en medio esconde", es: "Se abre encima cuando debería ir al lado o en su sitio.", ids: ["panel", "popover", "velo"] },
  { t: "No me entero de que me espera", o: "aviso notificacion estado termino atento pendiente me necesita se me pasa agente", es: "El estado se dice poco, o con un color que significa otra cosa.", ids: ["estado", "aviso", "contraste"] },
  { t: "Parece antiguo", o: "viejo anticuado windows 2010 pasado de moda", es: "Sombras fuertes, degradados con brillo y cuadros dentro de cuadros.", ids: ["sombra", "degradado", "contorno"] },
  { t: "Parece hecho por una IA", o: "artificial generico plantilla morado degradado brillo tipico de siempre", es: "Degradado morado, resplandor en todo y la misma curva en cada caja.", ids: ["resplandor", "degradado", "acento"] },
  { t: "Es muy gris", o: "apagado triste sin color soso mustio monotono", es: "Falta un color que marque lo importante, o los grises no tienen temperatura.", ids: ["acento", "temperatura", "saturacion"] },
  { t: "Se ve pesado", o: "tosco gordo grueso cargado macizo recargado bruto", es: "Trazos gruesos, letra muy negra o sombras que pesan.", ids: ["peso", "trazo", "sombra"] },
  { t: "Se ve frágil", o: "delgado fino debil flaco endeble ligero no se nota", es: "La letra o las líneas son tan finas que se pierden.", ids: ["peso", "trazo", "contraste"] },
  { t: "Hay demasiado vacío", o: "desperdicia espacio vacio enorme separado caben pocas cosas suelto hueco scroll", es: "Las filas o los márgenes son más altos de lo que necesita su contenido.", ids: ["densidad", "aire", "escala"] },
  { t: "Demasiadas rayas", o: "lineas cajas bordes cuadricula tabla cuadros dentro de cuadros tarjetas marcos", es: "Se separa con líneas lo que ya separa el espacio.", ids: ["contorno", "proximidad", "capas"] },
  { t: "Aparece de la nada", o: "brusco de golpe repentino sale de donde surge pop de repente", es: "No sale del botón que lo abrió, o entra sin transición.", ids: ["origen", "duracion", "curva"] },
  { t: "Se siente mecánico", o: "robotico rigido sin gracia seco tieso maquina", es: "El movimiento va siempre a la misma velocidad, sin frenar al llegar.", ids: ["curva", "muelle", "pulsar"] },
  { t: "Rebota demasiado", o: "juguete gelatina elastico infantil bota mareo marea", es: "El muelle tiene mucho rebote para algo que usas todo el día.", ids: ["muelle", "duracion"] },
  { t: "No sé si me hizo caso", o: "clic no responde no pasa nada otra vez respuesta feedback registro pulsado guardo guardado", es: "Al pulsar no cambia nada en el acto.", ids: ["pulsar", "esqueleto", "hover"] },
  { t: "El icono se ve descentrado", o: "torcido centrado chueco triangulo play flecha corrido no esta en el centro", es: "Está centrado con regla, pero el dibujo pesa más de un lado.", ids: ["optica", "alineacion"] },
  { t: "Los iconos no pegan con la letra", o: "icono grueso fino desentona trazo distinto familia conjunto", es: "El trazo del icono y el de la letra tienen grosores distintos.", ids: ["trazo", "peso", "optica"] },
  { t: "Los números bailan", o: "cifras contador tiempo reloj columna precios tiembla descuadran", es: "Cada cifra tiene un ancho distinto.", ids: ["cifras", "alineacion", "salto"] },
  { t: "El título no parece título", o: "encabezado tamaño grande pequeno igual que el texto secciones", es: "Hay poca diferencia de tamaño o de peso con lo de alrededor.", ids: ["escala", "jerarquia", "peso"] },
  { t: "Las letras están muy sueltas", o: "separadas juntas pegadas titulo grande ancho espaciado abiertas", es: "A tamaño grande las letras piden juntarse un poco.", ids: ["tracking", "escala"] },
  { t: "La letra no me convence", o: "fuente tipografia font fea letra no me gusta aburrida cambiar texto", es: "Puede ser el dibujo de la letra, o solo su grosor y su espacio.", ids: ["familia", "peso", "tracking"] },
  { t: "Es muy oscuro", o: "negro dark noche tenebroso apagado no distingo oscura", es: "En oscuro, lo que está más cerca debe ser más claro. Si todo es negro, no hay niveles.", ids: ["capas", "contraste", "velo"] },
  { t: "Se ve muy liso, de plástico", o: "digital artificial falso sin textura perfecto limpio frio material papel", es: "La superficie es perfecta. Un poco de grano la hace parecer un material.", ids: ["grano", "trama", "temperatura"] },
  { t: "Quiero que tenga carácter", o: "personalidad unico memorable diferente original especial marca atrevido", es: "Una sola decisión fuerte: la letra, una textura o una forma. El resto, callado.", ids: ["familia", "trama", "radio", "grano"] },
  { t: "Pierdo lo que estaba haciendo", o: "se cierra solo vuelvo donde estaba perdi texto cambio pestana regreso", es: "Lo que dejas abierto vive en algo que se cierra solo.", ids: ["pestana", "panel", "dialogo"] },
  { t: "Me pierdo con el teclado", o: "tab foco cursor donde estoy seleccionado anillo accesible", es: "No se ve qué pieza tiene el teclado.", ids: ["foco-teclado", "contraste"] },
  { t: "No se nota cuál está elegido", o: "seleccionado activo actual fila marcada pestaña cual", es: "Lo elegido y lo que tienes bajo el ratón se ven casi iguales.", ids: ["hover", "contraste", "acento"] },
  { t: "El fondo distrae", o: "imagen detras textura ruido foto molesta encima no deja leer", es: "Lo de detrás tiene tanto contraste como lo de delante.", ids: ["velo", "cristal", "grano"] },
];

export interface Buscable { id: string; es: string; en: string; frase: string; sin?: string }

const VACIAS = new Set("se ve ver muy mas es son era fue tiene tienen esta estan un una el la lo los las de del que no me al a y o con en por parece como todo hay si le su siente sentir veo algo cosa mal tan demasiado demasiada demasiados demasiadas mucho mucha muchos muchas poco quiero gusta".split(" "));
export const llano = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const palabras = (t: string) => llano(t).split(/[^a-z0-9]+/).filter(Boolean);
/** "apretada" encuentra "apretado": basta con que compartan el principio, si no es muy corto. */
const casa = (a: string, b: string) => {
  if (a.length > 1 && b.startsWith(a)) return true;
  const n = Math.min(a.length, b.length), raiz = Math.max(4, n - 2);
  return n >= 4 && Math.abs(a.length - b.length) < 4 && a.slice(0, raiz) === b.slice(0, raiz);
};
/** Cuántas palabras de la búsqueda aparecen, de 0 a 1. */
const parte = (busca: string[], donde: string[]) => busca.filter((q) => donde.some((d) => casa(q, d))).length / busca.length;

export interface Hallazgo<T> { sintomas: Sintoma[]; terminos: T[] }
export function buscar<T extends Buscable>(texto: string, terminos: T[]): Hallazgo<T> {
  const todas = palabras(texto);
  if (!todas.length) return { sintomas: [], terminos: [] };
  const claves = todas.filter((p) => !VACIAS.has(p));
  const busca = claves.length ? claves : todas;
  const frase = llano(texto).trim();

  const nombre = (t: T) => { const n = [llano(t.es), llano(t.en)]; return n.some((x) => x === frase) ? 3 : n.some((x) => x.startsWith(frase)) ? 2 : Math.floor(parte(busca, palabras(`${t.es} ${t.en} ${t.sin ?? ""}`)) * 2) / 2; };
  const directos = !claves.length && frase.length < 3 ? [] : terminos.map((t) => ({ t, n: nombre(t) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n).map((x) => x.t);

  const sintomas = SINTOMAS.map((s) => ({ s, n: llano(s.t) === frase ? 9 : llano(s.t).startsWith(frase) && frase.length > 3 ? 4 : !claves.length ? 0 : parte(busca, palabras(s.t)) * 2 + parte(busca, palabras(s.o)) }))
    .filter((x) => x.n >= 0.6)
    .sort((a, b) => b.n - a.n)
    .slice(0, 4)
    .map((x) => x.s);

  // Si se escribió el nombre de un término, ese va primero; si se escribió una queja, manda la queja.
  const porSintoma = (sintomas[0]?.ids ?? []).map((id) => terminos.find((t) => t.id === id)!);
  const orden = directos.length && nombre(directos[0]!) > 1 ? [...directos, ...porSintoma] : [...porSintoma, ...directos];
  return { sintomas, terminos: [...new Set(orden)] };
}
