# Plan: gasto de tokens, voz y memoria de los bots

Encargo para un agente. Son dieciséis trabajos más el 0, el 0b y el 12a, en `crates/crew-core` (más sus ajustes en `src/`, el protocolo y la CLI). Del 1 al 5 bajan el gasto (el 6 quedó fuera); del 7 al 10 cambian cómo un bot recibe sus instrucciones, cómo habla y qué recuerda; el 11 cambia la forma de todos los prompts; el 12a crea las confirmaciones con tarjeta y el 12b da tools para el workspace; el 13 deja a los subagentes leer sesiones; el 14 los deja delegar; el 15 aplica un MCP nuevo sin reiniciar; el 16 pone las respuestas de los bots en burbujas. El 0 integra antes la rama `prototype/agent-beats` y el 0b fija el tamaño de los prompts con tests.

**Orden de ejecución:** precondición (master limpio), 0, 0b, 1, 5, 2, 13, 14, 11, 4, 3, 7, 12a, 9, 12b, 15, 10, 8 con 16, y al final la pasada de lectura completa de los prompts.
- Precondición: verificar al arrancar que master no tiene cambios sin commit en los archivos del trabajo 0 (`git stash apply` se niega sobre archivos sucios). El 30 de noviembre solo había `1/` (capturas) y este plan sin seguimiento. El trabajo 0 va cuanto antes y con master quieto: entre la primera revisión y esta pasó de 59 a 79 commits y de 19 a 27 archivos en conflicto. Mientras dura, ninguna otra sesión toca esos archivos.
- 0b justo después de 0: el test de presupuesto y los snapshots tienen que existir antes de que cualquier trabajo toque un prompt.
- 1 y 5 primero tras eso: son el mayor ahorro y no tocan prompts.
- 14 necesita resolver antes cómo sube el result de un subagente que delega (ver el trabajo).
- 11 antes de 4: si no, el sobre se renombra dos veces.
- 3 después de 4: nombra el "result".
- 12a (confirmaciones) antes de 9, porque 9 usa la tarjeta; 12b (tools del workspace) después de 9.
- 10 después de 9.
- 8 al final, junto con la pasada de lectura de los prompts. 16 va con 8: el separador de burbujas es parte de la sección de cómo habla el bot. Su prototipo visual va después del 0 (que reescribe `Message.tsx`, `Rows.tsx` y `Transcript.tsx`, y todos trabajan en el mismo checkout), en paralelo con 1, 5, 2, 13 y 14, que solo tocan `crates/`.
Las decisiones de producto ya están tomadas por el usuario; lo que queda abierto está en "Por confirmar".

## Por qué

Medición del workspace cuddles, 19 al 24 de noviembre de 2026, en tokens equivalentes a input (lectura de caché 0,1x, escritura 2x, salida 5x):

| Quién | Gasto | Parte |
|---|---|---|
| Subagentes delegados por el bot Manager | 155M | 87% |
| El bot Manager | 16M | 9% |
| Sesiones del usuario | 6M | 3% |

- El gasto es tamaño de contexto por número de requests: 1.581 requests corrieron con más de 300k de contexto y suman el 46% del total. Cuatro subagentes hicieron el 59%, y llegaron a entre 618k y 918k.
- Causa en Crew: el tope de 150k (`CONTEXT_CAP` en `bot_episode.rs`) aplica solo a bots. Un subagente nunca se corta ni se compacta, y la descripción de `delegate` le pide al bot reutilizarlo.
- El caché casi nunca está frío: las reescrituras por TTL vencido son el 1,5% del total en cuddles. Por eso el keep-warm (trabajo 6) quedó fuera por ahora.

## Reglas de trabajo

- Las líneas se mueven: hay otras sesiones editando el árbol. Ubica cada sitio por el texto o símbolo citado, con grep.
- `turns.rs`, `session_tools.rs` y `prompts.rs` tienen cambios sin commit de otros trabajos. Revisa `git status` antes de tocar y deja intactos los cambios ajenos. Todo va a master, en el checkout principal.
- Commits por tema, de una línea: `<type>: <subject>`. Un trabajo grande (como el 0) lleva varios. Si un commit nuevo sobrescribe algo de un commit anterior que aún no sale en una versión, únelos (regla del workspace). Pregunta al usuario antes de hacer commit si el archivo mezcla cambios ajenos.
- Si `docs/ARCHITECTURE.md` describe el comportamiento que cambias, actualízalo en el mismo commit.
- Cómo se escriben los prompts (decisión del usuario): no se redacta regla por regla. Se leen las secciones equivalentes de las referencias, se extraen las ideas que se repiten y se sintetiza un texto propio, corto, que diga el porqué. Nada de órdenes absolutas ("úsalo siempre") salvo que haga falta: la descripción de `delegate` que empujaba a reutilizar sin importar el contexto es el ejemplo de lo que se quiere evitar. Cada prompt nuevo se prueba con casos reales antes de darlo por terminado.
- Breves y sin autorreferencia (decisión del usuario): el prompt nombra a Crew una vez, al presentarse, y no repite "Crew" en cada sección. Hoy `BOT` dice "Crew" 7 veces, `SESSION` 4 y los textos de tools de `session_tools.rs` unas 19. La limpieza la hace el trabajo 11, como única excepción a su regla de cambiar solo la forma.
- Presupuesto de largo con test (trabajo 0b). t3code mide en CI los bytes de su append de Claude, su contexto de Codex y el JSON de su lista de tools (`apps/server/src/provider/agentContextBudget.json`, `AgentContextBudget.test.ts`). Los trabajos que agregan texto (7, 8, 9, 12, 13, 14) lo compensan quitando otro; si no se puede, lo dicen y el usuario decide.
- Todo aviso nuevo en el transcript lleva su `kind` (trabajo 0). Ninguno nuevo sin pasar por el criterio del usuario: menos suciedad en el transcript.
- Las referencias están en `reference/`. De duskbot y grok-bot solo se toman ideas (PolyForm Noncommercial y sin licencia); el resto es MIT.

## Equipo

El plan arranca cuando el usuario da el go. Tres roles:

- **Opus orquesta.** Lleva el orden, parte cada trabajo en encargos, prueba (tests, e2e, design app), revisa cada diff y hace los commits. Es quien le habla al usuario.
- **Sonnet codea.** Un subagente por trabajo, o por commit si el trabajo es grande (regla del trabajo 2: lo que sigue del mismo trabajo va al mismo subagente). Recibe un encargo cerrado: archivos, qué cambia, qué no toca, "terminado cuando". Corre los tests de su área y no hace commit. Devuelve qué cambió, los tests que corrió y lo que no pudo resolver.
- **Fable asesora y revisa.** Da segundas opiniones, verifica hechos y comprueba que un resultado cumple. No codea ni orquesta.

Cómo se cuida el contexto de Fable:
- Se le consulta en momentos fijos, no en cada paso: el diseño antes de empezar un trabajo con riesgo y la revisión al cerrarlo.
- Un Fable nuevo por trabajo. Las preguntas de seguimiento del mismo trabajo van al mismo Fable.
- El encargo le da lo mínimo: la sección del plan que aplica (no el plan entero), el rango de commits o el diff, y preguntas concretas. Fable lee solo lo que necesita para responder.
- Responde corto: veredicto, evidencia con `archivo:línea` y lo que haría distinto. Sin repetir el contexto.
- Lo mecánico no pasa por Fable: Opus lo verifica con tests.
- Fable también es quien aprueba la usabilidad, la legibilidad, el copy y el tono (que siga el de la app hoy) en cada pantalla y prototipo, en lugar del usuario (decisión del usuario). Donde el plan dice "el usuario revisó en el design app" o "el usuario aprueba", vale el veredicto de Fable. La revisión del usuario es una sola, al final de todo.
- Todo se prueba antes de darlo por hecho (decisión del usuario): tests unitarios y e2e del área, más una prueba real en la app (design app, o la app corriendo con una sesión o un bot de verdad) para cada cambio que se ve o que cambia cómo se comporta un agente. Un trabajo sin su prueba real no está terminado, aunque los tests pasen.
- Si Fable y Opus discrepan en algo que bloquea, gana la opción más conservadora y queda en el reporte final para que decida el usuario.
- El commit 1 del trabajo 0 (resolver los 27 conflictos) lo hace Opus: pide criterio de conjunto. Sonnet toma los commits 2 a 6.

| Trabajo | Fable antes | Fable al cerrar |
|---|---|---|
| 0 integrar `agent-beats` | resolución de conflictos y la tabla de avisos | sí |
| 0b, 1, 2, 4, 5 | no | solo si un test o una corrida real sale raro |
| 3, 12b, 13, 15 | no | sí |
| 7, 10, 11, 14 | sí | sí |
| 12a con 9 | una sola consulta para los dos | sí, cada uno |
| 8 con 16 | el prompt y el prototipo | sí, con la medición del corpus |
| Pasada final de prompts | no | sí |

## Trabajo 0: integrar la rama `prototype/agent-beats` a master

**Qué:** la rama tiene unos 40 archivos sin commitear sobre master del 12 de noviembre (394cf94c): filas de orquestación, estado fallido, limpieza de avisos del transcript, menú `/` curado y `/reload`. El usuario decidió integrarla a master antes del resto. Todo el plan se hace en master.

**Cómo traer el trabajo:** guardar lo sin commitear del worktree `/Users/rogazth/Developer/crew/.claude/worktrees/agent-beats` en un stash con nombre único (`git stash push -u -m "agent-beats-<fecha>"`, anotar su SHA con `git stash list --format='%H %gs'`, aplicar con `git stash apply <sha>`, nunca `pop`: la pila de stash es compartida entre worktrees y sesiones). Aplicarlo sobre master y resolver.

