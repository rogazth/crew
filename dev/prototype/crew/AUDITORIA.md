# Auditoría de pie a cabeza

El usuario pidió ampliar el alcance: no es una lista de arreglos sueltos, es **revisar y pulir el prototipo entero**, con el selector de abajo y todas sus variantes. Aquí está todo lo que pidió en la sesión anterior, contrastado con la versión de partida. `HANDOFF.md` resume; si algo falta ahí y está aquí, vale esto.

Estados: **Bien**, lo probé y funciona, no romperlo. **A medias**. **Falta**. **Ver**, no lo comprobé, hay que comprobarlo.
Lo probado se probó sobre todo en Inset con Default: un "Bien" hay que confirmarlo en las demás variantes.
Capturas en `work/before/audit/`.

## 1. Lo que pidió, punto por punto

### Ventana, layouts y estilos
| Pedido | Estado | Qué hay |
|---|---|---|
| Cuatro layouts iguales a sus referencias de affectUI | A medias | Flat, Floating e Inset se parecen. Comparar cada uno contra `refs/app-shell-*.png`, con medidas |
| Flat: tabs del right panel blancos, no del color de fondo | Ver | |
| Floating: flotantes blancos sobre el fondo | Bien | En oscuro las hojas quedan más claras que el fondo, confirmar |
| Island: el fondo y el gradiente solo dentro de las islas | A medias | En Settings y con Places se pierde la isla (`b3.png`, `a5.png`) |
| Estilos frosted, liquid y grain con carácter propio | A medias | Frosted se lee como un gradiente gris, no como vidrio. En oscuro el sidebar tiene manchas (`a2.png`). Los popovers en Grain quedan café y sucios. En el model picker de Frosted se cuela un degradado arriba a la derecha |
| Grain parecido a calm tech, con ruido fino | A medias | Está, pero apaga el contraste del texto del sidebar (`b1.png`) |
| Dialog del workspace como el de calm tech, que le gusta "muchísimo" | A medias | El 23 dic el usuario descartó el vidrio en los dialogs: una sola hoja opaca, velo liso (`BRIEF.md`). El contenido está completo |
| Borde del Inset cortado contra el sidebar | Falta | |
| Fondo propio de la app, personalizable en Settings, con imagen propia | A medias | Está en General. Revisar que la imagen propia se lea en los cuatro layouts |
| Ventana angosta | A medias | Funciona, pero el selector de abajo se corta y no deja ver sus últimas opciones |

### Sidebar y navegación
| Pedido | Estado | Qué hay |
|---|---|---|
| Header con workspace y dropdown | A medias | Último elemento cortado, punto y check en columnas distintas, negrita al elegir |
| Arrastrar para reordenar workspaces | Bien | Falta señal de que se puede y un buen estado al arrastrar |
| Sin fila de workspaces, sin indicador, sin rename inline | Bien | |
| One y Places, y Places solo íconos con tooltip rápido | Descartado | El usuario descartó Places el 23 dic; queda un solo sidebar |
| Peso visual como affectUI | A medias | Medir contra `refs/app-shell.txt`: alturas, tamaño de texto, grosor de íconos |
| Collapse limpio de los dos lados | Ver | Pidió que el texto y el color no se vieran escuetos en la animación |
| Sin contadores ni atajos visibles | Bien | |
| Botón de agregar unificado | A medias | El menú está. Ver New workspace y New bot en la sección 2 |
| "Less" con X | Falta | |
| Uso: el de la app actual, pulido | Falta | |
| En New routine hay dos filas del sidebar resaltadas a la vez | Falta | Routines y Services (`n2.png`). Ver si es solo el hover que queda |

### Tabs
| Pedido | Estado | Qué hay |
|---|---|---|
| Tabs del centro como en la app: abrir, fijar, arrastrar, cerrar | A medias | Faltan reabrir cerrado, flechas de scroll y grupos por worktree, que la app tiene |
| Nada cambia de tamaño en hover | Bien | Medido |
| X en hover sin tapar el nombre | A medias | En el right panel, con poco espacio, no aparece la X y el nombre se borra (`tabhover.png`) |
| El desvanecido no se ve en reposo | A medias | Los nombres largos aparecen lavados en reposo |
| Último tab del right panel queda como New tab | Bien | |
| Nombres recortados muy pronto | A medias | "Budget." pierde la extensión, que él pidió ver |

