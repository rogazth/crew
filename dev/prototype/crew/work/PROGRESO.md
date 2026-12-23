# Progreso

Una fila por pedido de `AUDITORIA.md` sección 1 y 2. Estado: Bien, A medias, Falta, Ver. Captura: ruta que lo prueba. Sin captura no está hecho.

## Plan

**Ronda 0, base** (seguida, toca todo)
- B1 JS partido por superficie + `kit/kit.js` + `KIT.md`. Sin cambio visual. *Hecho, comparación limpia (solo ruido de tiempo).*
- Bc `tools/check.mjs` con modo rápido y `--all` (32 combinaciones, One/Places, lista/caras, ancho/angosto). *Hecho: rápido ~1 min, --all ~5 min, salida en shots/check.*
- B2 CSS partido por superficie + `kit/kit.css`, sin cambio visual. *Hecho, comparación 0 diferencias; `.row` y piezas compartidas quedan en kit.css.*
- B3 Hanken sola, fuera selector de fuentes, fuera descripciones, Inset sin halo. *Hecho y mirado (work/b3/after). Subtítulos de 257 a 0 reales. Hanken no trae tnum pero sus cifras ya son de ancho fijo. A 1.25x en Linux el espaciado se ve irregular ("T heme"); a 3x está bien, es el rasterizado.*
- B4a kit de controles y B4b kit de contenedores. *Hecho y mirado (work/b4a, work/b4b). B4b arregló Settings > Usage. Dropdown de workspaces ya con punto y check en la misma columna.*
- Snapshot del fin de la base: work/snap-base.
- Settings > Usage y la barra angosta pasan a R1e y R1a.
- Reglas de superficie que preguntan por layout (lista en KIT.md): las mueve o resuelve R1a.

**Ronda 1, secciones 1 y 2 de la auditoría** (en paralelo, cada agente dueño de sus archivos). *Entregada y mirada el 23-12. Encargos en work/briefs/. state=stress agregado. Herramientas nuevas: tools/globals.mjs y tools/acts.mjs (choques de nombres entre archivos). Críticos en curso: work/r1/critic-shell, work/r1/critic-pages.*
- R1a Ventana y materiales: 4 layouts contra refs con medidas, Flat, Floating oscuro, Island en Settings y Places, Frosted, Liquid, Grain, fondo propio.
- R1b Sidebar: dropdown de workspaces, arrastrar, peso visual, collapse, botón agregar, Less, uso, doble resaltado.
- R1c Tabs y right panel: tabs del centro (reabrir, scroll, grupos), X en hover, desvanecido, extensión, archivos, tabla, browser, terminal, sin Document/Table/Picture.
- R1d Composer y chat: composer vs ref, bandeja con subagentes, model picker sin descripciones y con todos los providers, permisos con tooltip, un solo primario (Book y Keep).
- R1e Settings: todas las páginas, connectors, machines, usage, shortcuts editables, desde `work/legacy/prefs.js`.
- R1f Dialogs: workspace (seis secciones, enlazar carpeta o repo), New workspace como la app, New bot y editar bot.
- R1g Routines, Services y Library: subvista con breadcrumb y Escape, borrador con Create y Cancel, servicio con estados y error, Library con abrir, buscar y carpeta.
- Cada uno: quitar o hacer todo lo que hoy responde con aviso ("Not part of this prototype", noop) en su superficie.
- Crítico de ronda 1, que no escribió nada. Luego yo mirando.

**Ronda 2, sección 3**: chat vivo, sesiones y bots, browser y archivos, buscador, estados del sistema. Crítico al final.

## Estado por pedido