**Revisión de alcance hecha (Fable, sesión `9b7422a0`):** no estaba lista para integrar. Lo que hay que resolver, en este orden de commits:
1. Conflictos con master: al 30 de noviembre master avanzó 79 commits y tocó 27 de los 40 archivos; recalcular contra HEAD al momento de aplicar, no fiarse de esta lista. Los ya identificados: `turns.rs` (master movió el sign-in a `turns/sign_in.rs`; usar su firma, el silencio de la rama, y escribir la nota también en `OpencodeReload::Done`), `orchestration.ts` y su test (gana master, con `suffix`), `Activity.tsx` (`lone` de la rama es `single` de master), `Orchestration.tsx` (hijos de la rama más `suffix` de master), `scripts/seed.mjs` (gana `CREW_DEVBOX_PORT`), `turns/cursor.rs` (master quitó el provider en 213b60d3: sus cambios se descartan). `protocol.ts` se regenera con ts-rs.
2. `refactor:` sacar el producto de `AgentBeats.prototype.tsx` (dice "never commit" pero lo importan `Rows.tsx`, `Activity.tsx`, `Message.tsx`, `ApprovalTitle.tsx`): modelo de eventos a `src/lib/orchestrationEvents.ts` (ojo, `lib/letters.ts` ya exporta otro `isLetter`), renderers a `Orchestration.tsx`. Borrar el andamiaje (stores, `BeatsSwitcher`, `ScenarioStage`, escenarios) y sus montajes en `App.tsx`, `Transcript.tsx` y `DefaultChatSurface.tsx`. Reescribir los ~25 comentarios `PROTOTYPE (agent-beats)`.
3. `refactor:` un solo `StepRow` (slot de ícono, gap, texto, agente, sufijo) y una sola regla de separación; hoy hay tres copias de la fila y la separación entre pasos es 26 o 32 px según la ruta.
4. `feat:` filas de orquestación y estado fallido (ícono rojo, texto gris) en todas las rutas: hoy solo aplica en el nivel superior (`Rows.tsx`, `!inThread && !inFold`), y en folds, hilos y panel derecho siguen en rojo. Una sola cruz (hoy hay de 16 y de 14 px). Quitar texto de estado a la derecha ("exit N", "stopped", "queued").
5. `feat:` menú `/` curado y `/reload` con alias `restart` también en `Composer.tsx`; actualizar los e2e que esperan `/restart` y la nota "Restarted"; documentar el menú en `docs/ARCHITECTURE.md`.
6. `feat:` limpieza de avisos con un `kind` (`error`, `quiet`, `note`) en el bloque, puesto por el backend, en vez de comparar texto en `tidyNotes` (decisión del usuario). Dejar de escribir en origen los que sobran (Fable listó `tools.rs`, `turns.rs`, `opencode_server.rs`). `read_session`, la búsqueda y el historial de los bots también deben respetar el `kind`.
7. ~~`fix:` `TurnChat.tsx`: ocultar al usuario las preguntas de un subagente.~~ Lo resolvió master en 13de026d: lo que pregunta un subagente va a quien puede decidirlo (`asksOf`), y la pregunta despierta al padre. Al integrar, gana el `TurnChat.tsx` de master; solo se verifica que la rama no reintroduzca la tarjeta. Lo que master manda al usuario, y queda así: toda aprobación cuyo padre no tiene `full` (`turns.rs`, `may_decide` y `child_asks`), toda pregunta cuyo padre está en pausa o retenido (`is_stalled`), y el permiso para usar el navegador del usuario (`TurnChat.tsx`, de 814ddd2a).

**Decisiones del usuario para esta integración:**
- La fila de un comando en segundo plano dice "Started" con el comando en una pastilla.
- "Started 1 session for you" y "Started 1 agent" seguidos se unifican en una sola fila: "Started 2 agents".
- La vista con título "What {name} reported" se elimina.
- Los subagentes conservan `/reload` y `/compact`, como las sesiones; los bots no los tienen.
- La etiqueta "Report" de la vista del agente pasa a "Result" (trabajo 4); "Brief" se queda.
- Copy de avisos que siguen rompiendo las reglas del usuario (una oración, sin conceptos internos como "turn"): "Stopped by X. The session has exited…", "Signed in. Continuing.", "Turn failed", "Codex turn failed.", "Fast mode is not available…", los "New session: …" de `bot_episode.rs`, "Grok stopped: the turn hit…", y el aviso nuevo `AUTO_REFUSED` de 13de026d (`turns.rs`, emitido como `SessionNote`: dos oraciones y dice "Full access"). Reescribir en este trabajo. "Turn failed" también vive en `session_history/legacy_cursor.rs`: es historia de solo lectura y no se reescribe.
- Otros hallazgos menores de Fable a corregir: el prototipo ignora `suffix` (se pierden los conteos de "Read"); en master un subagente salido se reanuda, así que `exited → "stopped"` está mal; con Grok el toast dice que recargó aunque no hace nada; queda "Restarting stops it." en `turns.rs`; `commands_reload` quedó sin llamador; warning real en `PromptWell.tsx` (setState dentro de un effect).

**Detalle que faltaba (revisión final):**
- Los avisos se escriben por tres vías (`append_system` en `transcript.rs`, `SessionNote` y `SessionError`) en unos 12 archivos. Antes de tocar nada, armar la tabla aviso por aviso (unos 25 textos que compara `tidyNotes` en `transcriptRows.ts`) con su destino: borrar en origen, `quiet`, `note` o `error`.
- Los avisos se guardan en la base (`messages.rs`) y `Block` no tiene `kind` (`crew-protocol/src/blocks.rs`). Agregarlo opcional; para bloques ya guardados sin `kind`, el comparador por texto queda como respaldo.
- "X allowed/denied" pasa a campos de `approval` que hay que agregar al protocolo.
- Una tercera cruz de 12 px (`Letters.tsx`) también se unifica. Revisar `CommandEntry.place`, `SlashPicker`, `Gallery`, `ApprovalCard` y `AgentView`.
- e2e a actualizar: `e2e/chat-turns.test.ts`, `e2e/session-chat.test.ts`, `e2e/orchestration-rows.test.ts`.
- El aviso "New session: the bot's instructions changed." no se reescribe aquí: lo elimina el trabajo 7.
- Pendientes de la rama que no entran: el caché en el indicador de contexto de las sesiones, y los comandos de opencode ocultos (ver "Fuera de alcance").

**Terminado cuando:** master compila, vitest, `cargo test` y los e2e afectados pasan, el prototipo ya no existe como archivo, y Fable aprobó las pantallas en el design app.

## Trabajo 0b: presupuesto de los prompts y snapshots

**Qué:** antes de que cualquier trabajo toque un prompt, tests que fijan su tamaño y su texto.

**Diseño:**
- Test de presupuesto en bytes sobre `bot()`, `session()`, `user_session()`, `TERMINAL`, las instrucciones MCP por tipo de llamador, y el JSON de la lista de tools. El tope es el tamaño de hoy: el plan no puede agrandarlos (regla de trabajo).
- Snapshot del texto de cada uno. El repo no usa `insta`: un archivo esperado por prompt y un test que compara, con un modo para regenerarlo.
- Un test que cuenta las apariciones de "Crew" en cada prompt; empieza con el número de hoy y el trabajo 11 lo baja a 1.

**Terminado cuando:** los tres tests existen y pasan sobre master.

## Trabajo 1: ventana de compactación configurable para subagentes

**Qué:** al lanzar claude para un subagente (`session.kind == "child"`), fijar `CLAUDE_CODE_AUTO_COMPACT_WINDOW` con un valor configurable, 200.000 por defecto.

**Dónde:**
- El env del proceso se arma en `turns.rs`, en el bloque que inserta `CACHE_TTL_ENV`. Ahí va la variable nueva.
- El ajuste sigue el patrón de retención: `src/lib/retention.ts` (`defineSetting`) más `RETENTION_KEY` en `session.rs`, que el daemon lee con `crate::settings::get`. Regístralo en `src/lib/settingsEngine/defs.ts` y muéstralo en Settings junto a los ajustes de sesiones, en el mismo grupo que los ajustes de los trabajos 5 y 6.

**Diseño:**
- Ajuste global. Valores: un número entre 100.000 y 1.000.000 (el rango que aceptan duskbot y t3code) o "off", que no fija la variable y deja el comportamiento propio de Claude Code.
- Solo subagentes. Los bots quedan fuera: su episodio se corta entre turnos y `bot_episode.rs` declara que Crew nunca deja compactar la conversación de un bot. Su tope es el trabajo 5.
- El valor de Crew es la única fuente. `child_env::scrub` quita las `CLAUDE_CODE_*` heredadas, así que un export del shell del usuario nunca llega. Además, según un comentario de t3code (`ClaudeAdapterV2.ts`, buscar `AUTO_COMPACT_WINDOW`), la variable gana sobre `autoCompactWindow` del `settings.json` del usuario. "off" es la forma de devolverle el control.
- La variable se lee al lanzar el proceso. Un cambio del ajuste aplica al próximo lanzamiento; decide si vale agregarlo a `Launch` para relanzar, y deja escrito por qué.

**Verificar con una corrida real, porque no lo hemos probado:**
- La variable existe en el binario de Claude Code 2.1.328 (`strings` la muestra), pero falta confirmar que compacta al umbral esperado en modo `stream-json`.
- Tras compactar, el subagente conserva su persona y las reglas del workspace (van por system prompt, revisa `build_claude_spawn_args`).
- Crew ya reacciona a la compactación (`is_compact_boundary` en `turns.rs` emite la nota "Context compacted" y vuelve a pedir el contexto). Confirma que la lectura de contexto queda bien después.
- Qué pasa con un modelo cuya ventana es menor que el valor. opencodex usa 0,95 por la ventana en ese caso (`src/cli/claude-context-settings.ts`).