### Composer
| Pedido | Estado | Qué hay |
|---|---|---|
| Parecido al chat composer de affectUI | A medias | Comparar con `refs/composer-full.png` |
| Bandeja abajo, con procesos y subagentes solo si hay activos | A medias | Aparece un proceso. Mostrar también subagentes, varios a la vez y sus estados |
| Menú de opciones arriba del composer | Bien | |
| Salto de línea animado igual al agregar que al borrar | Bien | Medido, sube y baja suave. No romperlo |
| Modelo y effort en un menú, con búsqueda y todos los providers | A medias | Está. Los datos de la derecha ("Most capable") son descripciones: fuera. Faltan OpenCode y Grok a la vista |
| Permisos | A medias | El menú lleva descripciones largas (`c2.png`). Van en tooltip |

### Right panel
| Pedido | Estado | Qué hay |
|---|---|---|
| Archivos, tabla, browser y terminal con atención al detalle, "como mínimo mejor a la versión actual" | A medias | Lo más cuidado del prototipo. Terminal es solo dos líneas. Comparar cada uno con `refs/app-src/surfaces` |
| Open primero, From this chat después | Bien | Quitar "Document", "Table", "Picture" (`c8.png`) |
| Íconos de archivos con profundidad y color | Bien | Gustaron |
| Abrir Settings sin animar el right panel | Bien | |

### Settings
| Pedido | Estado | Qué hay |
|---|---|---|
| Ocupa el sidebar completo, con flecha y animación | Bien | El sidebar se desliza. El usuario sintió que la animación se perdió: comparar también cómo entra la página |
| Mínimo igual o mejor que la app | Falta | Shortcuts tiene 6 filas fijas y no se editan. Browser, Agents, Notifications y Accounts son listas sueltas |
| Connectors: explorar, conectar, cuentas, permisos, por workspace, propio | Falta | "Accounts" es una lista de seis. La app lo llama Connectors |
| Machines: agregar, estado, central, actualizar, quitar | Falta | Dos filas y un botón |
| Usage | Falta | La página lanza un error y queda en blanco |
| Se parece a affectUI | A medias | `refs/k-settings-*.png` |
| Sin descripciones | Falta | Todas las páginas tienen subtítulo y casi todas las filas también |

Ya existe un Settings mucho más completo que nunca se conectó: `prefs.js` (lo moviste a `work/legacy`). Trae connectors, máquinas, uso, atajos editables, repos y cambios del workspace. Úsalo de contenido, no de diseño: pásalo por el kit y míralo con ojo crítico.

### Dialog del workspace
| Pedido | Estado | Qué hay |
|---|---|---|
| Enlazar carpeta o repo | Falta | "Add folder" inventa una carpeta. Va el flujo de New workspace |
| Consistente con Settings | A medias | Mismas piezas, mismo ritmo |
| General, repos, connectors, rules, machines, cambios | A medias | Hay tres de seis |

### Routines, Services y Library
| Pedido | Estado | Qué hay |
|---|---|---|
| No son tab ni dialog, son un lugar | Bien | |
| Subvista con breadcrumb, con salida y Escape | Falta | Escape no hace nada en el detalle |
| New routine y New service | Falta | Crea al instante un "New routine" con botón de borrar. Debe ser un borrador con Create y Cancel |
| Service: output, estados, error, reiniciar | A medias | Dos líneas de texto. Un servicio que falló debe explicar qué pasó |
| Library | A medias | Primera idea. Falta abrir un archivo desde ahí, buscar, y carpeta por dentro |

### Texto y principios
Pegó una lista de lineamientos. Los que hoy se incumplen: descripciones, textos secundarios, más de un botón lleno por vista (en el chat, Book y Keep a la vez), y "Remove" o "Delete" siempre a la vista en rojo como caja propia. Repasar cada pantalla con el brief en la mano.

## 2. Cosas que parecen funcionar y no están

