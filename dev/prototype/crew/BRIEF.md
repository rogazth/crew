# Crew, prototipo de la app: brief

Prototipo desechable en HTML, CSS y JS sin build. No toca `src/`. Nunca hacer commit.
Este archivo manda. El alcance completo y el estado de cada pedido están en `AUDITORIA.md`. Si algo del código lo contradice, el código está mal.

## Qué buscamos

Una app de escritorio para trabajar con agentes, para cualquier persona, no solo developers.
La estructura, las medidas y el peso visual salen de affectUI (`refs/`). El material (frosted, liquid, grain) es nuestro y va encima, sin mover nada de lugar.
De affectUI se copia la forma, **no los textos**: ellos ponen una descripción bajo cada título y nosotros no.

## Reglas que ya se rompieron más de una vez

Cada una la pidió el usuario. Romper una es motivo de rechazo.

1. **Sin descripciones secundarias.** Ni bajo el título de una página, ni bajo la etiqueta de un campo o ajuste. Nada de "A square picture works best" ni "Your bots read it to know...". El placeholder guía. Si una explicación hace falta de verdad, va en un tooltip. Una segunda línea solo existe si es un **dato** que cambia por fila (horario de una rutina, error de un servicio).
2. **Todo lo que se abre se puede cerrar.** Cada vista tiene salida visible y responde a Escape.
3. **Un solo lenguaje visual.** Settings, dialogs, Routines, Services, Library y popovers usan las mismas piezas del kit. Una pieza nueva se agrega al kit, no se dibuja en la pantalla.
4. **Popovers compactos,** tan anchos como su contenido. **Excepción:** los menús de opciones del composer (+, @, /) van a todo el ancho del composer, como estaban; bajos, con pocas filas a la vista y scroll.
5. **Nada salta.** Hover, selección, tabs, cambio de workspace: ni una posición ni un tamaño cambian. La negrita no cambia al seleccionar.
6. **No se anima lo que no cambió.** Abrir Settings sí tiene su animación (el sidebar se desliza a las secciones). El right panel no se anima en ese momento.
7. **Sin doble hover,** sin bordes anidados, sin badges para el caso normal, sin contadores, sin atajos de teclado a la vista (solo en Settings, Shortcuts).
8. **Color solo con significado.** Azul: te espera. Rojo: falló. Ámbar: pronto habrá un problema. Los íconos de archivos, browser, terminal, rutinas y servicios sí llevan color y profundidad: gustaron.
9. **Un botón primario por vista,** y su texto dice la acción exacta.
10. **No quitar ni mover algo que no se pidió.** Si un cambio lo exige, se dice en el reporte.
11. Texto de la UI en inglés, literal y corto. Sin puntos medios ni rayas como separadores.
12. Los archivos se muestran con su extensión.

## Decisiones tomadas