**Terminado cuando:**
- Un test muestra la variable en el env de lanzamiento de un subagente con 200000 por defecto, con el valor del ajuste cuando cambia, ausente con "off" y ausente para un bot. El test que hoy afirma `CLAUDE_CODE_PROMPT_CACHE_TTL` en `session_tools.rs` es el modelo a seguir.
- Una corrida real lleva un subagente sobre el umbral, aparece "Context compacted" y el subagente termina su trabajo.

## Trabajo 2: invertir la guía de reutilización

**Qué:** hoy Crew empuja a reutilizar. La guía nueva: un trabajo, un subagente. Lo que sigue el mismo trabajo (un arreglo a su reporte, una respuesta a su pregunta) va al mismo subagente; un trabajo nuevo parte uno nuevo.

**Dónde, todos los sitios que hoy dicen lo contrario:**
- Descripción de `delegate` en `session_tools.rs`: "so give it follow-up work rather than start another".
- `GLOSSARY` en `tools.rs`: "it keeps its conversation, so a message resumes it later".
- Prompt del bot en `prompts.rs`, sección "### Handing off work": "`send_message` continues a conversation with either" y "send fixes to the same subagent". Esta última es coherente con la guía nueva; revisa que no contradiga al resto.

**Diseño:**
- Da la razón en una frase, porque el modelo decide mejor si sabe el costo. Texto base en inglés, a pulir: "A subagent keeps its conversation, and each request it makes reads all of it again: send it what follows from the same job, and start a new one for a new job."
- Un solo lugar explica la regla completa (la descripción de `delegate`); los demás la nombran sin repetirla.
- Las referencias que parten limpio por defecto: t3code (`packages/provider-core/src/server/orchestrationInstructions.ts`), zeron y monocode.
- Orca aplica la misma regla que se propone aquí: sigue enviando al mismo trabajador lo que sea del mismo trabajo, y un pedido nuevo y sin relación puede partir otro. Se lo recuerda al bot en cada turno con una nota (`src/main/bots/bot-work-turn-note.ts`, `bot-preamble.ts`, MIT).

- Sitios que faltaban: `prompts.rs` (texto del subagente sobre el padre que guarda la memoria), `session_tools.rs` (descripción de `delegate`, resultados de `send_message` y `delegate`, parámetro `wait`), `docs/ARCHITECTURE.md` (secciones de subagentes).
- Sobre las referencias: t3code exige un hijo nuevo para cada revisión ("Every new delegate review or re-check is a new `delegate_task`"); que todo parta limpio por defecto no está confirmado en su código, ni en zeron.

**Terminado cuando:** `grep -rn "rather than start another" crates/` no devuelve nada, los tres sitios dicen lo mismo y los tests de `prompts.rs` y `session_tools.rs` que afirman esos textos pasan actualizados.

## Trabajo 3: mostrar el contexto del subagente

**Qué:** el bot ve cuánto contexto carga cada subagente. Sin rechazo: el usuario descartó que Crew rechace reutilizar un subagente grande. Ninguna referencia muestra este dato al padre; es propio de Crew.

**Dónde:**
- La lectura vive en la tabla `session_contexts` (`session_context.rs`, campos `used`, `context_window`, `stale`). Se actualiza en cada turno de cualquier sesión, subagentes incluidos, y se corrige tras una compactación (`ask_claude_context` en `turns.rs`). No hace falta medir nada nuevo.
- `peers()` en `session_tools.rs` arma cada fila de `list_peers`.
- `send()` en `session_tools.rs` arma el resultado de `send_message`.
- El encabezado del result (trabajo 4) es `mailbox::report_envelope`; `delegate` con `wait: true` lo devuelve por otro camino.

**Diseño:**
- El bot ve el contexto ocupado en tres sitios, siempre que haya lectura: cada fila de `list_peers`, el resultado de `send_message` a un subagente, y el encabezado del result. Con `wait: true` no hay sobre: `delegate` devuelve JSON (`{status, report, cursor, note}`, `session_tools.rs`), así que ahí va como un campo más. En el encabezado va como dato, sin decir qué hacer: el comentario de `report_envelope` lo pide así.
- El dato es el contexto ocupado (`used`), no lo gastado en el turno: es lo que pagará cada request si se reutiliza. Sin lectura (un subagente que aún no termina su primer turno) no se muestra nada; no escribas 0.

**Terminado cuando:** tests cubren el contexto en `list_peers`, en el resultado de `send_message` y en el encabezado del result (ambos caminos), y que sin lectura no aparece.

## Trabajo 4: "result" en vez de "report"

**Qué:** lo que un subagente devuelve a quien lo lanzó se llama "result" en todo lo que leen los modelos, no "report". Los bots repiten la palabra y le hablan al usuario de "reportes"; además "report" invita a escribir un informe. El result llega entero: el usuario descartó recortarlo (duskbot conserva los primeros 12.000 caracteres, monocode los últimos 12.000).

**Referencias:** "result" usan duskbot (`RESULT_MAX`), t3code ("delegated result") y grok-bot. "Report" usan monocode (`completion_report`) y Orca a medias (`worker_done`).

**Dónde:** busca `report` y `Report` en lo que llega a un modelo: el sobre de `mailbox.rs` (`report_envelope`, hoy `## Report`), la descripción de `delegate` en `session_tools.rs` ("Its report wakes you"), el `GLOSSARY` de `tools.rs`, los prompts de `prompts.rs` (bot y subagente) y las instrucciones que Crew le da a esta misma sesión. Los nombres internos del código (`report_envelope`, `session_events::report`) pueden quedar; si los renombras, hazlo en un commit aparte. Antes de empezar, recontar: hay más textos de tools con "Its report wakes you" en `session_tools.rs`.

**Diseño:** con el trabajo 11, el sobre pasa a `<result>`. El trabajo 8 suma la regla de no mencionarle al usuario la mecánica interna.

**Sitios que señaló la revisión:**
- Textos que lee un modelo: `mailbox.rs` ("your report at the end of this turn"), las instrucciones MCP del subagente en `tools.rs`, `turns.rs` (cerca de `child_prompt`), `prompts.rs` (bot, subagente y `TERMINAL`), y en `session_tools.rs` los resultados de varias tools y el parámetro `wait` de `delegate`.
- La clave JSON `"report"` y el estado `"reported"` de `delegate` con `wait: true` (`session_tools.rs`) los lee el modelo, y `providers/mod.rs` los parsea para la fila de la UI: cambian juntos, aceptando la clave vieja en bloques guardados.
- El verbo: "reports to nobody", "reporting to it" (`tools.rs`, `session_tools.rs`). Usa "returns its result to" o similar, uno solo en todo.
- No cambian: el kind `"report"` del wire y la base de datos (`mailbox.rs`, `crates/crew-protocol/src/letters.rs`), ni el texto propio del CLI de Claude que parsea `providers/mod.rs`.
- Docs: `docs/ARCHITECTURE.md`.
- UI: la etiqueta "Report" de `Orchestration.tsx` pasa a "Result" (decisión del usuario). "What {name} reported" lo elimina el trabajo 0.
- Sitios que faltaban: `turns.rs` (cerca de `child_prompt`), `REPORTS_WAKE` en `prompts.rs`, y más textos en `session_tools.rs`. El estado `"reported"` pasa a `"returned"` (o equivalente) en `session_tools.rs` y en el parser de `providers/mod.rs`, aceptando el valor viejo en bloques guardados.
- No cambia: "Report what matters" de `routine.rs` es otro concepto (lo que una rutina informa).

**Terminado cuando:** ningún texto que llega a un modelo usa "report" para este concepto, y los tests que afirman esos textos pasan actualizados.

## Trabajo 5: tope de contexto de los bots configurable

**Qué:** `CONTEXT_CAP` deja de ser constante y pasa a un ajuste global, con 200.000 por defecto (hoy es 150.000).

**Dónde:**
- `CONTEXT_CAP` y `cap()` en `bot_episode.rs`. Busca todos los usos de ambos.
- El ajuste, igual que en el trabajo 1 y en el mismo grupo de Settings.

**Diseño:**
- No es una ventana de compactación: un bot nunca compacta. Pasado el tope, Crew corta el episodio y el próximo turno parte con la cola que Crew le entrega. El texto del ajuste debe decirlo así, para que no se confunda con el del trabajo 1.
- Rango de 100.000 a 1.000.000, sin "off": un bot sin tope crecería sin límite.
- Subir de 150k a 200k encarece hasta un tercio cada request de un episodio largo. Es la decisión del usuario; déjalo en el texto de ayuda del ajuste.

- `cap()` y `decide()` son funciones puras: el ajuste entra como parámetro, no se lee adentro.
- La nota de corte por contexto lleno y su test asumen 150k (`bot_episode.rs`): actualizarlos.
- Fórmula (decisión del usuario, siguiendo a duskbot): tope = el menor entre el ajuste, el 90% de la ventana del modelo, y el 90% del punto donde el provider compacta solo cuando se conoce (Crew ya lo lee: `auto_compact_at` de `get_context_usage`). Reemplaza el 60% de `WINDOW_SHARE`, que con un modelo de 200k dejaba el tope en 120k.
- Ejemplos: Claude con ventana de 200k compacta solo cerca de 167k, así que el tope queda en unos 150k (lo mismo que hoy); con un modelo de 1M manda el ajuste (200k por defecto). El texto de ayuda del ajuste lo explica: en modelos chicos el tope real lo pone el modelo.
- Referencias: duskbot, `compactBudget` (`server/context-budget.ts`): 80% de la ventana por defecto, nunca sobre el 90% de la ventana ni el 90% del umbral nativo; monocode rota la sesión al 80% (`monocode-gpui/src/runtime.rs`); grok-bot compacta con 10% libre; t3code compacta a la ventana menos 33k.

**Terminado cuando:** tests de `decide()` y `cap()` cubren el valor por defecto, un valor del ajuste y el límite de `WINDOW_SHARE`, y los tests que hoy usan `CONTEXT_CAP` pasan con el valor nuevo.