| Área | Pedido | Estado | Captura |
|---|---|---|---|
| Ventana | Cuatro layouts como affectUI | Bien, medido | work/r1/window/sbs/*.png |
| Ventana | Flat: tabs del right panel blancos | Bien | work/r1/window/st/ptabs.png |
| Ventana | Floating: hojas blancas, oscuro | Bien (oscuro: hoja un paso más clara, decisión del agente) | work/r1/window/st/B-dark3.png |
| Ventana | Island: fondo solo en islas, también Settings y Places | Bien | work/r1/director/d-grain-places.png |
| Ventana | Frosted, Liquid, Grain con carácter | Bien | work/r1/window/st/, work/r1/director/c-frosted-dark.png |
| Ventana | Grain sin apagar el texto | Bien, AA | work/r1/window/contrast-32.txt |
| Ventana | Inset sin halo, una sola hoja | Hecho | work/b3/after/junction-*.png, inset-*-both-off.png |
| Ventana | Fondo propio en los 4 layouts | Bien | work/r1/window/pic/grid-light.png |
| Ventana | Angosta, selector completo | Bien | work/r1/director/a-solid-narrow.png |
| Ventana | Hanken sola, sin selector de fuentes | Hecho | work/b3/after/chat-{flat,floating,inset,island}.png |
| Sidebar | Dropdown de workspaces limpio | Bien | work/r1/sidebar/spaces-stress-end.png |
| Sidebar | Arrastrar con señal y estado | Bien (cursor de mano; pregunta abierta) | work/r1/sidebar/drag-held.png |
| Sidebar | Peso visual como affectUI | Bien, medido (texto 13.5 vs 13 por Hanken) | tabla en reporte R1b |
| Sidebar | Collapse limpio | Bien | work/r1/window/st/slide-*.png |
| Sidebar | Botón agregar unificado | Bien | work/r1/sidebar/add.png |
| Sidebar | Less sin X | Bien | work/r1/sidebar/faces-less.png |
| Sidebar | Uso pulido | Bien (sin semanal: pregunta) | work/r1/sidebar/usage.png |
| Sidebar | Sin doble resaltado en New routine | Bien (hover pegado) | |
| Tabs | Reabrir, scroll, grupos por worktree | Bien | work/r1/tabs/i/tabmenu.png, i/folded.png |
| Tabs | X en hover sin tapar, panel angosto | Bien; con poco espacio los inactivos quedan en ícono | work/r1/tabs/r2/busy-1440-top.png |
| Tabs | Sin desvanecido en reposo | Bien | work/r1/tabs/r2/usual-1440.png |
| Tabs | Extensión visible | Bien, corte al medio | work/r1/tabs/i/hover-center.png |
| Composer | Como el de affectUI | Bien, medido | work/r1/composer/after/busy.png |
| Composer | Bandeja con procesos y subagentes | Bien, sin contador | work/r1/composer/all/sheet-running.png |
| Composer | Model picker sin descripciones, todos los providers | Bien, 15 modelos, scroll | work/r1/composer/all/sheet-model.png |
| Composer | Permisos con tooltip | Bien | work/b3/after/access-tooltip.png |
| Right panel | Archivos, tabla, browser, terminal mejor que la app | Bien (terminal real, tabla con rangos, browser con historial) | work/r1/tabs/i/term-proc.png, i/table-range.png, i/web-page.png |
| Right panel | Sin Document, Table, Picture | Bien | work/r1/tabs/i/newtab.png |
| Settings | Animación de entrada | Hecho, medido: la columna entra de x 52 a 8 con fundido en 250ms, la página baja 8px y se asienta, el panel derecho sale y vuelve sin animar | work/r1/settings/anim/, island/d-set.png |
| Settings | Completo como la app | Hecho: General (con fondo propio), Notifications, Shortcuts editables, Browser, Agents, Connectors, Machines, Usage, About | work/r1/settings/p/, before/ |
| Settings | Connectors | Hecho: explorar, conectar, cuentas, permisos, por workspace, propio con error | work/r1/settings/i/c-*.png, cb-*.png, cc-*.png, p/stress-conn.png |
| Settings | Machines | Hecho: agregar por pasos, estados reales, central, actualizar, quitar con confirmación | work/r1/settings/i/m-*.png, combos-stress/ |
| Settings | Usage abre | Hecho: mismos medidores que la barra, los toggles ocultan el anillo | work/r1/settings/p/usage.png, i/u-*.png |
| Settings | Sin descripciones | Hecho, check.mjs ^set- sin fallas | work/r1/settings/check/, combos/ |
| Settings | Hallazgos del crítico r1 (#6 #11 #12 #17 #18 #19 #20 #21) y .ln acotado a Settings | Hecho, check.mjs ^set- sin fallas | work/r1/settings/r2/ |
| Workspace | Enlazar carpeta o repo | Hecho | work/r1/dialogs/s/ws-link.png, ws-folders.png |
| Workspace | Seis secciones, como Settings | Hecho (vidrio de .win pendiente de R1a) | work/r1/dialogs/s/ws-{general,folders,connectors,rules,machines,changes}.png, ws-rm.png, ws-macsure.png, ws-addmac.png, ws-dark.png, ws-stress.png, check/all/ |
| Places | Subvista con breadcrumb y Escape | Bien | work/r1/places/v4/rout-open.png |
| Places | New routine y New service como borrador | Bien | work/r1/places/v4/rout-new.png |
| Places | Service con estados y error | Bien | work/r1/places/v5/serv-stress.png |
| Places | Library: abrir, buscar, carpeta | Bien | work/r1/places/v4/lib-in.png |
| Texto | Un primario por vista, sin Delete rojo a la vista | Bien en chat, places y Settings; dialogs pendientes | work/r1/composer/after/busy.png |
| Sección 2 | New workspace como la app | Hecho | work/r1/dialogs/s/nw-*.png |
| Sección 2 | New bot y editar bot | Hecho | work/r1/dialogs/s/bot-*.png |
| Sección 2 | Sin avisos de "Not part of this prototype" | Bien | Ningún control responde con ese aviso (buscado en app, surfaces y kit) |

## Pendientes de kit y cruces (para el pase de kit al cerrar la ronda 1)
- Breadcrumb como pieza del kit (hoy `.crumb` global en panel.css) y un hook en tabs.js para que places.js no envuelva `strip()` (marcado `/* KIT? */`).
- `.ring` del kit con track muy tenue (sidebar lo sobrescribe, `/* KIT? */`). `hd nav` 13px/0.34 vs affectUI 12.5/0.27.
- `over()` en shell.js no mantiene los popovers dentro de la ventana abajo (R1a avisado).
- `helper()` en panel.js no refleja el estado del subagente (R1c avisado).
- Grain: `--btn` no significa lo mismo en todos los layouts (R1a avisado).
- Buscar todos los `/* KIT? */` al final: `grep -rn "KIT?" kit app surfaces`.

## Ronda 1, crítica y correcciones (23-12)
- Críticos: work/r1/critic-shell/REPORT.md (17 hallazgos), work/r1/critic-pages/REPORT.md (25). Bajan varias filas de Bien a A medias; las tablas de los informes valen hasta que se cierren las correcciones.
- Repartido a cada dueño (R1a..R1g) más un agente de kit (ancho y título de página, campos sin borde dentro de tarjetas, breadcrumb, anillo, --t3/--t4 AA, marcadores KIT?).
- Decisiones mías ante el crítico: services sin la palabra "Running" en el caso normal (regla 7); right panel con nombres mientras quepan y el resto en ícono; Usage en Settings sigue con barras; "Restart" azul se queda (te espera); bots como caras por defecto en Floating/Island se deja (es del selector original).
- Después de las correcciones: un segundo pase de crítica corto, y recién ahí la ronda 2 (sección 3).

## Ronda 1, segunda crítica (work/r1/critic2-shell, work/r1/critic2-pages)

Revisé las capturas: los hallazgos se confirman. Filas que bajan hasta que vuelvan los arreglos:
- Collapse limpio: **Falta** (el centro salta mientras el lado se desliza; corte a media palabra). R1a.
- Cuatro layouts / Floating oscuro / Island: **A medias** (Island y Floating oscuros iguales; "Home se…" cortado bajo las caras). R1a, R1b.
- Frosted con carácter: **A medias** (sigue gris plano). R1a.
- Tabs: extensión visible, X en hover: **A medias** (panel derecho da íconos con espacio libre; íconos sin X en hover). R1c.
- Composer: **A medias** (menús @ y / a todo el ancho, / con descripciones; tarjeta de pregunta con título repetido; tres placeholders, se adopta la lógica de la app). R1d.
- Diálogos (workspace, bots): **A medias** (alto cambia por sección; título y X se van con el scroll; Linear "Signed out" con switch encendido; tres formas de quitar; Cancel y X distintos). R1f.
- Settings: **A medias** (Background gris sin razón en Default; tres formas de "Update"; prueba de notificación como toast). R1e.
- Routines, Services, Library: **A medias** (sin título de página, columna 816; lista duplicada con rail places; Command cortado; vacío de Library). R1g.
- Avisos "Not part of this prototype": **Bien** (343 clics, ninguno; la prueba de notificación se rehace como banner del sistema).
- Otros workspaces con chats de relleno (Furry, Home, Moving, Lisbon): pasa a la ronda 2, chat vivo (R2a), que llena cada sesión con trabajo propio.
- Título de diálogo 19/28: se queda (token de diálogo del kit), no es error.
- R1f, segunda crítica (23 dic): todos los diálogos comparten el mismo borde superior; el del workspace y los de bot tienen alto fijo 560 con cabecera y pie fijos (pieza del kit pageFixed) y el medio se desvanece al cortar; el conector sin sesión muestra "Sign in" con el switch apagado; quitar (x) y Undo solo en hover o foco, filas de Machines iguales a Settings; Access sin ícono, nombre como título de routine, sin Cancel. Capturas: work/r1/r1f-fix2/. Revisado: Bien.

## Ronda 2 (sección 3 de la auditoría), en marcha
Copia del estado aceptado de la ronda 1: work/snap-r1c. Island oscuro cerrado después (r1a-fix3: página en tono hoja, islas más oscuras, espejo de Floating). Ronda 1 cerrada.
- R2a chat vivo (7ce11ffc), R2b sesiones y bots en el sidebar (fd868acc), R2c navegador y archivos (f8646de5), R2d búsqueda global (800d04a7), R2e estados del sistema (f01df4b5). Encargos en work/briefs/r2-*.md, capturas en work/r2/.
- Entregas de la ronda 2 revisadas por el director (capturas abiertas): búsqueda (Bien), sidebar sesiones y bots (Bien), navegador y archivos (Bien), estados del sistema (Bien, falta verificar en vivo con los ganchos del chat), chat vivo (Bien). Arreglos de paso: tabs nuevos con "…" solo, tabs ícono sin X en hover, Settings › Browser "Allowed" con sitios bloqueados, clases CSS que se pisaban (tools/cssclash.mjs, de 18 a 0).
- Crítica de la ronda 2: work/r2/critic-chat/REPORT.md (22 hallazgos) y work/r2/critic-nav/REPORT.md (16). Repartidos: chat (R2a), estados del sistema (R2e), sidebar (R2b), búsqueda (R2d), navegador (R2c), tabs del panel (R1c), foco de teclado (kit). Avisos ya movidos arriba a la derecha (Bien, revisado).
- Cierre de la ronda 2 (23 dic): arreglos de los dos críticos entregados y revisados en capturas (chat fix1, sistema fix1/fix2, sidebar fix3, búsqueda fix1, navegador fix1, tabs fix2/fix3, foco del kit). globals, acts y cssclash limpios. check.mjs --all: 895 pantallas, un solo aviso (falso positivo conocido en place-services-busy.narrow). Hojas en work/r2/final-check/.

## Ronda 3 (revisión del usuario, 23 dic), en marcha
Copia antes de empezar: work/snap-r2. Sus capturas: work/r3/user. Decisiones ya en BRIEF.md. Filas que vuelven a A medias: composer (New tab, menús, model picker), Inset, Places, header del workspace, tabs del centro, campos y foco, Settings entero, cabeceras y tarjetas de Library, Routines y Services.
Reparto: R3a ventana y sidebar, R3b composer, R3c campos y foco, R3d Settings (dos tratamientos, elijo uno), R3e Library, Routines y Services. Encargos: work/briefs/r3*.md.
- Settings: elegido el aspecto A, abierto (sin cajas ni líneas). El mismo aspecto pasa a formularios de Routines y Services. Capturas de los dos: work/r3/settings/step1.
- R3b composer: revisado, Bien (work/r3/composer). Incluye chat que pregunta (abre al final), placeholder con el nombre del agente, mismo picker en el dialog del bot.
- R3e primera pasada: carpeta, breadcrumb y tarjetas Bien; segunda pasada en marcha (nivel superior sin breadcrumb, detalle a dos columnas, sin cajas).
- Por mirar al cierre: en el dialog del bot, las filas de Memory quedan con sangría distinta a Model y Effort.
- R3e segunda pasada: revisado, Bien (work/r3/places/after2). Falta solo el foco del título en New routine, que es de R3c.
- R3a ventana, Places, header y tabs: revisado con capturas propias (work/r3/dir), Bien. Queda la franja de Flat en fondo y los nombres bajo las caras.
- R3c campos: familia única, Bien; segunda pasada para suavizar más y quitar el marco de los títulos en su lugar.
- R3d Settings: revisado página por página (work/r3/dir/s-*.png, usage-tip), Bien. Último repaso: logos negros en oscuro, confirmación de Full access, alineación de Connectors.
- R3c segunda pasada: Bien (títulos sin marco, foco más suave). Sigue: crítico independiente (work/briefs/critic-r3.md).
- El usuario (23 dic): los dialogs no llevan halo ni borde de vidrio. Encargado a R3c: work/briefs/r3f-dialogs.md.
- R3f dialogs sin vidrio: revisado, Bien (work/r3/dialogs/after). Crítico de la ronda 3 lanzado.
- Verificado por el director: arranque con el mouse en movimiento sin errores (events.js:539), filtro de Usage por proveedor, dialogs restantes (ws-general, bot-edit, ask, ws-new, narrow). PENDIENTE.md al día.
- check.mjs: SHARD=x separa la salida (shots/check-x) y PAR=n las pestañas, para correr --all en partes a la vez.
- Capturas en altair: browser.mjs abre con --font-render-hinting=none (letra sin dientes, como en el Mac). Las finales, a 2x.
- Crítico ronda 3: 13 puntos cumplidos, 2 a medias (Connectors del dialog del workspace, ancho del menú de workspaces), 15 hallazgos (work/r3/critic/REPORT.md). Repartidos en work/briefs/r3g-fixes.md a R3a, R3b, R3c, R3d y R3e.
- Arreglo 1 (R3b, Full access neutro en el composer): revisado, Bien (work/r3/fix-b). Ícono de Permissions en el dialog del bot: sumado a R3c.
- Arreglos 9, 10 y 11 (R3e): revisado, Bien (work/r3/fix-e). La salida de un servicio va ahora debajo de sus ajustes, a 696. De paso, por el director: archivo de Library que no abría en la ventana angosta (app/state.js), marca y aro de foco de la tarjeta.
- Arreglos 5, 9, 14b y 15a (R3d) y 6, 12 y 13 (R3a): revisado, Bien (work/r3/fix-d, work/r3/fix-a). Falta R3c (dialogs); después, check --all en partes y cierre.
- Arreglos 2, 3, 4, 7, 8, 14a, 15b e ícono de Permissions (R3c): revisado, Bien (work/r3/fix-c).
- Cierre de la ronda 3 (23 dic): globals, acts y cssclash limpios; check --all, 895 pantallas, solo el falso aviso conocido de place-services-busy.narrow. Capturas finales a 2x desde la página servida: work/r3/final.
- Las filas que bajaron a A medias en las rondas 1 y 3 quedan en Bien con los arreglos anotados arriba; lo que sigue abierto está en PENDIENTE.md.

## Ronda 4 (consistencia, 23 dic)
Copia antes de empezar: work/snap-r3. Hecha por una sola mano, el director, sin repartir.
- Lenguaje en KIT.md ("The language") y verificador tools/system.mjs: de unos 25 radios a 4, un solo campo, grupos hundidos (tray) y controles en blanco encima.
- Settings, dialog del workspace, bot (nuevo y editar), New workspace, Routines y Services sobre la misma base. Dialogs con una sola composición de dos columnas (idPane).
- Places fuera: selector, Settings, código, estilos y pruebas.
- Los estilos llegan a dialogs, confirmaciones, búsqueda y popovers. Íconos: Auto es shield-check, Memory brain, caras dices.
- Capturas: work/r4/final.
- Cierre de la ronda 4: 691 pantallas revisadas (sin Places son menos), solo el falso aviso conocido; system, globals, acts y cssclash limpios.