- **New workspace** muestra un aviso: "Opens the New workspace dialog, already in the app" (`n3.png`). Hay que hacerlo, igual al de la app (`refs/app-src/surfaces/NewWorkspace.tsx`): es la primera pieza de este rediseño que el usuario aprobó y la vara para los demás dialogs. Vidrio ahumado, iniciales en la esfera, nombre y botón fijos, lista en una línea por elemento, GitHub con `{account}/{repo}`.
- **New bot** crea un "Helper" sin preguntar nada (`n1.png`). Falta crear y editar un bot: nombre, cara, qué hace, modelo, memoria (`BotDialog.tsx`, `MemoryCard.tsx`).
- Todo lo que hoy responde "Not part of this prototype". Buscar `noop`, `attach` y `toast(`: o se hace, o se quita el botón.
- Quitar el selector de fuentes de la barra negra. Los demás selectores se quedan todos, funcionan en cualquier combinación y caben en ventana angosta.

## 3. Lo que la app tiene y el prototipo no muestra

El usuario dijo que el prototipo es de la app completa. Después de cerrar 1 y 2, en este orden:

1. **Chat vivo:** pedir permiso, hacer una pregunta, pasos de herramientas y su detalle, trabajando, detener, mensajes en cola, error y reintento, adjuntos, imágenes, código, diff, mensajes entre agentes, buscar en el chat, `@` y `/`. En `refs/app-src/surfaces/chat`.
2. **Sesiones y bots en el sidebar:** menú contextual, renombrar, fijar, borrar, ordenar, subagentes anidados, muchas sesiones.
3. **Browser y archivos:** barra, descargas, permisos de un sitio, árbol de archivos, cambios de git.
4. **Buscador global** con resultados reales.
5. **Estados del sistema:** sin conexión, máquina apagada, provider sin cuota, sesión cerrada, primera vez, notificaciones, actualización.

Si algo de aquí pide una decisión de producto, propón una versión y anótalo en `work/PENDIENTE.md`.

## 4. Cuándo está listo

Una superficie está lista cuando:

1. Está hecha con el kit y al lado de su referencia no desentona. Mirado de cerca, no solo por script.
2. Cumple las 12 reglas del brief.
3. Se ve bien en los **4 layouts por 4 estilos por claro y oscuro (32)**, y además con bots como lista y como caras, ventana ancha y angosta. No hace falta afinar a mano cada una, sí **mirarlas todas** y arreglar lo que falle en el token o en el material, nunca con un parche en el componente.
4. Aguanta datos normales, muchos y ninguno, nombres larguísimos, japonés y emojis.
5. Cada control hace lo que dice, con hover, foco, deshabilitado, cargando y error donde existan. Se recorre con teclado y Escape sale.
6. Nada salta: medido, no a ojo.
7. Un crítico que no la hizo la revisó, y tú la miraste después.

Lleva el avance en `work/PROGRESO.md`, una fila por pedido de la sección 1, con su estado y la captura que lo prueba. Actualízalo al cerrar cada superficie: es tu memoria si se compacta la conversación. No le digas al usuario que algo está hecho si ahí no tiene captura.

## Corrección del director (23 dic)
El estado actualizado de cada fila está en work/PROGRESO.md. Donde la auditoría no coincidía con lo que se vio:
- Sección 2, avisos "Not part of this prototype": ya no queda ninguno (343 clics del crítico); la prueba de notificación se rehizo como banner del sistema.
- Island: el fondo dentro de las islas se cumplía en claro, pero en oscuro Island y Floating eran la misma ventana; corregido (página en tono hoja, islas más oscuras).
- Collapse limpio estaba marcado Bien y no lo estaba: el centro saltaba mientras el lado se deslizaba; corregido y medido cuadro a cuadro.
- Tabs del panel derecho: el ícono solo aparecía aunque hubiera espacio y cambiar de tab movía los demás; corregido.

- 23 dic, el usuario: las ventanas con halo o borde de vidrio ya no se usan. Las filas de esta auditoría que piden vidrio en los dialogs (incluida New workspace) quedan sin efecto; se conserva su contenido y su flujo.