## Trabajo 6: fuera por ahora

El keep-warm al estilo duskbot (un fork desechable cada ~50 minutos para mantener el caché) se evaluó y queda fuera de este plan: sería un ajuste apagado por defecto, como en duskbot, y el usuario decidió no incluirlo por ahora. Si se retoma: fork con `claude -p --resume <sesión> --fork-session --no-session-persistence` y el mismo contrato de lanzamiento (args, env, system prompt guardado por el trabajo 7, conectores vigentes); hook `PreToolUse` que niega toda tool por `--settings`; token propio sin `agent_env`; el ping actualiza `last_request_at` del episodio; se rinde si escribió más del 10% de lo que leyó. Diseño de duskbot (`server/cache-keepwarm.ts`, `server/drivers/claude-keepwarm.ts`), portado de Cache Tax (MIT).

## Trabajo 7: un cambio de instrucciones llega como nota, sin sesión nueva

**Qué:** hoy cualquier cambio en el system prompt de un bot corta su episodio ("New session: the bot's instructions changed."). Pasa a llegarle como nota al inicio de su próximo turno, en la misma sesión.

**Causa, verificada:** `bot_episode_start` (`turns/episode.rs`) compara un digest de todo el texto de `persona()` (`turns.rs`) y `decide()` devuelve `Cut::Persona` si difiere. Ese texto incluye la descripción del bot, sus rules, la descripción y rules del workspace, la lista de tools, la carpeta y `Place::line()` (`prompts.rs`): "Today is {date}. You work in {cwd}, on branch {branch}." Así, una rule nueva (del usuario o del propio bot), un cambio de rama o el primer turno de cada día cortan el episodio. En cuddles fueron 19 de 31 cortes.

**Dónde:**
- `bot_episode.rs`: `Episode.persona` (digest único) y `Cut::Persona`.
- `turns/episode.rs`: `bot_episode_start`.
- `turns.rs`: `persona()` y el encabezado del turno, que arma `working_set::with_turn` (ahí va la nota). Claude usa además `for_turn` al despachar.
- Codex manda el prompt en cada turno (`turns/codex.rs`): el texto guardado tiene que ser el que se manda.
- En Claude el prompt va por `--append-system-prompt` (`providers/claude.rs`): cambiarlo al relanzar rompe el prefijo del caché.

**Diseño:**
- El episodio guarda el texto del system prompt con que empezó (no solo su digest) y lo reusa tal cual si el proceso se relanza. Así el prefijo no cambia en ningún provider.
- Digest por parte: memoria del bot (tuyas y aprendidas, trabajo 9), descripción del bot, descripción y rules del workspace, tools, fecha, rama. Cada turno compara contra lo último que el bot ya vio.
- Cambió algo: una nota al inicio del turno, solo con lo cambiado. Las descripciones y las rules del workspace van completas y dicen que reemplazan a las anteriores; la memoria del bot (trabajo 9), como diff de entradas; la fecha y la rama, una línea. Formato según el trabajo 11.
- Lo que el bot cambió él mismo en este turno (una entrada de su memoria, su descripción) no se le repite: ya lo sabe (en Orca, `bot-turn-context.ts`; sin confirmar línea por línea).
- El prompt del bot avisa que estas notas pueden llegar y que mandan sobre su copia anterior.
- Al cortar por otra razón (modelo, carpeta, fallo, contexto lleno, caché frío), la sesión nueva parte con el prompt al día y sin notas.
- `Cut::Persona` deja de depender del contenido del usuario, pero se conserva un corte por versión de plantilla: si cambia el texto fijo de Crew (el trabajo 11, o cualquier actualización de Crew), el prompt congelado describiría cosas que ya no existen. Una constante de versión de la plantilla entra en el episodio; si difiere, se corta.
- Alcance: bots, y para las partes del workspace también subagentes y sesiones del usuario (ver correcciones abajo).
- Referencias: Orca (`src/main/bots/bot-turn-rules-update.ts`, `bot-turn-memory-update.ts`, `bot-turn-context.ts`, MIT); grok-bot congela el prompt y manda `<agent_profile_update>` (solo ideas); upcomputer guarda una huella por sesión y manda `<memory_update>` (`packages/tasks-server/src/bots/BotService.ts`, MIT).

**Correcciones (revisión final):**
- Fecha y rama salen del system prompt y pasan al encabezado de turno, que ya existe (`## This turn (block N)`, `working_set.rs`). Así no generan una nota diaria ni quedan obsoletas en un prompt congelado.
- Versión de plantilla: el digest del texto fijo renderizado sin contenido del usuario, calculado por código, no una constante manual (se olvidaría con cada cambio de `BOT`).
- `bot_episodes.persona` guarda solo el digest: migración nueva (la siguiente de `store.rs`) para guardar el texto, y un corte único al actualizar.
- `prompts::bot` aplica `fill` y `spell` sobre el texto entero: refactorizar para obtener las partes por separado.
- "Lo que el bot cambió él mismo en este turno": hoy no existe esa marca (las tools de `tools.rs` no la dejan). Definirla (por ejemplo, la tool registra la parte y el turno).
- "Tools" no es una parte con nota: no varía con conectores ni MCP dentro de un episodio.
- Cambios del workspace (descripción y rules) también llegan como nota a subagentes y sesiones del usuario, en su próximo mensaje (decisión del usuario): hoy solo Claude relee el prompt al relanzar, Codex lo ve al turno siguiente, y opencode y grok quedan con el prompt viejo. Para estas sesiones solo se comparan las partes del workspace; el resto del trabajo sigue siendo solo de bots.

**Terminado cuando:** tests cubren que una entrada nueva de memoria, un cambio en las rules del workspace, un cambio de rama y un cambio de día no cortan el episodio y llegan como nota; que la nota trae solo lo cambiado; que lo que el bot cambió él mismo no se repite; que un relanzamiento reusa el prompt guardado; y que un cambio de modelo sigue cortando.

## Trabajo 8: que el bot hable como en un DM

**Qué:** hoy el prompt del bot (`BOT` en `prompts.rs`) no dice nada de largo ni de tono, y explica tools y protocolos, así que el bot escribe informes. Agregar una sección de cómo habla.

**Método:** según la regla de trabajo sobre prompts. Leer las secciones de estilo de las referencias, extraer las ideas comunes y sintetizar una sección propia y corta, no una lista de reglas. Fuentes: grok-bot (`source/host/runner/system-prompt.ts`, "Tone" y "Reply length and shape"), duskbot (`server/reply-habits.ts`, `server/system-prompt.ts`, `server/group-voice.ts`), monocode (`crates/monocode-core/src/mono.rs`), Orca (`src/main/bots/bot-preamble.ts`) y el preset "concise" de opencodex (`gui/src/components/codex-set/presets.ts`). De grok-bot y duskbot no se copia texto.

**Ideas que se repiten** (insumo, no texto final):
- Hablar como una persona por chat, no como un informe; corto por defecto y en prosa.
- Un acuse es casi nada ("Listo").
- El resultado primero; sin repetir el pedido ni cerrar con resumen u ofrecimientos.
- El largo sigue al del mensaje del usuario.

**Diseño:**
- Archivos solo si el usuario los pide: entonces se hace y se adjunta o se enlaza (duskbot, `server/reply-habits.ts`: "asked for a file… make it and attach it"). No se manda contenido largo a un archivo por iniciativa propia. Decisión del usuario.
- Lo que vuelve de un subagente se cuenta igual: qué se encontró o qué quedó, sin pegar el result.
- No le menciona al usuario la mecánica interna de Crew (results, subagentes, sobres, episodios): "quedó listo el arreglo", no "según el result del subagente".
- Medible: con un bot de prueba, el largo medio de las respuestas en el chat baja claramente. Elige el corpus antes de cambiar el prompt.
- Marcador para no responder: si no hay nada que decir (un mensaje de otro bot que solo acusa recibo, una rutina sin novedades), la respuesta final es exactamente `NO_REPLY`. Crew lo detecta en código, tolerando negritas o un punto, y no lo muestra como mensaje del bot; a lo más una línea tenue en el chat. Ojo: el texto se transmite al transcript mientras el turno corre, así que no hay un punto único donde interceptarlo; hace falta marcar el bloque al cerrar el turno (`finish_turn` en `turns.rs`) y que la UI y el mock respeten esa marca. Referencias: Orca, `NO_REPLY` (`src/shared/bot-quiet-result.ts`, MIT); duskbot, `(pass)` (`server/silent-reply.ts`); monocode, `NOTHING_TO_REPORT` en su heartbeat.
- La respuesta puede partirse en varias burbujas cortas (decisión del usuario, revierte la anterior): el prompt explica cuándo y con qué separador, según el trabajo 16. grok-bot pide de 2 a 4 llamadas a su tool de envío; duskbot separa burbujas con `---`.

- Pasada final de lectura: con todos los trabajos hechos, leer entero el prompt que recibe un bot, un subagente y una sesión del usuario (`bot()`, `session()`, `user_session()`, `TERMINAL` y las instrucciones MCP) y dejar un test de snapshot de cada uno.

- `NO_REPLY`: reusar el flag `hidden` del bloque (`messages.rs`). Consumidores que deben respetarlo: el estado no leído, la notificación del sistema (`turnRuntime.ts`), la cola de historia de los bots (`working_set.rs`, hoy no filtra `hidden`) y `read_session`.
- Meta numérica: definir antes de cambiar el prompt el largo medio objetivo de las respuestas (por ejemplo, la mitad del actual en el corpus).
- Citas de duskbot: la de archivos no es literal (`reply-habits.ts`).

**Terminado cuando:** la sección está en `BOT`, los tests de `prompts.rs` que afirman el texto pasan, `NO_REPLY` no aparece como mensaje (con test de sus variantes), y la medición del corpus muestra la baja.