- **Fuente: Hanken Grotesk.** Una sola. Sin selector.
- **Layouts:** Flat, Floating, Inset, Island. **Estilos:** Default, Frosted, Liquid, Grain. Todos se quedan.
- **Orden de pulido:** Inset con Default, en claro y oscuro, es la versión que se afina a mano. Las demás heredan por variables, pero **se miran y se arreglan todas** antes de dar algo por listo (`AUDITORIA.md`, sección 4). Ningún componente pregunta en qué layout o estilo está.
- **Superficies:** solo dos, fondo y hoja. Flat: fondo el sidebar y la franja de tabs del right panel, como la referencia. Floating: fondo toda la ventana, hojas flotantes. Inset: fondo el marco. Island: fondo solo dentro de las islas.
- **Inset no lleva halo.** El borde doble de Grain viene de otro prototipo y se corta contra el sidebar. **El right panel es otra hoja, separada del centro por el fondo**, como en affectUI (`refs/affect/app-shell.png`). Pegarlo fue un error nuestro.
- **Sidebar:** header con el ícono y el nombre del workspace y un chevron down pegado al nombre, que abre el dropdown para cambiar, reordenable arrastrando. El botón mide lo que su contenido, no todo el ancho. Sin puntos de estado, ni en el header ni en la lista. **Workspace settings no va en el dropdown:** va a la vista en el sidebar. Sin fila de workspaces.
- **Dialogs:** una sola hoja, sin marco de vidrio alrededor, sin halo y sin doble borde. Opaca en Default; en Frosted, Liquid y Grain la hoja es de ese material. Todos comparten la misma composición (`KIT.md`, The language).
- **Settings, aspecto:** la organización gusta. Ni cajas blancas sobre blanco ni todo plano: grupos hundidos en un tono, sin borde ni separadores, y controles en blanco encima. Sin puntos de estado en el sidebar de Settings.
- **Permissions,** no Access. Dos opciones, las mismas en toda la app (composer, bot, Settings, máquinas): **Auto** (pregunta solo lo riesgoso) y **Full access**. En una sesión o un bot se aplica al momento; solo el valor por defecto de Settings pide confirmación, porque cambia todas. Se ve neutro en todas partes, nunca rojo.
- **Settings, Agents:** un solo "Add account" al final, no uno por provider.
- **Settings, Usage:** gráfico con tooltip detallado por día y filtro por provider, uno o varios.
- **Settings, Connectors:** varios por fila, como la app actual y `refs/affect/integrations.png`.
- **Campos:** un solo aspecto de input en toda la app. El foco es suave: se nota, no grita. Nada de anillo grueso ni oscuro.
- **Settings de la app** ocupa el sidebar con flecha para volver. **Settings del workspace** es un dialog.
- **Routines y Services:** abrir una, o crear una nueva, es una subvista del mismo módulo en el panel central, con breadcrumb arriba ("Routines / Morning summary", "Routines / New routine"). El primer tramo vuelve a la lista, y Escape también. Breadcrumb y cabecera de Library, Routines y Services: como `refs/affect/folder.png`.
- **Library:** la tarjeta no se eleva en hover. Solo se mueve el ícono, sutil, como en la referencia.
- **Routines y Services, más:** nunca en el right panel. Un borrador sin guardar no aparece en la lista.
- **Uso:** parte del indicador de la app actual (`src/chrome/UsageButton.tsx`, `UsageWindow.tsx`, `UsageTokens.tsx`), que funciona bien: un anillo por provider con lo que queda. No reinventarlo, pulirlo: grosor, tamaño, contraste, alineación, estados bajos y el popover.
- **Composer:** la bandeja de abajo se queda donde está, con máquina, procesos, subagentes y apps. Procesos y subagentes solo si hay alguno activo.
- **Right panel:** tab nuevo muestra "Open" primero y "From this chat" después. El último tab no se cierra: queda en un tab nuevo. La X de un tab aparece en hover sin tapar el nombre ni mover nada, y el desvanecido de hover nunca se ve en reposo.
- **Model picker:** con búsqueda, todos los providers juntos, el ícono dice de quién es. Sin filtro de providers. Effort en el mismo menú, con la parte elegida del deslizador en negro. El menú es bajo: unas 6 filas y scroll.

## Cómo se revisa

`node tools/shot.mjs <carpeta> "nombre|query|ancho|alto|selector>>selector"` toma capturas. Los parámetros están al inicio de `index.html`.
Antes de entregar: abrir cada captura y ponerla al lado de su referencia en `refs/`. Datos normales, muchos (`state=busy`) y vacíos (`state=new`), nombres largos, ventana angosta, claro y oscuro. Cero errores de página.
Las pruebas que pasan no prueban que se vea bien.

## Decisiones del 23 dic, después de la ronda 3 (mandan sobre lo anterior)

- **Consistencia es el error más grave.** Todos los campos se ven igual, también el nombre de un bot o de un workspace: nada de un nombre sin borde junto a una descripción con borde. Las esquinas salen de una sola escala. El redondeado del dialog de bot no encaja con el resto.
- **Los dialogs no se copian de la app actual:** se diseñan.
- **Una sola mano para el lenguaje visual.** Los agentes aplican piezas del kit; no inventan medidas, radios, bordes ni tamaños.
- **Si no tenemos una pieza para algo, se busca primero en affectUI** (componentes y pantallas, con `tools/ref.mjs`), se mide y se adapta al kit. Lo que no convence de ahí es Settings, por insípido.
- **Los estilos llegan a todo.** Con Frosted, Liquid o Grain, los dialogs, la búsqueda, las confirmaciones y los popovers son de ese material. Sigue sin haber halo ni marco de vidrio alrededor: el material es la hoja misma. En Default, hoja opaca.
- **Full access:** aprobado como está (al momento en una sesión o un bot, con confirmación en el valor general).
- **Places: descartado.** Hay un solo sidebar. Se va del selector, de Settings y del código.
- **Un ícono, un significado.** No se repite un ícono para dos cosas distintas. Auto no usa los destellos de "Use a skill".
- **Las tarjetas del transcript** (permiso, pregunta, vuelos) no se tocan todavía.

