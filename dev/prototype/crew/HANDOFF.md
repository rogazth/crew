# Para retomar (23 dic 2026)

El prototipo quedó en pausa: creció demasiado sin tener bien definida la dirección de diseño. Al volver, **primero la dirección, en pocas pantallas, y con el visto bueno del usuario**; después el resto.

- **Dónde está:** esta rama, `prototype/redesign`, tiene el código y los documentos. No tiene las referencias (`refs/`) ni las capturas (`shots/`, `work/r*`), porque el repo es público. La carpeta completa está en altair, en `~/crew-prototipo-2026-12-23`.
- **Cómo verlo:** abrir `index.html`, o `python3 -m http.server 1442` en esta carpeta. Los parámetros están al inicio de `index.html`.
- **Qué manda:** `BRIEF.md` (lo que pidió el usuario) y `KIT.md`, "The language" (cómo se ve cada cosa). `node tools/system.mjs` falla si una pantalla se sale de eso.
- **Lo último, sin respuesta del usuario:** Settings con grupos hundidos en un tono, el dialog de bot y New workspace con la misma composición, y los estilos llegando a dialogs y menús.
- **Preguntas abiertas:** `work/PENDIENTE.md`. **Historia:** `work/PROGRESO.md`.

Lo que sigue es el traspaso anterior, de antes de la ronda 4.

---

# Traspaso, 23 de diciembre de 2026

Eres quien **dirige** este trabajo desde altair. Antes se dirigía desde el Mac del usuario, que está apagado. Lee `BRIEF.md` primero: manda sobre todo lo demás.

## Tu papel

Diriges, no programas. La sesión anterior a esta murió porque escribía todo ella misma, se compactaba y volvía a cometer errores ya corregidos. Entonces:

- Reparte el trabajo con `delegate` (claude-opus-5-5, effort high para diseño; claude-sonnet-5-5 para recorridos y capturas). Un encargo por superficie, con su lista de aceptación. El agente no ve tu conversación: el encargo lleva todo y empieza por leer `BRIEF.md`.
- Encargos chicos. Al primer agente de base le di demasiado y se compactó tres veces leyendo el código entero sin escribir nada.
- No creas "quedó listo". Abre tú las capturas, de cerca, al lado de `refs/`. Si algo se ve mal, vuelve al mismo agente con lo que viste.
- Lo que el usuario decida va a `BRIEF.md` en el momento.

## Cómo hablarle al usuario

Español neutro, conversando. Primero la respuesta, después solo lo que cambia lo que decide o hace. Sin contar el proceso. Nada de puntos medios ni rayas largas. Muestra imágenes con `![qué se ve](/ruta/absoluta.png)`. No le entregues un prototipo que no hayas mirado tú. Fundamenta tus sugerencias en el código. Si ves algo cercano que esté mal, dilo.
Crew ya no es una app para developers, es un espacio de trabajo con agentes: el tono va con eso.
No hagas commits, ni push, ni cambies de rama, ni crees worktrees.

## Qué pasó

1. El usuario rechazó dos rondas de layouts nuestros y nos dio affectUI como referencia. Los cuatro layouts por cuatro estilos le gustaron.
2. Las últimas dos rondas empeoraron: descripciones redundantes, pantallas con piezas distintas, New routine sin salida, un selector de fuentes que nunca cambió nada (el CSS perdía contra `:root`) y un halo en Inset que se corta contra el sidebar.
3. El último agente dejó `dev/prototype/styles` a medias y no carga. Esta carpeta parte de la última versión sana. La otra se quedó en el Mac, no hace falta.

Capturas de esta versión: `work/before/A.png`, `B.png`, `C.png`. Comparación de fuentes: `refs/our-fonts-compared.png`.

## Lo que el usuario pidió y sigue pendiente

Todo esto, además de lo que ya dice el brief:

**Base**
- Código partido por superficie, con un kit único. `work/formatted/` tiene el código actual ya formateado con prettier, para partir de ahí. `work/compare/` compara dos carpetas pantalla por pantalla: `OUT=/tmp node work/compare/compare.mjs <antes> <después>`.
- Fuera todas las descripciones. Hanken Grotesk sola, con espaciado y pesos ajustados a ella y cifras tabulares comprobadas.
- Inset: sin halo, sidebar más centro como una sola hoja. Está en `materials.css`, los anillos de 3.5px y 4px de `[data-v="C"] #main`, claro y oscuro.
- `tools/check.mjs`: abre todas las pantallas y popovers, falla con errores de página, desbordes o subtítulos prohibidos, y deja hojas de contacto.

**Sidebar, uso, tabs y composer**
- Dropdown de workspaces: el último queda cortado contra la línea, el punto azul y el check están en columnas distintas, y el elegido va en negrita. Limpiarlo. Arrastrar para reordenar.
- Uso: como el de la app actual, que funciona bien, pero pulido. El popover hoy tiene marcas negras que nadie explica y demasiados datos por provider.
- "Less" en los bots con caras usa una X, que parece cerrar.
- Tabs del right panel: con poco espacio, el hover tapa el nombre. El último no se cierra.
- Animación de abrir Settings, que se perdió y gustaba.

**Settings y dialog del workspace**
- Como mínimo igual de completo que la app actual, mejor presentado. Connectors y Machines están muy simples. La app real está en `refs/app-src/surfaces/settings`, `WorkspaceDialog.tsx`, `WorkspaceRepos.tsx`, `WorkspaceMachines.tsx`, `NewWorkspace.tsx`.
- Enlazar un repo o carpeta desde el dialog del workspace, con el mismo flujo de `NewWorkspace.tsx`, que ya le gustó.
- Settings > Usage no abre. Es un fallo de esta versión.

**Routines, Services y Library**
- Abrir o crear es una subvista del módulo con breadcrumb, nunca en el right panel. Hoy no hay cómo volver.
- `refs/k-agent-schedules.png` sirve para la lista y el detalle, no para la posición del detalle.

## Orden

1. Base, en dos o tres encargos seguidos, porque tocan todo.
2. Las tres superficies en paralelo, cada una dueña de sus archivos.
3. Un crítico que no haya escrito nada, con el brief y las referencias. Luego tú, mirando.
4. Mostrárselo al usuario con las capturas y el enlace.

## Entorno en altair

- Repo en `~/crew`, con los mismos commits que el Mac (`b175890d`). Lo que el usuario tiene sin commit solo está en `refs/app-src/`, que es la versión más nueva: para mirar la app, usa esa. Tu carpeta es `~/crew/dev/prototype/crew`, sin commit.
- `refs/app-src/` es una copia de `src/` del Mac de hoy. Solo lectura.
- Capturas con Playwright, ya instalado: `node tools/shot.mjs <carpeta> "nombre|query|ancho|alto|selector"`. Linux no tiene SF ni SF Mono ni emojis: lo monoespaciado se verá distinto que en el Mac.
- Para que el usuario lo abra, sirve la carpeta como proceso de Crew (`save_process` y `control_process`): `python3 -m http.server 1442 --bind 127.0.0.1`.
- Al volver, el usuario trae la carpeta a su Mac con `rsync`. Todo lo que importe queda aquí dentro, nada en `/tmp`.