## Trabajo 9: una sola memoria, con entradas tuyas y aprendidas

**Qué:** las rules del bot pasan a ser su memoria: una sola lista donde cada entrada dice si es del usuario ("tuya") o aprendida por el bot. La descripción del bot (hoy "Instructions" en la UI) queda solo para quién es y qué hace. Decisión del usuario: rules y memoria son conceptualmente lo mismo; lo que las distingue es quién las escribió.

**Antecedente:** Crew ya tuvo "notes" (un texto separado por `§`) y las reemplazó por rules (comentario al inicio de `rules.rs`): el bot no podía editar una entrada puntual y guardaba ahí ids, precios y trabajo pendiente. La memoria conserva lo que arregló ese cambio (una fila por entrada, con id) y evita lo segundo con el dreaming y un tope.

**Modelo:**

| | Tuyas | Aprendidas |
|---|---|---|
| Quién las crea | El usuario en la UI, o el bot cuando el usuario se lo dice en el chat | El bot por su cuenta, o el dreaming (trabajo 10) |
| Quién las cambia | El usuario, o el bot si el usuario se lo pide | El bot y el dreaming |
| Peso | Mandan sobre las aprendidas | Ceden ante las tuyas |
| Tope | Sin tope, como las rules de hoy | Unas 200 entradas o 8.000 caracteres |

- Precedencia: el mensaje actual del usuario, luego las tuyas, luego las rules del workspace, luego las aprendidas. Hoy el prompt ya dice que las del bot ganan a las del workspace ("Yours win over the workspace's"); las aprendidas quedan bajo ambas. El prompt lo dice.
- Cuando el usuario dice en el chat algo que el bot debe recordar ("Spike es tuyo, crea o elimina sin preguntar"), el bot lo guarda como tuya en ese mismo turno, sin esperar al dreaming. Sin autonomía `full`, pasa por la tarjeta de confirmación del trabajo 12a; con `full`, se aplica y queda una línea visible en el chat para corregirlo si se entendió mal.
- Qué no va: progreso, trabajo pendiente, nada que caduque en días. Lo dice la descripción de la tool, con ejemplos.

**Dónde:**
- `rules.rs`: `bot_rules` tiene una columna `source`, pero no distingue usuario de bot (los dos escriben `'bot'`; solo `'notes'` es distinto). Agrega el origen: backfill fijo, todo lo existente pasa a propia del usuario, incluidas las de `notes`. Los ids no se migran: el prefijo (`r3`) se deriva al mostrar, así que basta cambiar cómo se muestra (`m3`) y aceptar `r3` un tiempo.
- La tool `rules` (`tools.rs`) pasa a `memory`: `add` con `origin`, `edit`, `remove`, y el bot no puede editar ni borrar una tuya salvo que el usuario lo pida en ese turno. `update_description` baja su tope a unas pocas líneas y su texto dice "quién eres y qué haces; las órdenes van a memory".
- El prompt (`prompts.rs`, sección "Your rules"): un solo bloque de memoria (tag según el trabajo 11) donde cada entrada lleva su id y su origen, con la precedencia escrita. La sección actual `### Your memory` habla de la conversación, no de esta memoria: renómbrala para que no choquen.
- La descripción se sigue inyectando, al inicio del prompt: es quién es el bot y su trabajo. Las aprendidas se presentan como notas a consultar, no como órdenes.
- UI del bot (`src/chrome/BotDialog.tsx`; la UI está en inglés, así que los nombres son "Description" y "Memory"): "Instructions" pasa a "Description", con ayuda "quién es y qué hace; la ven otros bots". "Rules" pasa a "Memory": una sola lista, sin separar por origen. Cada entrada lleva un badge que dice si es propia del usuario o aprendida, y las aprendidas muestran su fecha y de dónde salieron (el bot o el dreaming). Acciones: editar, borrar y, en una aprendida, "hacer propia". Un indicador del tope de las aprendidas. Los cambios de la última pasada del dreaming se pueden deshacer desde ahí.
- Primera conversación: un bot nuevo con la descripción vacía la redacta él mismo al terminar su primer intercambio con el usuario (quién es y qué hace, en pocas líneas) y le avisa en una línea qué guardó y que puede cambiarlo pidiéndoselo. Es la idea de Orca, que hace lo mismo con su `SOUL.md` (`src/main/bots/bot-preamble.ts`, reglas de "First run", MIT). Las instrucciones de primera vez van solo en ese turno, no en el prompt fijo.
- Las rules del workspace siguen siendo órdenes para todos; el trabajo 12b les da tools y deja clara la diferencia con la memoria del bot.
- Los cambios llegan a una sesión en curso como diff, con el trabajo 7.

- Confirmación: agregar, editar o borrar una entrada propia del usuario pasa por la tarjeta del trabajo 12a cuando no hay autonomía `full`. Las aprendidas no piden confirmación (decisión del usuario).
- La tool de memoria emite `session_changed` (u otro aviso) para que un diálogo abierto vea entradas nuevas, del bot o del dreaming.
- Tarjeta para la descripción (decisión del usuario): `update_description` sin autonomía `full` pasa por la tarjeta del trabajo 12a. La descripción que el bot redacta en su primera conversación no: la avisa en el chat y el usuario la corrige ahí.
- `update_description` declara un tope de 2.000 caracteres que no se aplica en código: aplícalo con el tope nuevo. La descripción de `rules` aún habla de un cupo que ya no existe.

**Sitios que señaló la revisión, todos cambian juntos:**
- CLI: `crew bots rules`, `crew bots set-description` y la ayuda del grupo (`crates/crew-cli/src/commands.rs`).
- `tools.rs`: la tool, su lista de nombres de bot, `REMOVED_TOOLS` (agregar `rules`), y `create_bot` ("written as instructions").
- `bot_episode.rs`: el texto "New session: the bot's instructions changed.".
- Protocolo: `Rule { id, body }` necesita origen y fecha (`crates/crew-protocol/src/lib.rs`, `src/lib/protocol.ts`), y su paso por `crates/crewd/src/lib.rs`, `src/lib/api.ts` y `useRules.ts`.
- UI: `RulesCard` en `SettingsSection.tsx` se comparte con el workspace; la memoria no debe cambiar la tarjeta del workspace.
- Mock: `dev/tauri-mock/transport.ts` (prefijos de id fijos). E2E: `e2e/new-bot.test.ts`.

**Correcciones (revisión final):**
- La protección de las propias va en código: el bot puede editar o borrar una propia solo si el usuario lo pidió en ese turno, verificable con `rules::typed_by_user`, y además pasa por la tarjeta del trabajo 12a sin autonomía `full`.
- La tool no emite `session_changed` y `useRules` lee una sola vez (`useRules.ts`): agregar el aviso y el refresco.
- Sitios que faltaban: `src/lib/rules.ts`, `WorkspaceProfileSections.tsx`, `workspaceProfile.ts`, `WorkspaceSettingsPage.tsx`, `docs/ARCHITECTURE.md`. La CLI (`crew bots rules`) sale de la spec de la tool en `tools.rs`, no de `commands.rs`.
- Primera conversación: nada detecta hoy que es la primera; definir la señal (por ejemplo, descripción vacía y ningún turno previo del usuario).
- La carpeta del bot ("Your folder, for anything you want to keep", `prompts.rs`) se solapa con la memoria: el prompt dice que lo que debe recordar va a la memoria y la carpeta es para archivos.
- La línea visible "Guardé: …" lleva `kind` `quiet` o `note` según la tabla del trabajo 0.

**Terminado cuando:** la migración conserva las rules como tuyas con sus ids; tests cubren la tool (orígenes, la protección de las tuyas, el tope de las aprendidas), el bloque único del prompt con su precedencia, y que un cambio llega como diff sin cortar el episodio; la UI muestra la lista única con su badge y edita ambas.

## Trabajo 10: dreaming, el bot mejora su memoria solo

**Qué:** una pasada por bot, de noche, que lee lo que pasó desde la anterior y mejora su memoria sin pedir permiso: agrega lo aprendido, fusiona duplicados y quita lo viejo o contradicho. Decisión del usuario: autónomo.

**Dónde:**
- Programación: el scheduler (`scheduler.rs`) solo despierta turnos de bots por rutinas. El daemon sí tiene tareas periódicas propias (`crates/crewd/src/lib.rs`): el dreaming se engancha ahí.
- Llamada fuera de la conversación: `titles.rs` ya le pide algo a un modelo barato del provider sin tocar la sesión; es el precedente.
- Qué escribió el usuario: `rules::typed_by_user`.

**Diseño:**
- Corre una vez por noche por bot, solo si hubo turnos del usuario desde la última pasada. Si el equipo estaba apagado, corre al despertar.
- Entrada acotada: lo que escribió el usuario y las respuestas del bot desde la última pasada, hasta unos 40.000 caracteres, más la memoria actual numerada. Sin tools.
- Salida: operaciones en JSON (add, edit, remove por id) que Crew valida y aplica en una transacción. Nunca texto libre que reemplace la memoria.
- Topes por pasada: 6 entradas nuevas como máximo y quitar como mucho 1/5 de las aprendidas. Solo crea y edita aprendidas: las tuyas no las toca nunca. Si una aprendida contradice una tuya, la borra. Una entrada nueva cita una frase textual del usuario y Crew verifica que esa frase esté en la conversación leída en la pasada (idea de duskbot).
- No escribe entradas que parezcan credenciales (usuario y contraseña, tokens, claves) y no toca las que ya existen: son propias del usuario.
- Aprende también cómo le gusta al usuario que le respondan (largo, tono, formato). Eso alimenta el trabajo 8 sin tocar el prompt.
- No toca la descripción ni las entradas tuyas. Lo que aprende va a las aprendidas, que también se cargan en cada turno.
- Cada pasada deja una nota con `kind` `quiet` en el chat del bot ("Memoria ordenada: 3 cambios") y una fila de historial con deshacer.
- Se apaga sola tras 10 fallos seguidos (Orca, `bot-look-around-failures.ts`) y lo dice en el chat. Ajuste por bot para apagarlo.
- Alcance inicial: Claude y Codex. En Claude necesita un lanzador de un solo uso propio: `claude -p --output-format json`, sin tools (un hook `PreToolUse` que niega todo por `--settings`, obligatorio porque con autonomía `full` el bot corre con `--dangerously-skip-permissions`), con su propio token y sin llamar a `agent_env` (emite un `CREW_TOKEN` nuevo y le corta el suyo al CLI vivo). `titles.rs` no sirve de precedente en Claude: es un control request que no acepta prompt libre ni devuelve JSON. En Codex se adapta el camino de `titles.rs`. opencode y grok quedan fuera por ahora.
- Hora fija: 3 AM local (como OpenClaw y Orca, que corre entre 3 y 8 AM), o al despertar el equipo si estaba apagado. Hay tareas periódicas del daemon en `crates/crewd/src/lib.rs` donde engancharlo.
- Faltaban: tabla de historial de pasadas (para deshacer), columna por bot (activado, fallos seguidos), protocolo, UI y mock.
- Modelo: el del provider del bot, a esfuerzo bajo. Para Claude y Codex, el modelo barato que ya usa `titles.rs` (haiku y el más barato de Codex); para opencode y grok no hay uno definido, así que se usa el modelo del bot. Orca usa el agente del propio bot. El uso no se puede anotar al bot (no existe uso por bot): regístralo en la traza.
- Referencias: Orca, "Tidy-up" (`src/main/bots/bot-memory-tidy-up.ts`, `bot-memory-tidy-up-runner.ts`, `bot-memory-ops.ts`, MIT; su variante principal devuelve bloques completos y la variante `bot-memory-ops.ts` devuelve operaciones); duskbot, DREAM (`server/memory-dream.ts`); grok-bot, síntesis con verificador (`source/host/extensions/memory/memory-synthesis-service.ts`). El tweet de referencia solo describe la versión de OpenClaw: a las 3 AM promueve las notas del día a `MEMORY.md`.

**Terminado cuando:** tests cubren que sin turnos nuevos no corre, que las operaciones se validan (ids, topes, cita textual, entradas del usuario intactas), que una salida inválida no cambia nada, que deshacer restaura, y que se apaga tras los fallos. Una corrida real sobre un bot con historia deja cambios razonables.

## Trabajo 11: tags en vez de títulos en todos los prompts que Crew inyecta

**Qué:** decisión del usuario: todo prompt que Crew inyecta se estructura con tags (`<rules>…</rules>`), sin títulos markdown. Nada de mezclar las dos formas.

**Dónde:**
- `prompts.rs`: `BOT`, `SESSION`, `BOT_PROCESSES`, `BOT_BROWSER`, `SESSION_PROCESSES`, `SESSION_BROWSER`, `workspace()` y `user_session()` (el bloque del workspace que reciben también las sesiones del usuario).
- `rules::lines` y lo que arma las rules del bot y del workspace.
- Los sobres de `mailbox.rs` (`envelope`, `report_envelope`, `question_envelope`, `approval_envelope`), que hoy abren con `## Message`, `## Report`, etc. (`## Report` pasa a `<result>`, trabajo 4). El prompt del bot y las descripciones de tools en `tools.rs` y `session_tools.rs` los nombran por esos títulos: cambian juntos.
- Las notas de los trabajos 7 y 9 y el encabezado de turno de `working_set` (incluido `## The conversation so far`, la cola de un episodio cortado).
- `TERMINAL` en `prompts.rs` (lo que reciben las sesiones del usuario) y las instrucciones MCP del subagente en `tools.rs`: ambas nombran `## Message`.
- `prompts.rs` corta el prompt con `split("\n### Crew tools")` cuando no hay tools: es código que depende de un título y hay que cambiarlo.
- Las rutinas llegan como `[routine] "…"` (`routine.rs`), no bajo un título, aunque `BOT` las nombra así.
- Las descripciones de tools no nombran los sobres por título (dicen "envelope"); los que sí: `BOT`, `SESSION`, `TERMINAL` y las instrucciones MCP del subagente.
- Tests: unos 95 asserts sobre textos, sobre todo en `prompts.rs`, `session_tools.rs` y `turns.rs`; también `src/lib/transcriptRows.test.ts` y `docs/ARCHITECTURE.md`.

**Diseño:**
- Sin prefijo `crew_` (decisión del usuario: el prompt no debe repetir "crew"). Para no chocar con los CLIs basta evitar los prefijos que Claude y Codex ocultan (`<agent-message`, `<skill>`, `<external_`…) y agregar en grok la excepción para los tags propios, con un test por provider.
- Nombres fijos en snake_case, uno por capa, documentados en un solo lugar de `prompts.rs`. Propuesta: `<bot>`, `<session>`, `<workspace>`, `<workspace_rules>`, `<bot_description>`, `<memory>`, `<tools>`, `<processes>`, `<browser>`, `<how_you_talk>`; para notas, `<description_update>`, `<workspace_update>`, `<memory_update>`, `<context_update>` (fecha, rama); para sobres, `<message>`, `<result>`, `<question>`, `<approval>`, `<routine>`, con quién y su id como atributos.
- Poco anidamiento: un nivel bajo el bloque raíz.
- El contenido del usuario o del bot (rules, descripciones, memoria, cuerpos de mensajes) puede traer texto que parezca un tag de cierre. Neutralízalo al armar el prompt (por ejemplo, `</rules>` se escribe `<\/rules>`), con test.
- Las notas del trabajo 7 nombran el bloque que reemplazan: "this `<workspace_rules>` replaces the one in your instructions".
- El texto de las instrucciones no cambia de fondo: solo su forma. Cualquier mejora de contenido va en su propio trabajo.
- Referencias: upcomputer (`<upcomputer_bot>`, `<memory_update>`), monocode (`<monocode_context>`), grok-bot (`<agent_profile_update>`). La guía de prompting de Anthropic recomienda tags para separar instrucciones de datos.

- Riesgo, acotado: los lectores de historia tratan un mensaje de usuario que empieza con `<` como texto inyectado por el CLI. `session_history/grok.rs` lo descarta (y `provider_session.rs` lo usa en vivo para saber si hay conversación); `session_history/claude.rs` y `codex.rs` ocultan ciertos prefijos. Un turno que empieza con `<message …>` podría desaparecer de la historia. Claude y Codex ocultan solo una lista cerrada de prefijos (`<agent-message`, `<skill>`, `<external_`…), así que basta con no usarlos; grok descarta todo lo que empieza con `<` y necesita una excepción para los tags de Crew. Un test por provider.
- Hoy no hay ningún escape (`rules::tidy` solo junta espacios). La neutralización cubre también los atributos (un nombre de bot con comillas).
- Transición aceptada: los subagentes y sesiones en curso conservan su prompt viejo (en opencode y grok queda congelado) y recibirán sobres con tags. Pasa una vez.
- Elección propia: solo upcomputer y monocode estructuran el prompt con tags; grok-bot y t3code usan títulos y reservan los tags para las notas. Usar solo tags es decisión del usuario.

**Correcciones (revisión final):**
- Grok es riesgo de pérdida de datos, no solo de historia oculta: una sesión cuyos mensajes empiezan con tag cuenta como sin conversación y puede limpiarse como desechable (`session_history/grok.rs`, `provider_session.rs`, `session.rs`). La excepción en grok va primero, con test, antes de emitir cualquier tag.
- Sitios y tests que faltaban: `scheduler.rs` (texto de la rutina), `e2e/worktree-handoff.test.ts` (su sanitizador borra tags y atributos), tests en `mailbox.rs`, `working_set.rs`, `turns/episode.rs`, `providers/mod.rs`.
- Las etiquetas de la cola de historia (`[#N…]`, `[you]`, `[crew]` en `working_set.rs`): pasan a atributos de un tag por bloque, o quedan como están dentro de `<history>`. Decide una y aplícala igual en todos.
- Reemplazar el `split("\n### Crew tools")` por armado condicional (hoy una descripción que contenga ese texto corta el prompt).
- Compatibilidad: la UI no parsea los sobres y el store guarda la carta cruda (`turns.rs`), así que no hay bloques guardados que migrar.
- Este trabajo también baja las apariciones de "Crew" a una por prompt (excepción a "solo forma"), con el test del 0b.

**Terminado cuando:** ningún prompt inyectado tiene títulos markdown (un test lo revisa sobre `bot()`, `session()`, `user_session()` y los sobres), el contenido con tags de cierre queda neutralizado, y los tests que afirman textos de prompts y sobres pasan actualizados.

## Trabajo 12a: confirmaciones pendientes

**Qué:** el mecanismo de tarjeta para que el usuario confirme o rechace un cambio que pide un agente sin autonomía `full`. Lo usan la memoria (trabajo 9) y las tools del workspace (12b).

**Diseño:**
- No bloqueante: la tool responde de inmediato "pendiente de tu confirmación" y se aplica al confirmar, revalidando contra el estado de ese momento. El desenlace le llega al agente como nota en su próximo turno. (El patrón de `browser_access.rs` no sirve: cada llamada espera 35 a 55 s y el shim `crew mcp` corta a los 20 s.)
- Sin usuario presente (un turno de rutina, `scheduler.rs`): queda pendiente igual, sin caducar sola.
- Tabla de pendientes, tipo de protocolo, tarjeta en el chat, mock y caducidad manual (el usuario la descarta).
- `caller.full_autonomy()` ya existe (`caller.rs`). Las tools de Crew están preaprobadas en el CLI (`turns.rs`, "Crew's own tools are pre-approved"): la confirmación vive en el despachador de Crew, igual en los cuatro providers.
- Autonomía: `Autonomy::parse` lee los `ask` y `edits` guardados como auto (`providers/runtime.rs`), así que no hay migración. La tarjeta reusa lo que rehízo 13de026d (`ApprovalCard.tsx`, `UserAsked` en `store.rs`). Verificar al empezar si `browser_access.rs` sigue como se describe arriba tras 814ddd2a.
- Referencia: duskbot, tarjetas de perfil revalidadas al confirmar (`submit()` en `server/profile-requests.ts`).

**Terminado cuando:** tests cubren crear un pendiente, confirmarlo (aplica revalidando), rechazarlo (no cambia nada), que con `full` no hay tarjeta, y que el agente recibe el desenlace.

## Trabajo 12b: cada orden en su lugar, del workspace o del bot

**Qué:** el bot distingue una orden para todo el workspace de una solo para él, y puede guardar las dos. Hoy, si el usuario le dice a un bot "nunca hagas push al remoto sin mi confirmación", el bot la guarda como propia aunque vale para todos; y una sesión del usuario no puede guardar nada en el workspace porque ninguna tool lo permite (`rules.rs`: las rules del workspace las escribe solo el usuario).

**Diseño:**
- Tools nuevas para la descripción y las rules del workspace, con la misma forma que las del bot (add, edit, remove por id). Las tienen los bots y las sesiones del usuario; los subagentes no.
- El agente puede sugerir guardar algo ("¿lo dejo como regla del workspace?"), pero el usuario confirma. Se usan solo cuando el usuario lo pide en la conversación, o confirma tras una pregunta. Nunca por iniciativa propia. Es la regla de upcomputer para `instructions_update`: "Call only when the user explicitly asks… never on your own initiative, and never to record a preference the user stated only for the current work" (`packages/tasks-server/src/tools/TaskToolDefinitions.ts`, MIT).
- Confirmación con widget: si la sesión o el bot no tiene autonomía `full` (desde 13de026d hay dos: Auto y Full), la llamada no se aplica sola; Crew muestra una tarjeta para confirmar o rechazar. Aplica a estas tools y a guardar una entrada propia del usuario en la memoria del bot (trabajo 9); las aprendidas no piden confirmación. Ojo: hoy las tools de Crew están preaprobadas y nunca generan tarjeta (`turns.rs`, comentario "Crew's own tools are pre-approved"). La confirmación tiene que vivir en el despachador de tools de Crew para que funcione igual en los cuatro providers. El mecanismo es el del trabajo 12a.
- Cómo elige el lugar: no con reglas sueltas sino con un criterio corto en un solo lugar, siguiendo la regla de trabajo sobre prompts. t3code lo resuelve con un bloque que dice qué tool usar en qué contexto, empezando por cuándo no usar ninguna (`packages/provider-core/src/server/orchestrationInstructions.ts`). Para Crew, el criterio va en las descripciones de las dos tools (cada una dice qué va en ella y qué va en la otra), una línea en el prompt del bot y otra en `TERMINAL`, que es lo único de Crew que leen las sesiones del usuario (`Caller::Terminal`, audiencia `SESSIONS` en `tools.rs`). Contenido del criterio: si la orden es sobre cómo debe trabajar cualquiera en este workspace (git, commits, idioma, cómo informar), va al workspace; si es sobre el trabajo o la forma de ser de este bot, a su memoria. Si duda, elige y lo dice: la tarjeta de confirmación (o, con `full`, la línea visible "Guardado para todo el workspace: …") muestra el destino, para que el usuario lo cambie si no era ahí.
- En el prompt, cada bloque dice de quién es y a quién aplica: el del workspace "para todos los que trabajan aquí: tú, los otros bots, los subagentes y las sesiones del usuario"; la memoria, "solo tuya". Nombres de tag según el trabajo 11.
- El cambio llega a los bots como nota en su próximo turno (trabajo 7). Los subagentes y las sesiones del usuario también lo reciben como nota en su próximo mensaje (trabajo 7).
- La UI del workspace: "Instructions" pasa a "Description", con ayuda "qué es este proyecto; las órdenes van en Rules", igual que en el bot (trabajo 9).
- Referencias: grok-bot deja que el agente escriba en la memoria de proyecto, compartida, con `scope: "project"` (`source/host/runner/tools/sand-state-tool.ts`); upcomputer, con `instructions_update` y revisión esperada, historial y revert. Orca y duskbot no tienen capa de workspace para bots.

**Terminado cuando:** tests cubren las tools (permisos por tipo de sesión, add, edit, remove), la tarjeta sin `full` (confirmar aplica revalidando, rechazar no cambia nada, con `full` no hay tarjeta), que el prompt rotula cada bloque con su alcance, y que un cambio del workspace llega como nota a un bot en curso. Un caso real: "nunca hagas push sin mi confirmación" dicho a un bot termina en las rules del workspace.

## Trabajo 13: `read_session` también para subagentes

**Qué:** un subagente puede leer cualquier sesión de su workspace, como ya pueden los bots y las sesiones del usuario. Hoy no puede: la audiencia de `read_session` es `PARENTS` (`tools.rs`, bot, terminal y usuario, sin `child`). Pasó en la práctica: para que un subagente revisara una conversación hubo que volcarla a un archivo. Además el trabajo 2 le dice al bot que parta un subagente nuevo y le pase lo necesario; con esto el nuevo puede leer al anterior él mismo.

**Diseño:**
- Solo lectura y con los mismos topes que ya tiene (`max_bytes`, cursores). Sin cambios en qué devuelve.
- Lo que un subagente lee no avanza el "visto" de nadie: hoy solo la sesión a la que reporta un subagente avanza lo que vio de él (`read_session`, comentario sobre `since`). Mantén esa regla.
- Referencias: t3code da a sus hilos `t3_thread_read` con un tope de 30 KB por lectura (`apps/server/src/mcp/OrchestratorMcpService.ts`); Orca, `worker-read` con 40 mensajes por defecto (`worker-transcript-payload.ts`).
- Actualiza el prompt del subagente (`SESSION` en `prompts.rs`) y sus instrucciones MCP en `tools.rs` para nombrarla, sin agrandar el presupuesto de largo.

**Terminado cuando:** un test muestra que un subagente lee otra sesión del workspace, que no lee una de otro workspace, y que no avanza el cursor de sesiones que no lanzó. Con el trabajo 14, un subagente que lee a su propio hijo sí lo avanza, como hoy un bot (`session_tools.rs`): el test distingue los dos casos.

## Trabajo 14: subagentes que pueden delegar, guiados por prompt

**Qué:** un subagente puede usar `delegate` como un bot. `start_session` y `start_sessions` no: crean pestañas visibles para el usuario (decisión del usuario). Se quita el bloqueo en código (`depth_one` en `session_tools.rs`, "Decision 28") y no se pone límite de profundidad. Decisión del usuario, siguiendo a t3code.

**Diseño:**
- La guía va en el prompt: un subagente hace el trabajo él mismo y solo lanza otros si su encargo lo pide. t3code lo dice así: "As a subagent or child, do the work yourself. Start no subagents unless your task says to." (`packages/provider-core/src/server/orchestrationInstructions.ts`). t3code no lo impone en código ni tiene límite de profundidad; duskbot y Orca sí ponen tope (4).
- Subagentes nativos frente a `delegate`, también como t3code: la herramienta nativa del CLI (`Agent` de Claude, `spawn_agent` de Codex) cuando el hijo usa el mismo provider y modelo sin ajustes; `delegate` para otro provider o modelo, ajustes pedidos o un worktree aparte. Va en la descripción de `delegate` (junto con el trabajo 2) y en el prompt del subagente. Nadie quita las herramientas nativas salvo zeron, como ajuste opcional.
- El resultado de un nieto le llega a su padre, no al bot. Detener a un subagente ya detiene a sus hijos primero (`stop_session`).
- La autonomía de un hijo sigue siendo a lo más la de su padre.
- `docs/ARCHITECTURE.md` dice "subagents work at depth one": actualizar.

**Correcciones (revisión final), necesarias antes de habilitarlo:**
- Entrega del result: hoy `note_starter` y `report_letter` (`turns.rs`) mandan al padre el final de todo turno que no inició el usuario. Un subagente que delega sin `wait` mandaría un result prematuro y otro cuando su hijo lo despierta. Diseño: el result sube solo cuando el subagente termina un turno sin hijos corriendo.
- El prompt del nieto llama "a bot" a su padre (`turns.rs`, cerca de `child_prompt`): corregir para un padre subagente.
- `woken_by_reports` excluye subagentes (`session_tools.rs`): incluirlos.
- Un subagente padre no puede aprobar lo de su hijo (`may_decide` en `session_tools.rs` solo acepta `Caller::Bot` y `Caller::Terminal`): habilitarlo con la misma regla de autonomía. Desde 13de026d las preguntas de un hijo ya van a su padre y las aprobaciones solo si el padre tiene `full`; `turns.rs` ya acepta un padre subagente (`driven` devuelve `Child`) y `acts_on` ya funciona vía `is_parent`, pero `may_decide` niega a `Caller::Child`: al quitar `depth_one`, la aprobación de un nieto con padre subagente en `full` se marcaría `asksOf = "parent"`, se ocultaría al usuario y el padre solo podría negarla. El arreglo de `may_decide` y de `woken_by_reports` va en el mismo commit que quita `depth_one`, con test de aprobación a profundidad 2.
- La pausa tras 20 turnos seguidos iniciados por cartas (`prompts.rs`) puede frenar cadenas largas: revisar si aplica a subagentes. Además, un subagente intermedio en pausa manda las preguntas de sus nietos al usuario (`is_stalled` en `turns.rs`).
- Interacción con el trabajo 3: "el bot ve el contexto del subagente" pasa a "quien lo lanzó lo ve".

**Terminado cuando:** tests cubren que un subagente delega, que el resultado del nieto llega al hijo, que detener al hijo detiene al nieto, y que la autonomía no sube.

## Trabajo 15: un MCP nuevo sin reiniciar, y sin aviso

**Qué:** cuando el usuario agrega o cambia un servidor MCP en la config del CLI, las sesiones abiertas lo toman solas antes de su siguiente mensaje, sin `/reload` y sin escribir nada en el transcript (decisión del usuario).

**Hoy:** los conectores propios de Crew se aplican solos con `mcp_set_servers` (`providers/claude.rs`), pero ese mensaje lleva solo el servidor de Crew y sus conectores: no sirve para los servidores del usuario. Crew no lee `~/.claude.json` ni `.mcp.json`. Un servidor agregado en la config del CLI solo se toma con `/reload` (`turns.rs`, rama de reload por provider).

**Dónde:** la rama de `/reload` de `turns.rs` (Claude: `reload_plugins`, `reload_skills`, `mcp_status`), `turns/codex.rs` (`config/mcpServer/reload`), `turns/opencode.rs` (`location/reload`), el despacho de un mensaje en `turns.rs`, y el panel de MCP (`turns/mcp.rs`, `mcp_list`).

**Diseño:**
- Huella de los archivos de config de MCP de cada provider (Claude: `~/.claude.json`, `.mcp.json` del proyecto; Codex: su `config.toml`; los que correspondan a opencode y grok). Si cambió desde el último despacho de esa sesión, ejecutar en silencio el mismo reload de `/reload` antes de despachar.
- Verificar primero que en Claude `reload_plugins` relee los servidores de `~/.claude.json` y `.mcp.json`. Si no, relanzar el CLI con resume, solo cuando no tiene comandos en segundo plano ni aprobaciones abiertas (relanzar los mata).
- opencode es un servidor compartido y su reload se niega con preguntas pendientes (`turns/opencode.rs`): en ese caso esperar al siguiente mensaje.
- Servidores de `.mcp.json` de proyecto que Claude pide aprobar: no saltarse esa aprobación; si Claude la pide, se ve en el panel de MCP.
- Bots: hoy quedan fuera del reload (`turns.rs`); incluirlos con la misma huella, sin nota.
- Costo: cambiar las tools reescribe el caché completo de cada sesión abierta en su siguiente mensaje. Aceptado, pero decirlo en el texto de ayuda o en la documentación.
- Sin nota en el transcript. Si falla, el estado se ve en el panel de MCP.
- Referencias: Orca usa botones manuales (Reconnect, interruptor por servidor); duskbot relanza entre turnos cuando cambian sus servidores (`server/drivers/claude.ts`, `argsKey`); grok-bot redescubre en cada turno. Ninguna lo hace automático para Claude.

**Terminado cuando:** con una sesión abierta de cada provider, agregar un servidor a su config hace que el siguiente mensaje lo tenga, sin nota; tests de la huella y de los caminos de Claude y Codex; y la verificación de `reload_plugins` queda escrita.

## Trabajo 16: las respuestas de los bots en burbujas

**Qué:** lo que escribe un bot se ve en burbujas a la izquierda, como un DM, y el bot puede partir su respuesta en varias burbujas cortas. Hoy la prosa de un agente va sin contenedor (`.crew-md-prose` en `src/index.css`, `padding: 0`), así que una respuesta larga es un bloque de texto pegado, sin jerarquía ni separación entre mensajes. Decisión del usuario, por legibilidad.

**Hoy:**
- `groupRuns` (`src/lib/markdownRuns.ts`) ya parte cada mensaje en corridas de prosa y bloques anchos (código, citas, tablas, reglas, imágenes). Que la prosa no lleve burbuja fue una decisión (commit 48f62c97, `index.css`: "prose sits flush on the canvas, as ChatGPT and Grok set it… not a bubble"). Este trabajo la revierte solo para bots. Los comentarios desfasados son los de `Markdown.tsx` ("Prose sits in a bubble on the left") y otro en `index.css`.
- `.crew-bubble.is-from-bot` en `index.css` no tiene uso: es CSS muerto, borrarlo o reusarlo aquí.
- La vista de hilo ya pinta las cartas en burbuja (`.crew-thread-bubble`, `Thread.tsx`): es la base visual a reusar, no un estilo nuevo.
- Un `---` en una línea propia hoy es un bloque ancho (`RULE`).

**Diseño (propuesta, se cierra con el prototipo):**
- Solo bots. Subagentes y sesiones siguen en columna: su salida es trabajo, con código y diffs. Hoy el render no lo sabe: `ChatSession` es `{ id, provider }` (`chat/context.ts`, se llena en `DefaultChatSurface.tsx`) y `AssistantMessage` solo recibe el bloque (`Rows.tsx`). El dato existe como `session.kind === "bot"` (`TurnChat.tsx`). Agregar `bot` al contexto y pasarlo como prop desde `Rows.tsx` hasta `Markdown` y `groupRuns`; no leerlo dentro de `Markdown`, porque `Thread.tsx` reusa `AssistantMessage` dentro de `.crew-thread-bubble` y quedaría burbuja dentro de burbuja. `AgentAnswer` y la vista de un subagente abierta en el chat de un bot quedan en columna.
- Por qué `---`: la línea en blanco haría una burbuja por párrafo y separaría una lista de su frase introductoria; una marca propia se vería literal donde no se procese; `---` se degrada a una regla en cualquier otro render. Hoy `RULE` solo cuenta tras línea en blanco ("texto\n---" es un título setext): en chat de bot, toda línea que cumpla `RULE` corta, con o sin blanco antes. Decidir si `***` y `___` también cortan.
- Cada corrida de prosa es una burbuja. Los bloques anchos siguen a todo el ancho, fuera de la burbuja, como hoy.
- Varias burbujas: el bot las separa con una línea `---`, como duskbot. En el chat de un bot esa línea corta la burbuja en vez de dibujar una regla. Un texto entre llamadas a tools ya es otro bloque y lleva su propia burbuja.
- El prompt (trabajo 8) dice cuándo partir: una idea por burbuja, pocas burbujas, nunca una lista partida en pedazos. Compensa los bytes según el trabajo 0b.
- Donde no hay burbujas, el separador no se ve como `---`: notificación del sistema (`turnRuntime.ts`), copiar la respuesta, `read_session` y la cola de historia (`working_set.rs`). Decidir en cada uno si se une con línea en blanco.
- Mensajes viejos: se ven en burbuja sin migración, porque es render.
- Casos a revisar en el prototipo: streaming (la burbuja crece y nace otra al llegar el separador), una burbuja de una línea, respuesta solo de código, una burbuja muy larga, ancho angosto, tema claro y oscuro, `NO_REPLY` oculto (trabajo 8), búsqueda en el chat (`ChatFind.tsx`), la última línea en streaming si son solo guiones (retenerla para que no parpadee "--" ni un título), respuestas viejas con `---` entre secciones (pasan a ser corte), una respuesta larga con títulos y listas en una sola burbuja, un turno con diez llamadas a tools (una burbuja por narración), bots en Codex, Grok u opencode que ignoren la instrucción, selección de texto que cruza burbujas y el pie de copia (`TurnFooter`) con el texto entero.
- El separador es solo para respuestas al usuario: no en cartas a otros bots ni en encargos de `delegate`.

**Método:** prototipo primero (skill `prototype`) en el design app con casos reales de un bot. Se implementa cuando el usuario aprueba cómo se ve.

**Terminado cuando:** tests de `groupRuns` para el separador y su convivencia con bloques anchos; un e2e con un bot que responde en tres burbujas; la notificación y la copia no muestran `---`; y el usuario revisó las pantallas en el design app.

## Por confirmar con el usuario

- Lo que master manda al usuario de un subagente (trabajo 0, punto 7): aprobaciones sin `full`, preguntas con padre en pausa, y el permiso del navegador. Se deja como está; el usuario lo confirma en la revisión final.
- Detalle de master fuera del plan: `protocol.ts` dice que un `asksOf` ausente significa "preguntó al padre", pero `TurnChat.tsx` y `backgroundPanel.ts` lo tratan como del usuario.

## Fuera de alcance

- Keep-warm del caché de los bots (trabajo 6).

- Pendientes de la rama `agent-beats` que no entran en el trabajo 0: el estado del caché en el indicador de contexto de las sesiones, y mostrar los comandos de opencode (hoy ocultos).

- Un lugar para secretos de los bots (usuarios y contraseñas de prueba). Hoy viven en rules, viajan al provider en cada turno y quedan en los transcripts. El vault de Crew (`connectors/vault.rs`) guarda solo tokens de conectores.

- Keep-warm para codex, opencode y grok. Ninguna referencia lo hace, y cada uno necesitaría su propia forma de hacer un fork sin persistir.
- Topes para codex, opencode y grok. El trabajo 1 es solo Claude; el 3 y el 4 aplican a todos.
- Modelo más barato por defecto para subagentes.

## Cómo medir después

- Transcripts de Claude: `~/.claude/projects/-Users-rogazth-Developer-cuddles*/*.jsonl`. Suma `usage` por request de cada mensaje `assistant`, sin duplicar por `message.id` más `requestId`.
- Traza del daemon: `~/Library/Application Support/Crew/trace/crewd.ndjson*`, eventos `bot.episode_carried`, `bot.episode_cut` y `bot.cache_read`.
- Qué subagente es de qué bot: tabla `sessions` de `crew.sqlite3` (`parent_id`, `provider_session_id`), abierta en solo lectura.
- Señal de éxito: la parte de requests con más de 300k de contexto cae cerca de cero, el gasto por subagente baja del orden de 40%, y los cortes de bots por "instrucciones cambiadas" desaparecen (trabajo 7).
