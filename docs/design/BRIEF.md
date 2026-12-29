# Crew, prototipo de la app: brief

> Las rutas `app/`, `kit/`, `surfaces/` y `tools/`, y `AUDITORIA.md`, son del prototipo (`dev/prototype/crew`), que está solo en el disco de quien lo hizo. El diseño vive en `src/`.

Prototipo desechable en HTML, CSS y JS sin build. No toca `src/`. Nunca hacer commit.
Este archivo manda. El alcance completo y el estado de cada pedido están en `AUDITORIA.md`. Si algo del código lo contradice, el código está mal.

## Qué buscamos

Una app de escritorio para trabajar con agentes, para cualquier persona, no solo developers.
La estructura, las medidas y el peso visual están decididos y son los de este archivo. El material (Grain) es nuestro y va encima, sin mover nada de lugar.
Un título **no lleva una descripción debajo**.

## Reglas que ya se rompieron más de una vez

Cada una la pidió el usuario. Romper una es motivo de rechazo.

1. **Sin descripciones secundarias.** Ni bajo el título de una página, ni bajo la etiqueta de un campo o ajuste. Nada de "A square picture works best" ni "Your bots read it to know...". El placeholder guía. Si una explicación hace falta de verdad, va en un tooltip. Una segunda línea solo existe si es un **dato** que cambia por fila (horario de una rutina, error de un servicio).
2. **Todo lo que se abre se puede cerrar.** Cada vista tiene salida visible y responde a Escape.
3. **Un solo lenguaje visual.** Settings, dialogs, Routines, Services, Library y popovers usan las mismas piezas del kit. Una pieza nueva se agrega al kit, no se dibuja en la pantalla.
4. **Popovers compactos,** tan anchos como su contenido. **Excepción:** los menús de opciones del composer (+, @, /) van a todo el ancho del composer, como estaban; bajos, con pocas filas a la vista y scroll.
5. **Nada salta.** Hover, selección, tabs, cambio de workspace: ni una posición ni un tamaño cambian. La negrita no cambia al seleccionar.
6. **No se anima lo que no cambió.** Abrir Settings sí tiene su animación (el sidebar se desliza a las secciones). El right panel no se anima en ese momento.
7. **Sin doble hover,** sin bordes anidados, sin badges para el caso normal, sin contadores, sin atajos de teclado a la vista (solo en Settings, Shortcuts).
8. **Color solo con significado.** Azul: te espera. Rojo: falló. Ámbar: pronto habrá un problema. **El color vive en las cosas** *(27 dic, pedido por el usuario: «The UI needs a bit of colour»)*: sus dibujos, los logos y las caras. Texto, botones, bordes y fondos siguen neutros.
9. **Un botón primario por vista,** y su texto dice la acción exacta.
10. **No quitar ni mover algo que no se pidió.** Si un cambio lo exige, se dice en el reporte.
11. Texto de la UI en inglés, literal y corto. Sin puntos medios ni rayas como separadores.
12. Los archivos se muestran con su extensión.

## Decisiones tomadas

- **Fuente: Hanken Grotesk.** Una sola. Sin selector.
- **Layouts:** Flat e Inset. **Estilos:** Default y Grain. Los demás se descartaron el 24 de diciembre y ya no están en el código.
- **Orden de pulido:** Inset con Default, en claro y oscuro, es la versión que se afina a mano. Las demás heredan por variables, pero **se miran y se arreglan todas** antes de dar algo por listo (`AUDITORIA.md`, sección 4). Ningún componente pregunta en qué layout o estilo está.
- **Superficies:** solo dos, fondo y hoja. Flat: fondo el sidebar y la franja de tabs del right panel. Inset: fondo el marco.
- **Inset no lleva halo.** El borde doble de Grain viene de otro prototipo y se corta contra el sidebar. **El right panel es otra hoja, separada del centro por el fondo**. Pegarlo fue un error nuestro.
- **Sidebar:** header con el ícono y el nombre del workspace y un chevron down pegado al nombre, que abre el dropdown para cambiar, reordenable arrastrando. El botón mide lo que su contenido, no todo el ancho. Sin puntos de estado, ni en el header ni en la lista. **Workspace settings no va en el dropdown:** va a la vista en el sidebar. Sin fila de workspaces.
- **Dialogs:** una sola hoja, sin marco de vidrio alrededor, sin halo y sin doble borde. Opaca en Default; en Grain la hoja es de ese material. Todos comparten la misma composición (`KIT.md`, The language).
- **Settings, aspecto:** la organización gusta. Ni cajas blancas sobre blanco ni todo plano: grupos hundidos en un tono, sin borde ni separadores, y controles en blanco encima. Sin puntos de estado en el sidebar de Settings.
- **Permissions,** no Access. Dos opciones, las mismas en toda la app (composer, bot, Settings, máquinas): **Auto** (pregunta solo lo riesgoso) y **Full**, una palabra cada una. En una sesión o un bot se aplica al momento; solo el valor por defecto de Settings pide confirmación, porque cambia todas. Se ve neutro en todas partes, nunca rojo.
- **Settings, Providers:** un solo «Add» en la cabecera, para un provider nuevo y para otra cuenta de uno que ya está. Abre un dialog (drawer en el celular) con los providers: se elige uno, se instala en esta máquina si no lo tiene ninguna, y se inicia sesión. Solo se ofrece otra cuenta en los que admiten varias *(28 dic)*.
- **Settings, Usage** *(pedido por el usuario el 28 dic)*: arriba, cada cuenta con todos sus límites, cada uno una barra que se llena con lo usado, «38% used» encima y «62% left» y cuándo se renueva debajo *(29 dic; antes un campo de celdas)*; debajo, en qué se fueron los tokens: un mapa de áreas por provider y modelo y el gráfico por día. Un período y un filtro por provider, uno o varios, valen para los dos. El detalle sale en un tooltip, y en el celular en un drawer. Un límite de horas dice la hora en que se renueva; uno semanal, el día. Los modelos de menos del 1% van juntos. Un provider sin límites no se dibuja.
- **Settings, Connectors:** varios por fila.
- **Campos:** un solo aspecto de input en toda la app. El foco es suave: se nota, no grita. Nada de anillo grueso ni oscuro.
- **Settings de la app** ocupa el sidebar con flecha para volver. **Settings del workspace** es un dialog.
- **Routines y Services:** abrir una, o crear una nueva, es una subvista del mismo módulo en el panel central, con la vuelta a la lista encima del título («Routines», con su flecha; 26 dic), y Escape también vuelve. Library, Routines y Services comparten la misma cabecera.
- **Library:** la tarjeta no se eleva en hover. Solo se mueve el ícono, sutil.
- **Routines y Services, más:** nunca en el right panel. Un borrador sin guardar no aparece en la lista.
- **Uso:** parte del indicador de la app actual (`src/chrome/UsageButton.tsx`, `UsageWindow.tsx`, `UsageTokens.tsx`), que funciona bien. No reinventarlo, pulirlo. Al pie van anillos (ver «El uso, en anillos»).
- **Composer:** la bandeja de abajo se queda donde está, con máquina, subagentes y apps. Subagentes solo si hay alguno activo. *(Sin Services ni procesos desde el 27 dic.)*
- **Right panel:** tab nuevo muestra "Open" primero y "From this chat" después. El último tab no se cierra: queda en un tab nuevo. La X de un tab aparece en hover sin tapar el nombre ni mover nada, y el desvanecido de hover nunca se ve en reposo.
- **Model picker:** con búsqueda, todos los providers juntos, el ícono dice de quién es. Sin filtro de providers. Effort en el mismo menú, con la parte elegida del deslizador en negro. El menú es bajo: unas 6 filas y scroll.

## Cómo se revisa

`node tools/shot.mjs <carpeta> "nombre|query|ancho|alto|selector>>selector"` toma capturas. Los parámetros están al inicio de `index.html`.
Antes de entregar: abrir cada captura y compararla con estas reglas y con las demás pantallas. Datos normales, muchos (`state=busy`) y vacíos (`state=new`), nombres largos, ventana angosta, claro y oscuro. Cero errores de página.
Las pruebas que pasan no prueban que se vea bien.

## Decisiones del 23 dic, después de la ronda 3 (mandan sobre lo anterior)

- **Consistencia es el error más grave.** Todos los campos se ven igual, también el nombre de un bot o de un workspace: nada de un nombre sin borde junto a una descripción con borde. Las esquinas salen de una sola escala. El redondeado del dialog de bot no encaja con el resto.
- **Los dialogs no se copian de la app actual:** se diseñan.
- **Una sola mano para el lenguaje visual.** Los agentes aplican piezas del kit; no inventan medidas, radios, bordes ni tamaños.
- **Si no tenemos una pieza para algo, se diseña con las medidas del kit y se agrega al kit** antes de usarla en una pantalla. Settings no puede quedar insípido.
- **Los estilos llegan a todo.** Con Grain, los dialogs, la búsqueda, las confirmaciones y los popovers son de ese material. Sigue sin haber halo ni marco de vidrio alrededor: el material es la hoja misma. En Default, hoja opaca.
- **Full:** aprobado como está (al momento en una sesión o un bot, con confirmación en el valor general).
- **Places: descartado.** Hay un solo sidebar. Se va del selector, de Settings y del código.
- **Un ícono, un significado.** No se repite un ícono para dos cosas distintas. Auto no usa los destellos de "Use a skill".
- **Las tarjetas del transcript** (permiso, pregunta, vuelos) no se tocan todavía.

## Decisiones del 24 dic (mandan sobre lo anterior)

- **Shell:** Flat e Inset tienen sus medidas fijas, a 1440x900 (márgenes, bordes, radios, alineación, colores e íconos del marco). Están en `app/shell.css` y en los tokens de `kit/kit.css`. Un cambio de esos números se mira primero en toda la ventana.
  - Inset: centro en 272, a 8 de la ventana, borde de 1 y radio 12. Panel de 348, a 4 del centro y 8 de la ventana. Página del panel con radio 10 arriba.
  - Flat: centro y panel pegados, separados por una línea. Panel de 360.
  - Sidebar: todo empieza a 16 del borde (imagen del workspace, íconos, etiquetas) y todo nombre en 40. Filas de 30.
  - El botón de cada lado va al final del lado que cierra, y viaja con su borde.
- **Decidido a propósito:** los botones de la ventana de Mac tienen su propia línea arriba del sidebar; cerrado, el sidebar desaparece en vez de quedar en íconos; la letra es Hanken; las etiquetas ("Bots", "Sessions") son oscuras para que se lean; el elegido no va en negrita.
- **Sidebar de un solo nivel.** Bots y sesiones no se despliegan. Los subagentes se ven en la bandeja del composer, y la luz de la fila dice lo más urgente del chat. De los suyos solo cuenta que trabajan o que él pide algo por ellos: que uno falle no pone la fila en rojo *(pedido por el usuario)*.
- **Íconos: Hugeicons,** el set gratis (Stroke Rounded, MIT), con trazo 1.7. Reemplaza a Lucide en todo el prototipo. Salen de `tools/icons.mjs`: ahí se agregan o cambian. Los estilos rellenos y duotono son de pago y no van en un repo público. Archivos, browser, terminal, rutinas y servicios en color siguen siendo dibujos nuestros.

## Decisiones del 25 dic (mandan sobre lo anterior)

- **El centro son tabs, siempre.** Library, Routines y Services son tabs como un chat, uno de cada uno. El sidebar los trae al frente, donde los dejaste; si ya estás ahí, vuelve al inicio del lugar. Cerrar su tab sí lo olvida (27 dic, abajo). Solo Settings esconde los tabs. *(Confirmado por el usuario.)*
- **El right panel es del chat.** Ahí va lo que el bot trabaja contigo. En Library, Routines y Services no existe. Un archivo abierto desde un chat va al lado; abierto desde Library o desde la búsqueda sin un chat delante, es un tab del centro. El tab en cursiva es de paso: el siguiente archivo lo reemplaza, doble clic lo deja. El menú ⋯ del archivo lo pasa de un lado al otro.
- **Routines y Services son tarjetas** (elegido entre tres versiones; las otras dos ya no están en el código). Blancas, con borde fino, dos por fila, y el detalle con el mismo ancho que la lista. Sin líneas entre los campos de un formulario. Toda la tarjeta abre, menos su control. Es la base para rediseñar Settings.
  - **Routines:** la tarjeta tiene la cara de su bot, nombre, switch, horario y, al final de esa línea, cuándo corre la próxima vez. Si la última falló, una luz roja sobre la cara, sin palabras *(27 dic, propuesta nuestra: la lista se mira todos los días; antes no decía nada de eso)*. En el detalle, sin cara en el título. Last runs es solo para leer. Pausar va en el menú ⋯ del detalle; el switch queda solo en la tarjeta.
  - **Services:** la tarjeta tiene nombre y su botón. Ni comando, ni carpeta, ni estado, menos una luz roja sobre el ícono si falló (27 dic).
  - **Services en worktrees:** un servicio se define una vez y corre en varios lugares, uno por worktree como máximo, igual que en la app. Todas las tarjetas tienen la misma forma: un botón (Start, Stop o Stop all), una flecha con todos los lugares y sus botones, y el ⋯ (27 dic). Una palabra junto al nombre dice dónde corre si no es la carpeta principal.
  - **Reiniciar:** el botón sigue siendo Stop, y mientras tanto su ícono es el de reiniciar, que gira. Nada se mueve (27 dic).
  - **Crew no asigna puertos.** El puerto es asunto del comando.
  - **En el composer, no** *(27 dic; pedido por el usuario)*: estaba a prueba en la bandeja y la cargaba. Un servicio se maneja desde su página y desde el command palette.
- **Horas:** siempre con minutos, "8:00 am", nunca "8 am".
- **Las bandejas grises (`.sec > .card`) no convencen:** no separan los elementos. Quedan en Settings y en los dialogs hasta que se rediseñen con las tarjetas.
- **Settings, Connectors:** una lista sin cajas. La segunda línea dice para qué sirve, o la cuenta si ya está conectado: es dato. Todo conector abre su página: los del catálogo, los conectados y los que traen los agentes.
- **Un menú con una sola opción no se dibuja:** ni ⋯, ni clic derecho. Si era la única forma de llegar a esa acción, va como botón directo, con su ícono, donde estaba el ⋯ (`src/kit/Choices.tsx`).
- **Dialogs:** la X tiene su propia línea. Debajo, el título y la acción de la página. La imagen del workspace se cambia solo en General. No hay página Changes. Una regla nueva se escribe en su formulario, con Cancel y Save.
- **Ruta de un archivo:** cada paso lleva a su carpeta (Files al lado de un chat, Library en un tab propio) y el ⋯ va pegado al nombre. Sin menú para cambiar a otro archivo.
- **Imágenes:** un clic acerca donde se hizo clic y otro vuelve. El gesto del trackpad acerca a la velocidad de la app actual, alrededor del puntero.

## Decisiones del 26 dic (mandan sobre lo anterior)

- **Grain, descartado.** Queda un solo estilo, el Default, en claro y oscuro, con dos layouts (Flat e Inset). La app nueva no lleva selector de estilo ni fondos.
- **El rediseño pasa a la app real** (`src/`), por partes y con el frontend nuevo. Primero solo el shell. Este prototipo queda como referencia de diseño.
- **Un solo New tab por franja,** en el centro y en el panel derecho. Pedir otro lleva al que ya hay, y el + se apaga mientras es el abierto.
- **El right panel no depende del tab.** Está en todos, también en Library, Routines y Services: queda abierto o cerrado como lo dejaste, y su botón nunca se va. Cada tab del centro guarda sus propios tabs del panel. Al cambiar de tab nada salta. Sin un workspace no hay panel. *Reemplaza "El right panel es del chat" (25 dic).*
- **Un lado que se cierra es una sola hoja que se va:** su contenido viaja con ella, sin desvanecerse, sin moverse en vertical y al paso del borde del centro. Mostrado sobre la ventana, el sidebar tiene la misma forma que fijo, así que fijarlo no mueve las filas más que esos 8 de margen.
- **Panel derecho: ⌘⌥B,** al lado de ⌘B para el sidebar, como en los editores. Reemplaza a ⌘J. ⌘1 a ⌘9 siguen la lista de workspaces tal como se ve, con Home primero, siempre.
- **Mismo aire a los lados que arriba:** tabs y botones de una franja van a la misma distancia de cada borde, también en el panel derecho. *(27 dic: 4 en Inset y 8 en Flat; antes 10.)*
- **Lista de workspaces** *(27 dic)*: tan ancha como sus nombres, sin espacio muerto, con el ícono de agarre solo al pasar por encima y sin guardarle lugar (pedido del usuario). La forma es nuestra: el agarre sale en el margen de la fila, a la izquierda de la imagen, y nada se tapa ni se mueve.
  - El abierto lleva su fila en azul suave, sin check *(28 dic)*; en los demás va al final la luz de lo que pasa ahí: azul te espera, rojo se detuvo, el anillo trabaja. Lo no leído no se marca.
  - No pasa de 240: un nombre más largo se corta. Dos con el mismo nombre dicen su máquina al lado, en gris, o su carpeta si están en la misma; Home no, que ya tiene su casa.
  - Se ordena arrastrando la fila entera, o con Alt y las flechas. Home va primero y no se mueve. Con muchos, la lista se desplaza y New workspace queda a la vista.
  - Todas las imágenes son el mismo cuadrado: una foto lo llena, y un logo redondo o suelto va sobre el mismo fondo que las letras.
- *(Reemplazado el 27 dic: es un dialog por pasos.)* **New workspace es la pantalla completa de Workspace settings,** con sus tabs (General, Folders, Connectors, Rules, Machines) y el mismo tamaño. Reemplaza el dialog corto de dos columnas (`surfaces/newworkspace.js`). Solo el nombre hace falta para crear, y desde el primer momento se puede dejar todo configurado.
  - **Create workspace** está al pie de todas las páginas, y es su único botón primario. Sin nombre, desde otro tab lleva a General con el nombre enfocado. Los tabs no llevan contadores ni marcas.
  - GitHub y las carpetas de una máquina se abren dentro de Folders, con flecha para volver. Sin una lista compartida entre máquinas, se elige una sola.
- **Menús:** una sola luz va de fila en fila, con el puntero y con las flechas, en todos los dropdowns. Una opción apagada no se enciende.
- **Los botones de la ventana no se mueven nunca** al abrir o cerrar un lado. Por eso la primera línea del sidebar va a la altura de los tabs. Se probó subir solo esa, y se descartó. *(27 dic: sube la línea entera, a 27 en Inset y a 22 en Flat; abajo.)*
- **Los dos lados cambian de ancho** arrastrando su borde, y el borde mismo se enciende: una línea de 1 a todo el alto que se desvanece en las puntas, sin píldora. Pasar por encima no la enciende: espera 100 ms. En Inset, la del panel va sobre el borde del panel, no en medio del espacio. Doble clic vuelve al ancho de siempre (272 y 360).
- **Dos franjas de tabs por workspace,** la del centro y la del panel derecho, con las mismas clases de tab y la misma página. Un chat o un lugar está en una de las dos: el sidebar lleva a donde está y abre el panel si estaba cerrado. Las dos se guardan al recargar. *Reemplaza "cada tab del centro guarda sus propios tabs del panel".*
- **Un tab se arrastra** dentro de su franja o a la otra. Los demás le hacen lugar, soltarlo en la página lo deja al final y queda abierto. Con el panel cerrado, sostenerlo junto al borde derecho lo abre. Escape lo devuelve todo. New tab no se arrastra.
- **El teclado actúa en el lado que usaste último** (Ctrl+Tab, ⌘T, ⌘W, ⌘⇧[ y ]), y el sidebar marca el tab abierto de ese lado. Al cerrar el panel vuelve al centro. Mostrarlo (⌘⌥B, su botón o el command palette) lo hace el lado en uso, así ⌘T abre ahí; el cursor no se mueve, y seguir escribiendo en el centro vuelve al centro *(27 dic, pedido por el usuario)*. Ctrl+Tab y Ctrl+Shift+Tab recorren la franja en orden, con Control también en Mac.
- **La franja se desplaza.** Primero se acortan los nombres; después se desplaza lo justo para mostrar el tab, en 160ms, con trackpad, rueda o las dos flechas, y se desvanece donde hay más. *Reemplaza "un tab se ve entero o no se ve, por páginas".*
- **Los tabs se portan como en Chrome.** ⌘⇧T reabre el último cerrado en su lado y su lugar (25 por workspace, también después de recargar; New tab no cuenta). Cerrar el abierto vuelve al tab desde donde se abrió si no fuiste a otro; si no, al siguiente. Al cerrar con el mouse los anchos esperan a que el puntero salga, así la próxima X queda debajo. Desde el sidebar se abre junto al abierto; ⌘T y + van al final. El clic derecho tiene Close, Close others, Close to the right, Reopen closed tab y mover al otro lado. *Se quedan las reglas propias: un solo New tab por franja, y ⌘1 a ⌘9 para los workspaces.*
- **Formularios y listas, sin bandejas grises.** Reemplaza las bandejas hundidas en todas partes, dialogs y Settings incluidos.
  - **Un formulario va directo sobre la hoja,** sin caja. Etiqueta arriba, en medium; el control debajo, a todo el ancho, blanco con su borde fino; 20 entre campos y ninguna línea. Un switch es la excepción: va primero, donde empiezan los demás campos, y su nombre enseguida, a 10, en una línea; el nombre también se puede pulsar (27 dic). En las filas de una lista el switch sigue al final.
  - **Una lista es una sola tarjeta blanca** con borde fino. Sus filas se separan con una línea que empieza bajo los nombres, no bajo los íconos. Dentro nada lleva borde propio, menos un botón. Una lista vacía no es una tarjeta vacía: quedan los botones para agregar, o unas palabras donde no se puede agregar.
  - **Los botones para agregar van en la línea del título, a la derecha.** Con la lista vacía, en el centro, bajo el dibujo de la sección *(27 dic)*. En oscuro, el borde de la tarjeta se ve más que las líneas de adentro.

## Decisiones de la noche del 26 dic (mandan sobre lo anterior)

- **Bots en el sidebar como en Grok:** filas de dos líneas, el nombre y el último mensaje. Arrastrar uno arriba lo destaca en una grilla con la cara grande.
- **Chat:** un bot conversa con burbujas; una sesión es texto sobre la hoja, con el mensaje de la persona en burbuja a la derecha. Lo que hizo el agente se pliega en una línea. Por ahora solo texto y tool calls.
- **Permisos y preguntas:** una tarjeta sencilla: sin badge y sin avatares. Respondida, se vuelve una fila con lo que se decidió.
- **Command palette:** nuevo. Es también la búsqueda del sidebar.
- **New tab del panel derecho:** un campo arriba, «Tools» (Browser, Terminal y Files) y «Recent»: hasta 6, lo último que abriste en este workspace y ya no está abierto; si faltan, los chats que se movieron último. El campo busca chats y lugares por nombre y solo promete eso.
  - Elegir algo ocupa el lugar del New tab, o lleva a donde ya esté abierto. El campo toma el foco si abriste tú el tab, nunca si aparece solo. Columna de 560 como máximo, centrada.
  - El del centro es otra página, la del composer, con las mismas Tools (27 dic, abajo).
- **Con un dialog abierto los atajos de la ventana esperan.** Solo ⌘W hace algo: lo cierra, igual que Escape.
- **El + del sidebar:** New tab *(27 dic, pedido por el usuario: antes New session)*, New bot y, aparte, New workspace. Un servicio se crea desde su propia página; una rutina, desde la suya, desde un chat o desde un bot.

## Decisiones del 26 dic por la tarde

- **Browser y Terminal son tabs** de cualquiera de los dos lados. Se abren desde el New tab de cualquiera de los dos y desde el command palette. *(Pedido por el usuario.)*
- **Ventana de contexto en el composer:** un anillo al final de la bandeja, debajo de Send, con la línea de 2. Al abrirlo dice cuánto lleva y cuánto cabe. Una sesión nueva no lo tiene. Un bot tampoco *(pedido por el usuario, 27 dic)*: empieza de nuevo solo. *(Pedido por el usuario; el lugar, a prueba desde el 27 dic: antes estaba junto al modelo.)* Es una banda gruesa de corte recto, más grande que el anillo que gira, para que no parezca que algo trabaja. Sin lectura no hay nada ni un hueco; la primera que llega abre su lugar.
- **Botón de Services:** solo lleva flecha si hay worktrees. Start y Stop miden lo mismo, así uno queda justo donde estaba el otro (27 dic). *(Pedido por el usuario.)*
- **Páginas de una rutina o un servicio** *(26 dic, segunda vuelta; pedido por el usuario)*. *Reemplaza la ruta «Services / New service», «Create service» y «Create routine», y la segunda columna.*
  - **Cada palabra, una vez.** Encima del título solo está la vuelta: una flecha y «Services», pequeña y con aire. El botón que guarda dice **Save**, para algo nuevo y para lo que ya existe.
  - **Una columna.** Nombre y carpeta (o bot) comparten línea donde cabe; comando y variables van enteros. Debajo del formulario va **Output**, siempre con ese nombre: 14 líneas de alto con su propio scroll, sigue el final, y una línea larga continúa más adentro. En Routines, ahí va Last runs. Con varios worktrees se lee una salida a la vez, y los nombres de los lugares están en la línea de «Output» junto a los botones del elegido.
  - **Save está siempre,** al final a la derecha, apagado mientras no haya cambios. Cancel aparece a su lado solo con cambios. El problema de guardar va en la misma línea.
  - Las acciones van junto al título, en un solo grupo de botones que termina en su ⋯ (27 dic, abajo), y nada se mueve al pasar de un estado a otro. Al pie del formulario solo están Cancel y Save. Lo que correría la versión sin guardar espera.
- **Lo que dice un servicio es verdad** *(26 dic; pedido por el usuario)*: lo que no corre ofrece **Start**, también si falló. Lo que está arriba de cualquier forma (también pausado, o esperando a reiniciarse tras caer) ofrece siempre **Stop**, y **Restart** en su ⋯; pausado, también **Resume** (27 dic). Igual en la tarjeta y en la flecha de los worktrees. Como el botón ya no dice que falló, lo dice una luz roja sobre su ícono, abajo a la derecha, y los nombres empiezan y terminan igual (27 dic). *Reemplaza el Restart de lo que falló (25 dic).*
- **Una línea en un menú separa dos grupos,** nunca va sola.
- **Sin tooltip en un nombre que se lee entero** *(26 dic)*: solo si está cortado.
- **Responsive en el browser** *(26 dic; pedido por el usuario)*: un botón en la barra de la página, que empieza en Phone. Debajo, los tres tamaños, ancho y alto para escribir, el botón que los intercambia y la x. La página va centrada de lado a lado y colgada de arriba, nunca más grande que su tamaño real, y se arrastra por su derecha, su pie y su esquina. Sale del menú ⋯.
- **En un lado angosto cede Forward** *(26 dic)*: bajo 400 de ancho solo está mientras hay adónde ir. Así la dirección conserva los 194 que tenía.
- **History es un tab, no un popup** *(26 dic; el usuario no lo quería en un popup)*: uno por workspace, al lado de la página desde donde se pide, y no está en el sidebar. Por día, cada dirección una vez con su última visita, con búsqueda. Lo que se abre queda a su lado y al cerrarlo se vuelve. Con poco ancho, el sitio va bajo el título.

## Decisiones del 27 dic (mandan sobre lo anterior)

- **New session no existe: lo que hay es New tab** *(27 dic, pedido por el usuario)*. El del centro es la página de una sesión en la que no se ha dicho nada: «What's next?», el composer del chat con su bandeja y debajo Browser, Terminal y Files, en una fila callada y centrada; después, las tarjetas. Se abre desde el + del sidebar, con ⌘N, con ⌘T y desde el command palette.
  - **Browser, Terminal y Files se abren en su lugar.** Son la misma lista y el mismo orden que en el New tab del panel derecho. Con algo escrito la fila se atenúa con las tarjetas, y se va con el primer mensaje. Flecha abajo desde el composer vacío llega a la fila y después a las tarjetas; Escape vuelve.
  - **El composer está siempre a la misma altura,** haya tarjetas o no. *Reemplaza el composer más abajo cuando no había.*
  - **El tab se llama New tab, con el mismo ícono en los dos lados,** también con algo escrito, hasta el primer mensaje.
  - **Se abre al momento,** con el teclado en el campo, y la sesión se crea mientras tanto. Con el primer mensaje el composer baja a su lugar de siempre en un solo movimiento de 200 ms, y es el mismo: no se redibuja.
  - **Hasta que se dice algo no está en ninguna lista** (sidebar, búsqueda, Recent, menciones). Pedir otra lleva a la que ya hay, si está vacía. Al cerrar su tab sin nada escrito se borra; con algo escrito se queda, y entonces sí está en el sidebar.
  - **La máquina y la carpeta se eligen en la bandeja, solo hasta el primer mensaje.** Folder solo está si el workspace tiene un repositorio: «Main folder», sus worktrees por rama y «New worktree», que pide el nombre ahí mismo. Lo escrito y lo adjunto van con ella. Después la máquina es solo texto, y la carpeta también, si es un worktree.
  - **Empieza con el modelo y el effort que se eligieron por última vez** en una sesión, o si no con el agente preferido. Los permisos no se heredan: el valor general, o Auto.
  - **Si no se pudo crear, se dice debajo del composer** en una línea, con Try again. Lo escrito no se pierde.
- **El campo del composer no dice el nombre del chat** *(pedido por el usuario)*: «Write a message» en todos, «Answer above, or write here» mientras espera una respuesta, y «Ask anything» en una sesión nueva.
- **Un servicio o una rutina se maneja con un solo grupo de botones** *(pedido por el usuario; reemplaza los botones sueltos y el ícono de borrar del 26 dic)*: una caja con sus partes separadas por una línea fina, la misma en la tarjeta de un servicio y en la página.
  - **Services: [Stop | ⋯], o [Start | ⋯].** Con varios lugares, [Stop all | flecha | ⋯]. En el ⋯, siempre las mismas líneas: Restart (Restart all si corre en varios), una línea y Delete. Lo que no se puede ahora está apagado, no desaparece. Pausado, Resume va primero.
  - **Routines: [Run now | ⋯],** y en el ⋯ Pause o Resume, una línea y Delete.
  - **Delete pregunta en el mismo lugar.** El segundo clic de un doble clic no responde a una pregunta.
  - **El lugar elegido en Output** tiene [Restart | Stop] con palabras, y solo íconos en un lado angosto. En la lista de lugares de la flecha van íconos sueltos: una caja por fila pesa demasiado.
- **Cerrar el tab de Routines o Services olvida dónde estaba** *(pedido por el usuario)*: la próxima vez abre en su lista, se cierre y se abra como sea. Ir a otro tab, al otro lado o a otro workspace no es cerrar. Con algo escrito sin guardar, va al tab y pregunta: Discard lo cierra, Keep editing deja todo como estaba. Como en una terminal, cerrarlo otra vez mientras pregunta lo cierra.
- **Services sale de la bandeja del composer** *(pedido por el usuario)*: se maneja desde su página y desde el command palette.
- **Command palette, sin nada escrito** *(pedido por el usuario)*: una cosa (un lugar, algo que se crea, un chat, un workspace) lleva su dibujo o su imagen; una orden sobre lo que ya está abierto lleva ícono gris; y cada grupo es entero de una clase. En orden: **New** (New tab siempre la primera y la elegida), **This chat** (solo con un chat abierto), **Go to** (Library, Routines, Services), **Recent**, **Workspaces** y **Window** (Reopen closed tab, los lados, el layout y el tema). New es una fila de fichas con el dibujo grande y su nombre corto, con flechas a los lados, abajo a la lista y arriba a la ficha donde estaba. La lista mide hasta 500 de alto. Con algo escrito todo son filas y manda lo mejor primero: ahí las dos clases conviven. *Reemplaza Actions, Go to, Recent y Window (28 dic).*
- **Las imágenes se ven en el chat** *(27 dic; pedido por el usuario; las medidas son propuesta nuestra)*. La que escribe un agente va donde la escribió, entera, con esquinas y su línea fina: una sola mide 240 de alto (180 en un lado angosto); varias juntas van lado a lado, dos o tres por línea, más bajas.
  - **El alto está antes que la imagen y no cambia al llegar.** El ancho sigue su forma. Una muy ancha o muy pequeña va entera en el medio de su marco. La que no se puede leer es sus palabras, con su ruta como título.
  - **Una de la web no se pide nunca:** es un enlace. Un mensaje podría usarla para sacar datos.
  - **Una transparente va sobre claro u oscuro** según sus tintas, sea cual sea el tema.
- **Lo que un agente vio se ve sin desplegar** *(27 dic)*: bajo la línea de lo que hizo van las últimas cuatro imágenes de sus herramientas, de 84 por 56, sin contador. Al desplegarla se van, porque cada paso tiene las suyas.
- **Visor de imágenes** *(27 dic; pedido por el usuario)*: cualquier imagen del chat, y las adjuntas antes de enviar, se abre sobre toda la ventana, en el fondo del tema y sin nada detrás. Sale de donde estaba y vuelve ahí en 200 ms. En cada cuadro la imagen se ve una sola vez, sin parpadear al salir ni al volver *(27 dic, pedido por el usuario)*. En el teléfono se pasa de una a otra deslizando, se cierra bajándola con el dedo, y el pellizco y el doble toque acercan *(29 dic, pedido por el usuario)*.
  - Empieza entera y nunca más grande que ella misma. Un clic va a sus píxeles donde cayó, otro vuelve; también el gesto, ⌘ con la rueda, + - 0, arrastrar y las flechas.
  - Izquierda y derecha recorren las imágenes del chat, sin dar la vuelta, con «3 of 12» solo si hay más de una. Copy, Save y, si está en este computador, abrirla con otra app. Con zoom, los botones llevan su propio fondo.
  - Al cerrar, el teclado vuelve a donde estaba: si escribías, al campo.

## Decisiones del 27 dic: avisos (mandan sobre lo anterior)

- **Una noticia, un aviso** *(pedido por el usuario)*. Con la ventana delante, un aviso dentro de la app y nunca uno del sistema. Con la ventana detrás, uno del sistema y ninguno dentro. Si la página de lo que pasó está a la vista, ninguno. Al verla, el aviso se va de los dos sitios.
- **Qué es noticia:** un servicio que falló o quedó detenido por caer una y otra vez; un chat que terminó, que falló, o que pide permiso o una respuesta. El fin de un subagente no, ni que falle. Un subagente nunca pide nada a la persona: si necesita algo que quien lo empezó no puede decidir, lo pide el chat de arriba, en su nombre y con su aviso, y dice para cuál es. La lista de servicios no cuenta como verlo: su tarjeta no dice por qué falló.
- **Lugar: abajo a la derecha del centro,** a 16 de sus bordes. En un chat, justo encima del composer, tenga la altura que tenga; en New tab, en la esquina. Arriba tapaban los botones de las páginas. Solo los avisos reciben el puntero, no lo que hay entre ellos.
  - **Nunca tapan una tarjeta que espera respuesta** *(29 dic, pedido por el usuario)*. Si está donde van, se ponen 8 por encima de ella, y si ahí no caben, sobre el composer. El que ya estaba se desliza hasta su lugar, y vuelve al responderla.
- **Forma del toast:** 324 de ancho (menos en un centro angosto, para no tapar lo que se escribe en un terminal), 10 entre uno y otro. El nuevo abajo y delante; detrás asoman dos, 10 cada uno. Con el puntero encima se abren hacia arriba y su tiempo se detiene.
  - Quién es a la izquierda (la cara del bot, la marca del proveedor, el ícono del servicio), con la luz roja en la esquina si falló. El título en medium y una sola línea debajo. Sin fondo de color ni badges.
  - 8 segundos lo que espera a la persona o falló, 5 lo demás. El tiempo también espera si la ventana está detrás o hay un dialog encima.
  - Muchos a la vez: tres y una cuenta («4 more chats finished»). Lo que espera a la persona nunca se cuenta: se muestra.
- **Teclado:** F8 lleva al más nuevo, también desde un terminal o una página, y solo mientras hay alguno. Enter abre, Escape cierra uno, y el foco vuelve a donde estaba.

## Decisiones del 27 dic: el perfil de un bot (mandan sobre lo anterior)

- **Un bot tiene su perfil: un tab propio, uno por bot** *(pedido por el usuario: un lugar para ver su library y sus memorias; la forma es propuesta nuestra)*. Lleva su cara y su nombre *(pedido por el usuario, 27 dic, de noche; antes decía «Profile»)*. Vive en cualquiera de los dos lados, y se ordena por su ancho: a 340 en una columna, a 900 con la memoria en dos.
  - **Se llega** por su cara y «Profile» arriba de su chat, en un pill que flota sobre lo dicho, sin fila ni fondo propios *(pedido por el usuario, 27 dic, de noche)*: lo primero que se dijo empieza debajo y lo demás pasa por detrás; por el clic derecho en el sidebar y en su tab; y por el command palette («Profile of …»). Desde el chat se abre **al lado de la conversación**. Con el chat fuera de la vista, en el centro.
  - **Se vuelve** con Message, que lleva al chat con el teclado en el campo.
- **Orden:** quién es, Memory, Library, Routines y, al final y más callado, Runs with (modelo, permisos, máquina, conectores). En el ⋯ junto a Message, Pin to top, una línea y Delete, que pregunta.
- **Quién es se cambia donde se lee.** El nombre parece texto, se enciende al pasar y es un campo al pulsarlo. Se guarda al salir, sin Save; Escape lo devuelve. **Su descripción no se muestra** *(pedido por el usuario, 27 dic, de noche)*, ni aquí ni en el sidebar: es para los agentes. La cara se cambia con una pulsada.
- **Memory son dos listas: «From you» y «Learned».** Así cada palabra se dice una vez, y lo que aprendió solo, que es lo que hay que revisar, está aparte. En el perfil van las últimas de cada una (3, o 2 en un lado angosto); See all las abre todas, con búsqueda.
  - Una se corrige en su misma fila. Forget pregunta. **Always keep** la pasa a «From you»: el bot puede cambiar u olvidar lo que aprendió, nunca lo que se le dijo.
- **Library muestra cada archivo como en la Library del workspace** (27 dic, abajo): las mismas tarjetas, barra y lista. Una imagen abre el visor; lo demás, una página para leerlo ahí mismo.
- **Routines dice qué hizo cada una la última vez.** Se abren en Routines, en el mismo lado que el perfil, y Add empieza una que ya es de ese bot.
- **Un bot recién hecho no tiene cajas vacías:** cada parte ofrece dos o tres maneras de empezar («How you like your answers», «Give it a file», «Every morning»), que hacen algo de verdad.
- **Nada dice «Preview»** ni que falta algo: lo que una máquina no sabe hacer se actúa *(regla del usuario, 27 dic)*. La Library de un bot, si su máquina no la tiene, está vacía, con sus formas de empezar.

## Decisiones del 27 dic: hacer y ajustar un workspace (mandan sobre lo anterior)

- **New workspace es un dialog por pasos, sobre lo que se está haciendo** *(pedido por el usuario el 27 dic, de día: ni tab ni página, y con cuidado en cada detalle)*. *Reemplaza la página que ocupaba la ventana y el sidebar que la dibujaba.* Mide 520. Los pasos no se muestran *(28 dic, pedido por el usuario)*: se vuelve con Back, en el pie. El paso entra desde el lado al que se va, 24 px en 320 ms, y la tarjeta sigue su altura.
  - **La pregunta es el título:** «What is this workspace for?», «What should agents know about?» y «What can it use?». Sin ninguna cuenta conectada son dos.
  - **Name:** la imagen a 92, el nombre al lado y las demás debajo del nombre. Tiene imagen desde el principio y cambia con el nombre. La cara y el nombre de un bot tienen la misma composición.
  - **Context** *(pedido por el usuario, 27 dic; antes «Files»)*: lo que uno le contaría a alguien sobre este trabajo. Una carpeta no es donde se guardan archivos, es algo suyo que se enlaza para que los agentes entiendan.
    - Primero **Description**, opcional: «Explain the work in your own words». Es la descripción del workspace, que los agentes leen. Va arriba para que no se mueva cuando la lista crece.
    - **«Link a folder»** (en otra máquina, «Link a folder on devbox») y **«Add a repository»**. Una carpeta se enlaza donde está; un repositorio con dirección se copia, así que ahí no se dice «Link» *(la palabra es propuesta nuestra)*.
  - **Las dos tarjetas** tienen su dibujo: una carpeta en color que se abre un poco y las marcas de GitHub, GitLab y un enlace. Lo elegido va debajo, con nombre, lugar y una ×. Una carpeta que se suelta en la ventana se agrega, y una imagen es la del workspace. GitHub y las carpetas de otra máquina son páginas ahí mismo, con la vuelta junto al título.
  - **Connectors:** una columna, cada logo en su cuadro, con su cuenta y su switch.
  - **Pie:** Back a la izquierda y un solo botón a la derecha: **Continue**, **Create** en el último y, en Context sin nada escrito ni elegido, **Skip** callado. ⌘Enter crea desde cualquiera de las preguntas.
  - **Enlazar y crear nunca están juntos en pantalla** *(pedido por el usuario, 27 dic: por costumbre se pulsaba Create y el workspace salía sin la carpeta)*. Una página tiene una sola acción principal, la suya, en el pie. Create solo existe en la última pregunta.
    - **Which folder?:** «Link bakery-site», con el nombre de la carpeta en la que se está o del repositorio marcado. En el home y en lo que no se puede, «Link» apagado; si ya está, «Linked». Enlaza y vuelve a Context; si no se puede, se queda y dice por qué.
    - **Which repository?:** se marcan y el pie los agrega: «Add», «Add shop», «Add 2 repositories». Un enlace escrito es «Add link». La flecha de volver suelta lo marcado. Los que ya están dicen «Added» y no se pulsan: se quitan en la lista de Context.
    - Sin nada conectado, en Accounts, en Another server y al instalar la herramienta no hay pie: esas páginas tienen su propio botón *(propuesta nuestra)*.
    - Enter y ⌘Enter hacen lo de esa página, nunca crean. El segundo clic de un doble clic y un Enter sostenido no llegan a Create, que aparece en el mismo sitio.
    - En los settings de un workspace no hay Create, así que ahí cada elección se guarda al momento, como antes.
  - Escape, la ×, ⌘W o pulsar afuera lo cierran, también con algo escrito, **sin preguntar** *(pedido por el usuario, 27 dic: quitar la confirmación en New bot y New workspace)*. Lo escrito se pierde. En repositorios o carpetas, Escape borra la búsqueda y después vuelve. Donde un dialog sí pregunta (New routine, editar una máquina), la pregunta es otro dialog pequeño que toma su lugar, nunca encima ni en el pie.
  - **La máquina es un campo del formulario,** arriba de las tarjetas: su nombre y un select con su flecha *(pedido por el usuario: parecía texto)*.
  - **Carpetas:** el camino es siempre el real, desde Home si está dentro; lo escrito (`../`, `~`, un enlace) se resuelve antes de mostrarse. Flechas, Tab completa, Enter entra o marca un repositorio (y otra vez, lo enlaza), ⌘Enter hace lo del pie y Backspace sin nada escrito sube. El disco, el home, lo de Crew y las carpetas del sistema no se agregan, y se dice por qué.
  - **Al crearlo se ve hecho menos de un segundo** (su imagen y un visto) y termina en una sesión nueva de ese workspace. Lo que no se pudo guardar se dice antes de entrar.
- **La imagen de un workspace la dibuja su nombre** *(propuesta nuestra, a prueba)*: una forma en puntos (dithering) de una sola tinta sobre su tono claro, siempre la misma para el mismo nombre. Debajo, otras tres, sus iniciales, otra tanda y una imagen propia. Los que ya existían siguen con la suya.
- **Workspace settings, completos y sin guía** *(pedido por el usuario)*. Los abre el botón junto al nombre. El mismo marco que Settings: el sidebar pasa a ser sus secciones, y arriba la vuelta con su imagen y su nombre.
  - **General** (imagen, nombre y Delete workspace), **Context, Connectors, Rules y Machines.** Context *(pedido por el usuario, 27 dic; antes «Folders»)* tiene la descripción, con su Save, y debajo «Folders and repositories» con su Add; la descripción ya no está en General. Una columna, en el lenguaje de Services y Routines. Un switch, una carpeta o una imagen cambian al momento; lo que se escribe lleva Save, y salir sin guardar pregunta.
  - Una regla se escribe y se corrige en su mismo lugar. Una fila dice el nombre solo (el dueño al lado en gris, si hay más de uno); debajo, «GitHub, ana/website» o la ruta desde el home, cortada al medio; o qué le pasa y Try again. La marca de GitHub para lo que viene de allá, la carpeta para lo demás: sin ícono de rama. Se agrega con un botón, «Add», y las mismas dos opciones. Quitarla no borra ningún archivo, y borrar el workspace tampoco: la pregunta lo dice.
  - **Connectors y Machines son los de Settings, vistos desde el workspace** *(pedido por el usuario: componentes distintos para lo mismo confunden)*: las mismas filas, palabras y página de cada uno. Solo se ve lo que el workspace usa, no un switch por cada cosa que hay. Las carpetas y repositorios de Context llevan las mismas filas.
    - **Add** es una tarjeta, la misma en los tres: primero lo que ya hay y aquí no se usa, que entra con una pulsada; bajo una línea, lo nuevo («New connector», «New machine»), que lleva a Settings *(pedido por el usuario)*. Desde siete hay un campo para buscar. Con una sola salida, va directo.
    - **De lo nuevo se vuelve solo:** al conectarlo o terminar de agregar la máquina, la ventana regresa a este workspace con eso ya puesto. Escape o la flecha también vuelven.
    - **Se quita con la × de su fila,** que pregunta y dice qué queda. Una cuenta de todos los workspaces sigue en los demás, y en los que se hagan después no entra sola.
    - **Sin carpetas ni repositorios, Context muestra las dos tarjetas de New workspace** *(pedido por el usuario)*, debajo de la descripción y de su mismo ancho. Una carpeta soltada en la página se agrega.
    - Sin ninguna cuenta en ningún lado se ven las populares, como en Settings. Con una sola máquina, «Only on this machine» y Add.
  - Quitarlo de una máquina pregunta, porque para lo que sus agentes hacen ahí. Siempre está en una.
  - Home no tiene nombre, imagen, máquinas ni Delete: sin General, abre en Context.

## Decisiones del 27 dic: la línea de arriba (mandan sobre lo anterior)

- **Los botones de la ventana suben, y con ellos toda la línea** *(pedido por el usuario: en el Mac se veían bajos)*. Su centro está a **27 en Inset** (antes 33) y a **22 en Flat** (antes 24), a la altura de los tabs, con el sidebar abierto o cerrado. Siguen sin moverse nunca.
  - La franja mide 36 en Inset y 44 en Flat (antes 48). Alrededor de un tab queda el mismo aire arriba que a los lados: 4 en Inset, que es la esquina de la hoja (12) menos la del tab (8), así una rodea a la otra; 8 en Flat.
  - De lado no cambian: el primero empieza a 17, con el centro a 23.
  - Son dos números, `--strip` y `--gap` en `shell.css`; todo lo que cuelga de la línea sale de ellos. Los de los botones están en `electron/main.ts`.

## Decisiones del 27 dic: Settings y Connectors (mandan sobre lo anterior)

- **El nombre es Connectors,** en toda la app y para siempre *(pedido por el usuario)*. Nunca Integrations, Apps, MCP ni servers en algo que lee una persona. A los populares les escribimos nosotros para qué sirven: lo del registro está escrito para developers.
- **Settings toma el lugar de la ventana, no abre un dialog.** El sidebar se desliza a sus secciones en 180 ms y el centro ocupa todo; los tabs y el lado derecho no están, pero siguen debajo como estaban: el tab, hasta dónde se leyó, lo escrito, las páginas y los terminales.
  - Se entra con el engranaje y con ⌘,. Se sale con la flecha, Escape, ⌘, o ⌘W, y el teclado vuelve a donde estaba. Una recarga se queda; abrir Crew otra vez, no.
  - Las secciones van en dos grupos con su etiqueta: **App** (Appearance, Notifications y Shortcuts, que aún son actuadas y no salen en un release) y **Agents** (Providers, Connectors y Devices). Se abre la primera de la lista. Sin búsqueda todavía. El botón del tema junto al engranaje queda solo donde no está Appearance *(28 dic)*.
  - **Browser** *(28 dic)*, en App tras Notifications y también en un release: buscador, enlaces en el navegador por defecto, borrar datos, si los agentes pueden usarlo (encendido, y piden permiso antes, *elegido por el usuario el 28 dic*) y los sitios con permiso, cada uno con cambiar y quitar. Donde la ventana no tiene navegador, como en el celular, la sección no está.
- **Connectors, la lista:** filas sin caja, dos por línea. Arriba, «Add your own» junto al título, y una barra como la de Library: clases a la izquierda y buscar a la derecha *(27 dic)*. Primero «Needs you», solo si hay algo; después «Connected», Google, «Popular» y al final «From your agents», lo que traen los agentes de su propia configuración. Lo demás del registro sale al buscar.
  - Al final de la fila, una sola cosa: + para conectar, «Sign in» o «Try again» si algo falla, y una flecha si ya está. Toda la fila abre su página.
  - Una fila que se acaba de conectar se queda donde estaba, con un visto, hasta que se filtra, se busca o se sale.
- **Conectar:** el + pregunta una vez dónde se usa, en una tarjeta pequeña con «All workspaces» ya elegido, y abre el navegador de la persona. La fila dice «Finish in your browser», con abrir otra vez y cancelar. Con un solo workspace no pregunta nada. Lo que no se conectó no deja nada atrás.
  - Uno que no es del propio servicio se lee en su página antes de conectarlo.
- **Machines** *(27 dic; desde el 28 dic es Devices, ver «Una sola red»)*: esta máquina primero. Debajo del nombre, si responde y su versión; al final, Update, Try again o la flecha.
  - **Su página:** los workspaces que tiene y, abajo, su dirección, su Crew y su sistema. En el ⋯, Edit (nombre, dirección y usuario, en un dialog), Restart Crew y Remove, que pregunta y no borra nada de ella. La que guarda los workspaces y los conectores no se puede quitar.
  - **Update** pregunta solo si hay chats trabajando: esperar a que terminen o cortarlos.
  - **Add machine es un dialog:** se elige uno de los que están en Tailscale, se ve lo que se va haciendo y, al final, su nombre. Cada problema se dice en palabras simples, con lo que se puede hacer y, si sirve, la orden para copiar.
- **La página de un conector:** sus cuentas, cada una con dónde se usa y su ⋯ (Sign in again, Rename si el servicio no dice quién es, Remove). Quitar la última cuenta quita el conector: no hay otro botón para eso. «Actions» va plegado, en lo que lee y lo que cambia, y cada cosa se apaga.
- **Add your own:** una dirección, un nombre si hace falta y dónde se usa. Si pide una clave, se pide ahí mismo, y no queda en la ventana.
- **De quién son:** los que guarda la máquina que tiene cuentas, aunque no sea la de esta ventana. Una máquina sin cuentas no cuenta. Si hay más de una, un selector en la línea del título, con el nombre de cada máquina. Lo nuevo se conecta en la que se ve.
- **Un logo que no se lee tiene su propio fondo:** claro si es de tinta oscura y el tema es oscuro, oscuro si es blanco y el tema es claro. Los demás van como son. Lo decide la pieza que los dibuja (`kit/Logo.tsx`), así que es igual en toda la app.
- **En la bandeja del composer hay siempre logos** *(27 dic, pedido por el usuario)*:
  - **Sin ninguno,** «Apps» y tres de los populares, al azar pero siempre los mismos en ese chat. Su menú ofrece seis: esos tres y los más conocidos de los demás. Son once los que hay (`lib/popularApps.ts`), y solo entra uno que se conecta sin pedir nada más y cuya dirección está en el registro.
  - **Con alguno,** los suyos: primero los que ese workspace usa y después, más tenues, los apagados. Hasta cuatro y «+2». Encender o apagar no cambia el ancho.
  - **Si se guardan donde no se llega,** «Connectors» con los mismos tres; lleva a la página.

## Decisiones del 27 dic: New bot (mandan sobre lo anterior)

- **New bot es un dialog con todos sus campos desde el principio** *(pedido por el usuario: «un paso siguiente que solo muestra más campos no es un wizard», y sin opciones predefinidas)*. *Reemplaza el tab de dos preguntas y sus cinco ejemplos.* Mide 480 y se abre desde el + del sidebar y el command palette.
  - **La cara a 92 y viva,** con el nombre al lado. Se cambia por partes desde ella (ver «La cara se elige por partes»).
  - **Instructions** crece hasta nueve líneas y después tiene su propio scroll. Puede quedar vacío.
  - **Model, Permissions y Machine son campos con su nombre, en una línea,** ya elegidos como en New tab. Machine solo está si hay más de una.
  - Cancel y Create. Enter pasa del nombre a las instrucciones, y ⌘Enter crea.
- **Hecho, su chat se abre en el centro y el bot habla primero.** Su cara va del dialog a su lugar en el chat; nada de eso con movimiento reducido.
- **Lo que impide crearlo se dice en el pie, junto a los botones:** un nombre que ya tiene otro bot del workspace, en gris lo que ya se sabe (la máquina apagada, el agente sin sesión o sin instalar) y en rojo lo que falló. Todo queda como estaba. Mayúsculas y espacios de más no hacen distinto un nombre.
- **Lo escrito sigue ahí al recargar.** Cerrarlo lo borra sin preguntar, como New workspace *(pedido por el usuario, 27 dic)*. Cerrarlo mientras se crea también borra el bot.

## Decisiones del 27 dic: Files (propuesta nuestra; el usuario no la ha visto)

- **Files es un tab, uno por workspace,** de cualquiera de los dos lados. Se abre desde el New tab de cualquiera de los dos y con ⌘P, con el teclado en su campo. En una página del browser ⌘P sigue imprimiendo.
  - Muestra la carpeta del workspace en la máquina del chat de delante; si ese chat trabaja en un worktree, la del worktree. Debajo del campo, máquina y carpeta, cada una solo si hay otra que elegir, como un menú callado con su flecha. Lo elegido vale hasta que hay otro chat delante.
  - Filas de 28, con una línea fina por nivel. Los nombres en tinta; lo que git ignora, más tenue. La línea de la carpeta del archivo abierto, más marcada. **Cada archivo y cada carpeta con el ícono de su tipo, en color** *(pedido por el usuario: todos grises no se distinguían)*: el mismo en el árbol, lo encontrado, el tab, la ruta, Search, el command palette, New tab, los adjuntos y las descargas. Son los del tema Symbols (MIT), más dos nuestros: Word y presentaciones. En los pasos de un agente sigue el ícono de lo que hizo. Una carpeta abierta la dice su flecha. Con una sola carpeta enlazada en el workspace, la raíz no es una fila: lo suyo es el primer nivel. En el centro, ancho, campo y filas van en una columna de 720.
  - **Un solo campo para buscar:** primero los nombres y, bajo «In files», las líneas. Lo buscado sigue ahí al volver.
- **Un archivo se abre de paso,** con el nombre en cursiva: el siguiente toma su lugar. Se queda con doble clic, al escribir en él o al moverlo. Desde un chat, al lado de la conversación. Los que solo se miraron no van a Recent.
- **Arriba, dónde está,** y el ⋯ junto al nombre: Find, Replace, Go to line, Copy path y mover al otro lado; según el archivo, Open as a page y Show in its folder. Con poco ancho, las carpetas van en un menú detrás de un solo ícono.
- **Read y Edit** en Markdown, tablas y SVG; se empieza leyendo, salvo si se pidió una línea. Lo demás es su texto. Una imagen se ve entera ahí mismo, y un clic la abre en el visor.
- **Save aparece arriba a la derecha solo con cambios,** además de ⌘S. En el tab, un punto gris donde va la X. No guarda solo.
- **Si el archivo cambió en el disco,** entra solo cuando no hay nada sin guardar. Si lo hay, se dice al pie: «This file was changed while you were editing», con «Load the new one» o «Keep mine». La primera se puede deshacer.
- **Cerrar con cambios pregunta al pie,** como un terminal. Cerrar otra vez los descarta, solo si la pregunta está a la vista. Close others pregunta por cada archivo, uno tras otro; «Keep editing» detiene lo que quedaba. Borrar un workspace nombra lo que se perdería. Lo escrito y su deshacer siguen ahí al ir a otro tab y al recargar.
- **Un archivo borrado se dice,** y si estaba abierto se puede poner de nuevo: «Put it back».
- **Una ruta en un chat es un enlace solo si el archivo existe,** en su línea si la dice. Lo que no está queda como texto.
- **Colores del código: cuatro** (palabras del lenguaje, textos, valores y nombres); lo demás es tinta.

## Decisiones del 27 dic: buscar en un chat (propuesta nuestra)

- **⌘F en un chat es la misma barra** que en el browser y en un terminal, en el mismo lugar: Enter y ⇧Enter, ⌘G y ⌘⇧G, y Escape devuelve el teclado a donde estaba. Quien no conoce la tecla la encuentra con el clic derecho en el tab: «Find in chat». Nada nuevo sobre la conversación.
- **Cuenta mensajes, no palabras,** en toda la conversación. Empieza en el más cercano hacia arriba y sigue el orden en que se dijo. Las del mensaje elegido van en azul lleno; las demás, suave. El azul es el mismo que en un terminal.
- **Busca en lo que se dijo:** la persona, los agentes y las notas. No en lo que pensó ni en lo que imprimieron sus herramientas. Una nota plegada se abre al llegar a ella.
- **Lo que la persona abrió en un chat sigue abierto,** vaya donde vaya en él, y al volver a su tab.
- **⌘G y ⌘⇧G van en todas las barras de buscar:** chat, browser, terminal y archivo.

## Decisiones del 27 dic: repositorios de cualquier git (mandan sobre lo anterior)

*Reemplaza «conectar GitHub» del mismo día.* La medida es del usuario: «desde una diseñadora que solo usa git con interfaz hasta un programador con el CLI instalado».

- **«GitHub» pasa a ser «Add a repository»,** con tres marcas: GitHub, GitLab y un enlace. Siempre las mismas, así la tarjeta no cambia mientras se mira. Se abre igual desde New workspace y desde Context.
- **Cada git con el color de su marca:** GitLab naranja, Bitbucket azul, GitHub en tinta y un enlace quieto para cualquier otro servidor, igual en las tarjetas y las filas. La carpeta de color es solo para carpetas.
- **El dialog mide lo que tiene,** hasta donde la lista empieza a moverse. Mientras se escribe no cambia; lo hace una vez, con calma, cuando lo encontrado está quieto.
- **Sin nada conectado,** una tarjeta con GitHub, GitLab y Another server, cada una con su Connect, y debajo «Or paste a link». Nada habla de herramientas ni de tokens hasta que hace falta.
  - **GitHub:** el código, grande y ya copiado, y «Open GitHub», en ese mismo lugar. Al aprobarlo la lista aparece sola.
  - **GitLab:** su página en el navegador, y la fila espera con Cancel.
  - **Another server:** la dirección, y al seguir, debajo, «git.acme.com needs to know who you are» con el token. Una dirección de un repositorio entero va a la lista como enlace.
  - **Lo que sale mal** se dice en su fila, con un solo botón. Las demás siguen ahí.
- **Con algo conectado o encontrado, la lista de una vez.** Un grupo por cuenta, con su marca y de quién es: «ana on GitLab». Si es de la herramienta que ya tenía, «ana from GitHub CLI»; quien la conectó desde Crew no lee eso, sino «ana on GitHub». Cada repositorio sale una vez. **Una sola búsqueda** para todos; lo demás de GitHub va debajo.
- **Un enlace, en cualquier momento** y de cualquier git, también de cualquier página de un repositorio en GitHub, GitLab, Bitbucket o Codeberg.
- **«Connect another»,** al final de la lista, abre Accounts: las conectadas, con Disconnect, y las que faltan.
- **Salir a la mitad lo termina:** Cancel, Escape (un paso cada vez), irse o recargar. Pegar un enlace mientras tanto, no.
- **La marca de su git** la llevan GitHub, GitLab y Bitbucket; de cualquier otro, la carpeta.
- **Crew no cambia cómo git entra a GitHub fuera de Crew.**
- **Aún sin backend, por decisión del usuario:** las cuentas se actúan enteras en desarrollo y ningún texto lo dice. En una versión publicada solo se ofrece lo que es real: GitHub con la herramienta de la máquina (y «Install» si no está, al pulsar Connect) y los enlaces. El diseño completo está en `~/crew-detalle-2026-12-27/GIT-PROVIDERS.md`.

## Decisiones del 27 dic: Library del workspace (propuesta nuestra)

- **Cómo se ve** *(pedido por el usuario)*. Vacía: una línea, «Your files, and those your agents make, are kept here», y **Add files**. *(El usuario: que invitara a crear una sesión no tenía sentido.)*
  - **Folders:** primero las de la persona, por nombre, y después las que se llenan solas: una por cada bot o chat con archivos, y «From you». Las suyas son una carpeta limpia; las otras llevan encima la cara del bot o un ícono. All, Yours y By chat solo si hay de ambas, en la misma línea de «Folders n», antes de New folder, así las tarjetas empiezan a la misma altura que dentro de una carpeta; en lo angosto New folder queda en su ícono y los filtros se desplazan si no caben *(27 dic, pedido por el usuario)*. Dos filas y «See all».
  - **Files, una sola barra:** clases a la izquierda; a la derecha, orden (Last first, Name, Size), cuadrícula o lista, y buscar. Vista y orden se guardan, iguales en toda la app.
  - **Sin grupos por fecha:** cada archivo ya dice cuándo (hoy, la hora), y los grupos dejaban filas a medias.
  - **Una hoja de papel** para lo que no es imagen: sus líneas siguen lo que dice el archivo, como barras, y su etiqueta es la extensión en el color de su clase (`--file-*`). Lo que no se puede leer lleva un dibujo fijo de su clase. Al pasar se mueve la hoja, no la tarjeta.
  - **Debajo:** el nombre con su extensión, cuándo y de quién; dentro de una carpeta, solo cuándo.
- **Los títulos de página son de 24/32, peso 500,** en todas. Library, Routines y Services empiezan en el mismo punto y usan hasta 1094 de ancho.
- **Abrir:** una imagen abre el visor y recorre las que se ven; lo escrito (texto, tablas, código) abre su tab de archivo en el centro; lo demás (PDF, zip, un archivo que ya no está) una página con «Go to chat» y «Copy path»; bajo «This file can’t be shown here», «Open with another app» si el archivo está en este computador. En cualquier tarjeta, el clic derecho tiene las dos.
- **Uno que ya no está en el disco** se ve apagado.
- **En una máquina con Crew 0.13.1 todo se actúa en la ventana,** sin decirlo: archivos de muestra, carpetas, mover, borrar y agregar, y sigue ahí al recargar (`src/state/pretend*.pretend.ts`). En un release no existe *(regla del usuario: la interfaz nunca habla de lo que nos falta)*.

### Ordenar la Library *(pedido por el usuario: «crear carpetas, soltar archivos, mover archivos»; la forma es propuesta nuestra)*

- **New folder** se escribe sobre su tarjeta, donde va a quedar. Enter o salir la guarda, Escape no. Un nombre ocupado se dice ahí mismo. Renombrar es igual, en la tarjeta (menú o F2) o en el título de su página.
- **La página de una carpeta** es como Library *(27 dic, pedido por el usuario: nada cambia de lugar entre una y otra)*: el camino de vuelta por pasos («Library / House»), y en la cabecera solo ⋯ (Rename, Move to…, Delete) y Add files. Debajo «Folders n» con New folder a su derecha, las tarjetas y «Files n» con su barra, en el mismo lugar que en Library. New folder va siempre en esa línea, también con All, Yours y By chat. Vacía, el centro de lo que queda solo dice que está vacía. En las que se llenan solas, «Files n» empieza donde «Folders n».
- **Add files** abre la ventana del sistema. Cada archivo aparece en su lugar con su avance; si falla dice por qué, con Try again. Un nombre repetido recibe número.
- **Soltar:** en la página, en una carpeta o en un paso del camino, también carpetas enteras (hasta 500 archivos). Una carpeta sobre la que se espera se abre. En las que se llenan solas no se puede, y dice de quién son.
- **Un archivo en una carpeta suya sale de la lista principal y ya no caduca.** Buscar mira en todas y dice en cuál está. En la de su bot sigue estando.
- **Caduca pronto:** «Deleted in 3 days», en el lugar de la fecha, solo los últimos tres días.
- **⋯ al pasar por una tarjeta** abre el mismo menú que el clic derecho. Con varios elegidos dice «3 files» una vez y actúa sobre todos.
- **Borrar no pregunta: se deshace** desde su aviso, o con ⌘Z mientras se ve. Una carpeta con archivos sí pregunta: «Keep the files» o «Delete the files too».
- **«See all» del perfil de un bot** sigue abriendo su propia página: la carpeta del bot no incluye lo que la persona le dio.

### Ordenar en Files (propuesta nuestra)

- Clic derecho: New folder, Copy path, Rename, Move to… y Delete; con el teclado, F2, Supr y ⌘Z. Se escribe en la misma fila.
- **Move to…** va carpeta por carpeta, y «Move here» deja en la que se está.
- Arrastrar a una carpeta mueve; de otra máquina o de fuera, copia. Nada pasa por encima de nada: recibe número.
- **Un archivo de la app llevado al otro lado se abre ahí** *(27 dic, pedido por el usuario)*: en su tab, para quedarse; varios, cada uno en el suyo y a la vista el primero. Lo toman la tira de tabs y la página que no quiera archivos para sí (un chat los adjunta, un terminal escribe su ruta, Library y el árbol mueven o copian), con «Drop to open». Con el lado derecho cerrado, sostenido junto a su borde se abre. Una página del browser se los queda ella, como antes.
- El tab de un archivo lo sigue. Con algo sin guardar no se mueve: «Save list.txt first».

## Decisiones del 27 dic: buscar en todo (propuesta nuestra; el usuario no la ha visto)

- **El command palette también encuentra archivos por su nombre,** los de la carpeta en la que se trabaja y los de Library. Van en «Files», debajo de lo que se llama así y encima de «Messages». Sin nada escrito, nada cambia. Un archivo abierto desde ahí va al lado del chat de delante; sin chat, en el centro.
- **La última fila lleva a todo:** «See everything for “…”». Con ⇧⌘F, también desde el palette, que se lleva lo escrito.
- **Search es un tab, uno por workspace,** de cualquiera de los dos lados, y una página como las demás *(el usuario: el campo estaba pegado arriba)*: título, a su derecha dónde se busca, el campo, y debajo All, Messages y Files, los mismos botones que en Library, solo si hay de ambos. Entre un chat o archivo y el siguiente, 8 de aire. Una sola luz, que mueven el puntero y las flechas. Lo buscado se marca en azul suave, como con ⌘F, también dentro de un archivo. Lo encontrado va bajo su chat o su archivo. En All, una parte de cada uno, y «More messages» o «More files», una fila con flecha.
  - **Los mensajes van del último al primero y cada línea dice cuándo se dijo.** Por eso no hay filtro de fecha. Quién y dónde es un solo menú: este workspace, todos, o uno de los chats donde se encontró.
  - **Lo que se abre va al otro lado,** en su mensaje o su línea, y el teclado se queda en el campo. Al volver está como se dejó, con el cursor donde estaba; pedido de nuevo (⌘⇧F), lo buscado queda seleccionado *(27 dic)*. No hay historial.
  - **Lo que llega tarde va al final.** Nada se mueve bajo el puntero. Al pie se dice qué máquina está apagada o no pudo buscar; cuando vuelve, lo suyo se agrega solo.
- **Mayúsculas, palabra entera y expresión regular** son tres botones pequeños al final del campo, en Files y en la pestaña Files de Search. Solo actúan donde se ven: en All se busca sin ellos y al volver a Files siguen puestos.

## 27 dic: un archivo de Library abierto (propuesta nuestra)

- **Su ruta es «Library / nombre»,** no la carpeta donde se guarda. «Library» lleva allá y el ⋯ tiene «Go to chat».
- **El menú de una tarjeta:** Go to chat, Open beside, Copy path, Move to…, Take out of (su carpeta) y Delete.

## 27 dic: código en el chat (propuesta nuestra)
- El texto aparece plano y los colores llegan después, solo cerca de la pantalla. Un bloque que se está escribiendo se colorea al cerrar su valla (o tras 400 ms sin cambios). Lenguaje desconocido o más de 30 000 letras: plano.
- Con spans y no con la Highlight API: medido, escribir cuesta lo mismo que sin color.
- **Un cambio se dibuja igual en una respuesta y en un permiso** (`kit/Diff.tsx`): el signo en su columna, lo que se va sobre rojo y lo que llega sobre verde, muy suaves, y las palabras siempre en tinta. *Reemplaza el verde y el naranja en las letras.* En los pasos, como estaba: el usuario aún no decide cómo los quiere.

## 27 dic: cuando algo falla, y muchos avisos (propuesta nuestra)

- **Una parte que no se puede mostrar lo dice en su sitio:** «Could not show this page» y «Try again». Los tabs, el sidebar y el otro lado se quedan, también tras recargar. Sobre la ventana (búsqueda, avisos, navegador, imágenes) es una tarjeta abajo a la derecha que se cierra con Escape.
- **«Try again» recarga la ventana solo cuando no llegó el código** (Chromium no vuelve a pedir en el mismo documento un archivo que falló). Si falló al dibujar, solo vuelve a dibujar. No distinguimos una actualización de la app: la recarga sirve para las dos.
- **De los avisos hay cinco a la vez en la ventana:** primero los que esperan a la persona, los más nuevos; con los sitios que sobren, los demás. Uno nuevo que entra saca al más viejo, a lo sumo uno cada 300 ms. Los que no caben esperan su turno. El tiempo de uno que espera a la persona corre solo mientras es el de delante (27 dic, propuesta nuestra); el de los demás, siempre. Así, con cinco que esperan, uno que solo cuenta que algo terminó puede no verse.

## 27 Dic: la busqueda cuando algo llega tarde (propuesta nuestra)

- Si cada tipo se muestra en parte lo decide lo primero que llega. Lo tardio de otro tipo entra al final, con su titulo; lo de arriba no gana titulo ni se recorta.
- Si los archivos no se pudieron buscar y hay mensajes, se dice al pie: "In files: ...".
- Al guardar un archivo, crewd borra los `.crew-<id>.tmp` de esa carpeta solo si tienen mas de un dia: no hay forma segura de saber que quien los escribia ya no esta (otra maquina, disco compartido).

## 27 dic: lo escrito y el chat mientras llega (propuesta nuestra)

- **Cargar la ventana de nuevo no pierde lo escrito:** servicios, rutinas, reglas, ajustes del workspace y un workspace nuevo vuelven como estaban, sin preguntar. Cerrar la app sí los descarta.
- **De un comentario solo falta el comentario.** Uno que no se cierra se lee con sus letras, y no aparece mientras se escribe.
- **Lo seleccionado en un bloque de código manda:** los colores esperan.
- **Un chat se abre de una vez** *(27 dic, pedido por el usuario)*: el composer está abajo desde el primer cuadro, y solo va al medio cuando es seguro que no se ha dicho nada; en la duda, abajo. Primero se pinta el final y lo de antes crece hacia arriba sin mover lo que se ve. Un trabajo largo cuyo comienzo no ha llegado dice «Worked». La espera se dibuja después de 400 ms.
- **Se lee antes de abrirlo solo si parece que se va a abrir:** el puntero quieto 80 ms sobre él en el sidebar, o al presionarlo. De a uno, y nunca los recientes por adelantado.
- **Un chat dejado a mitad de su historia vuelve ahí** aunque se hayan abierto muchos otros o llegado mensajes. Cerrar su tab lo olvida, y abre al final.

## Decisiones del 27 dic: menús (mandan sobre lo anterior)

- **Se cierran con un clic en cualquier parte** *(pedido por el usuario)*, también en las franjas de tabs, el sidebar, una página, un terminal u otro botón, que con ese mismo clic abre el suyo. Un menú o una lista se cierra también al irse a otra app; una tarjeta en la que se escribe, no.
- **Sin columna en blanco** *(pedido por el usuario)*: el lugar del ícono solo existe si alguna línea del menú tiene uno.
- **Una sola medida:** líneas de 32 separadas por 1, 10 a los lados, ícono de 15 en una columna de 16, 9 hasta las palabras, esquinas de 8 dentro de 12, a 6 de su botón. Tan ancho como sus palabras. Una luz que se desliza; el ícono de esa línea pasa a tinta.
- **Lo elegido nunca se marca con un check a la derecha** *(pedido por el usuario, 28 dic)*, en un menú o en una lista: pasa inadvertido y deja un hueco en las demás filas. Si se elige uno, su fila va en azul suave, sin marca; si se eligen varios, una casilla al inicio de cada fila. Un interruptor suelto en un menú lleva su casilla a la izquierda, sin dejar hueco en las otras.
- **Lo que borra va en rojo** en su menú, con su ícono.
- **A propósito:** las palabras van en tinta y no en gris, la elegida no va en negrita (nada cambia de peso) y no hay atajos.
- En el menú de workspaces, el agarre para ordenar sale con el puntero, en el margen izquierdo de la fila.

## 27 dic: detalles de la ventana (propuesta nuestra)

- **Tooltip propio, uno para toda la ventana** (`kit/Tip.tsx`): un botón que es solo un ícono dice lo que hace en `data-tip`. A los 400 ms, y el siguiente al momento; también al llegar con el teclado. Nunca si sus palabras se ven, ni con su menú abierto. Los nombres cortados siguen con el del sistema.
- **Un botón cede al apretarlo:** 0,97 con palabras, 0,94 un ícono solo. No lo hace el que abre un menú, ni los tabs, las filas o las tarjetas. Sin movimiento, se oscurece.
- **Tabs:** el abierto muestra siempre su ×. Todos guardan el mismo lugar, justo para la × o la luz: ninguno cambia de ancho al pasar el puntero, al abrirlo ni al llegarle una luz. Un nombre cortado termina en un degradado, y un tab del que quedan menos de 24 a la vista no se muestra.
- **Un botón principal que aún no puede apretarse es pálido,** como Send. En la cabecera de una página, los botones miden 32.
- **Los íconos se dibujan en una sola línea,** así las que se cruzan no se oscurecen. Las caras no se cortan.
- **Las sesiones del sidebar van sin la marca del proveedor** *(27 dic, pedido por el usuario)*: el nombre solo, desde donde empieza el rótulo, y su luz al final. El proveedor se lee en el tab y en el composer.
- **La marca de un proveedor va siempre en su color,** también en un tab que no es el abierto y en una mención.
- **Las barras de Usage son azules,** de un azul más claro que el que te espera (`--used`), hasta que pasan a ámbar y a rojo.
- **El rótulo sobre una lista** es 12,5 medio y gris, y empieza donde empiezan sus filas. En los bots, el nombre va en tinta solo si hay algo nuevo o está abierto.
- **El apóstrofo es siempre ’** en lo que se lee, con una regla de lint.

## 27 dic: vacíos y volver (pedido por el usuario)

- **Un lugar vacío va en el centro de lo que se ve,** a lo alto y a lo ancho, un poco por encima del medio, sin caja, fondo ni borde *(pedido por el usuario)*. El título sigue arriba. Con algo encima (las carpetas de Library, una barra), en el centro de lo que queda.
  - Dibujo, una línea y un botón. Sin cuadrado detrás del dibujo: sobre la hoja no hacía falta.
  - **Nunca es un callejón:** la línea dice qué falta y el botón es la salida. Algo apagado o que falló: Try again.
- **Volver de lo que se abrió deja la lista exactamente donde estaba,** desde el primer instante y con el teclado en lo que se abrió *(pedido por el usuario)*. Lo que se abre nuevo empieza arriba; cerrar el tab lo olvida.
- **Ir a otro tab y volver lo deja exactamente como estaba** *(pedido por el usuario, 27 dic)*: el scroll, el cursor o lo seleccionado en cada campo, y el teclado en lo que lo tenía, desde el primer instante. Igual por su tab, ⌃Tab, el sidebar, el palette u otro workspace (que vuelve al lado donde se estaba), y en los dos lados. Las flechas por la franja solo pasan: el teclado sigue en ella. Cerrar el tab lo olvida.
- **El encabezado de toda página está en el mismo sitio** *(pedido por el usuario)*: título a 40 de arriba y 32 del borde (24 y 16 con poco ancho), en una sola columna de 1158 centrada (864 en Settings). Lo de dentro puede ser más angosto, desde la izquierda. La vuelta va en el aire sobre el título y nunca lo empuja; el dibujo, después del nombre. Una ruta larga va en una línea y pierde su medio.
  - Sin título, pero con la primera línea en ese sitio: Files (su campo), New tab (su campo, en su columna centrada de 592) y el perfil de un bot (su cara). Con su propia barra: un chat, un archivo, el browser y un terminal.

- **Una etiqueta es un sustantivo** («Instructions», no «What it does») **y un placeholder dice qué va ahí,** nunca un ejemplo inventado *(pedido por el usuario)*.

## 27 dic: detalles de los lugares (propuesta nuestra)

- **Cada cosa, un dibujo en su color** *(27 dic, pedido por el usuario)*: Browser azul, Terminal pizarra, Files la carpeta, Library rosa, Routines naranja, Services violeta, Usage turquesa y los chats verde. De frente y en dos o tres capas, como la carpeta de Library: detrás lo oscuro, delante lo claro, degradado suave, un canto de luz arriba y detalles blancos; todos con el mismo peso y en la misma caja (`kit/Thing.tsx`), en un lienzo de 36 para que a 18 px caigan en píxeles enteros. Están en los dos New tab, en los títulos de las tarjetas, en las listas vacías y en los avisos. **Un sitio lleva siempre su mismo dibujo** *(elegido por el usuario el 28 dic)*: Library, Routines y Services lo llevan también en el sidebar, a 16 px y en el lugar del ícono, y en el command palette. Lo demás del sidebar, los tabs y los menús siguen en líneas; en ellas, Services es ese mismo servidor. Otra máquina pasa a ser un monitor, para que no se confundan.
- **Botones del título de 32,** y negro el que hace algo nuevo. [Run now | ⋯] y [Start | ⋯] siguen como se aprobaron.
- **Lo que pide una página se ve como lo que pide un agente:** mismo encabezado y pie, No callado y Sí negro. La × solo está donde no hay nada que responder; Escape es «no, por esta vez».
- **Un final se dice igual en un terminal y en un servicio:** «Ended with an error (code 3)», en rojo, y Start.
- **When:** «Every hour» es una opción propia; la hora va en la segunda columna, con «at» dentro.
- **Un tab del browser sin nada que mostrar** dice «Nowhere yet» y ofrece traer las sesiones de otro browser, si hay alguno.

## 27 dic: detalles del chat (propuesta nuestra)

- **El código lleva una cabecera** de 32 con el archivo o el lenguaje y Copy, siempre a la vista. Sin ninguno de los dos no hay cabecera, y Copy va al final de la primera línea, en un lugar que se le guarda. Lo que sigue hacia el lado termina en un degradado, también en las tablas.
- **Diagramas de mermaid, dibujados** en nuestros colores y nuestra letra, claros y oscuros. Uno ancho se ordena para caber, y puede pasar de horizontal a vertical; al pulsarlo se abre grande. Copy da su texto. Si no se puede dibujar se queda su texto y se dice «This diagram can’t be drawn».
- **Fórmulas** con `$$…$$`, `\(…\)` y `\[…\]`; con un solo `$` solo si no puede ser otra cosa: «$5 and $10» son precios.
- **Avisos** (`[!NOTE]` y los demás): un ícono en vez de la palabra. Solo los de advertencia tienen color.
- **Las tareas de una lista** usan nuestra casilla, y las listas anidadas llevan el mismo ritmo en todos los niveles.
- **Una pregunta no lleva ícono:** la pregunta y sus respuestas empiezan en el mismo borde. En un lugar angosto, lo respondido pierde la hora y tiene dos líneas.
- **Working** tiene una luz que pasa por la palabra y, desde los 5 segundos, cuánto lleva: «3 min 12 s».
- **Lo que se dice sobre el composer** flota a 8 de él: llegar tarde no lo mueve.
- **Imágenes en una línea y archivos en la siguiente,** en el composer y ya enviadas. Un nombre largo se corta al medio.

## 27 dic: Routines sin bots (mandan sobre lo anterior)

- **Una rutina no necesita un bot** *(pedido por el usuario)*. Es qué hacer y cuándo; dónde lo hace es un campo más, **Chat**: «New session each time» (así empieza), una sesión que ya existe, o un bot. *Lo demás de esta sección es propuesta nuestra.*
- **New routine es un dialog,** como New bot: se hace desde Routines, un chat, un bot o el command palette, y desde un chat o un bot uno se queda donde está. Desde Routines abre su página. Configurarla sigue siendo su página.
- **Modelo, permisos, máquina y carpeta** solo se ven con una sesión nueva: las demás ya los tienen. Carpeta y máquina, solo si hay más de una.
- **Una sola lista, por cuándo corren,** con las tarjetas de siempre: un lápiz si es una sesión nueva, el logo de quien responde si es una sesión, la cara si es un bot. El orden no cambia mientras se mira. Desde 9 hay un campo que busca por nombre, instrucciones o chat.
- **Si borraron su sesión,** la tarjeta dice «Session deleted» y su página pide otro chat.
- **En una sesión:** «New routine» en el + del composer, que toma lo escrito como instrucciones, y un chip en la bandeja con la próxima, solo si tiene alguna.

## 27 dic: llevar archivos

- **Un archivo suelto sobre un chat dice que se va a adjuntar,** con un velo sobre todo el chat, el borde azul punteado y las hojas de lo que se trae en abanico *(pedido por el usuario)*. Lo mismo en Library, en un terminal y en New workspace: una sola pieza. Sobre una carpeta, un bot o una fila se enciende solo esa. Lo que no se puede lo dice ahí mismo, en palabras.
- **Los archivos salen de la app** a Finder, Slack o una página: desde Library, el perfil de un bot, el árbol, lo encontrado, el tab o el nombre de un archivo y los de un mensaje. Varios a la vez si están elegidos.
- *Lo demás es propuesta nuestra.* El archivo sigue al puntero como un tab o un bot, y lo que queda en su lugar se apaga a la mitad.
- **De otra máquina** se copia mientras se arrastra: «Getting it from altair…» con un anillo, todavía dentro de la ventana. Si tarda, sale solo cuando llega y el botón sigue apretado; si se soltó antes, un aviso con Show. Más de 200 MB: Download. Carpetas y ocultos de otra máquina no salen, y se dice.
- **Sobre un bot o un chat del sidebar** se abre su chat con el archivo adjunto. Nunca se envía solo.
- **Un tab se abre** si se sostiene algo encima un momento.
- **Elegir varios:** ⌘ clic suma, ⇧ clic o ⇧ con las flechas toma un tramo, ⌘A todos, Escape ninguno. Un clic abre, como siempre. En azul, como lo seleccionado en un texto.
- **La ventana nunca habla de lo que falta por hacer** *(pedido por el usuario)*: ni «Preview», ni «soon», ni «needs a newer Crew». ESLint lo impide.

## Decisiones del 28 dic (mandan sobre lo anterior)

- **Se dice «machine», nunca «computer»; la principal es la «main machine»** *(pedido por el usuario)*, en todo texto que ve la persona. La sección sigue siendo «Devices» y el celular, «phone». **Un porcentaje va sin coma:** «Downloading 83%».
- **El uso solo se reporta**, como en Netdata: cada métrica tiene su color, siempre el mismo, y no cambia según el valor. Nada de rojo por uso alto.
- **Machines y Providers:** la primera versión salió insípida. Se rehacen con tarjetas de cifra, medidores de uso y una lista de agentes. En la página de un provider, de una máquina o de un connector, el icono va a la izquierda del nombre, en su línea *(28 dic)*.
- **Sin los botones de ventana de un Mac no se guarda su lugar:** en el navegador o en otro sistema, el sidebar empieza arriba.
- **Un punto de color es un estado o una excepción,** nunca lo que identifica a una etiqueta *(pedido por el usuario)*. Una métrica se distingue por su nombre y el color de su gráfico.
- **Connectors en el composer** *(pedido por el usuario)*: con algo encendido en el workspace, solo esos logos. Con apps conectadas pero ninguna encendida ahí, los logos de esas. Sin nada conectado, los de apps populares. El botón dice siempre «Apps» *(28 dic, pedido por el usuario)*. Siempre en color, sin repetir, máximo tres y «+N».
- **La máquina en el composer** solo se muestra si el workspace tiene más de una.
- **Lo dicho en un chat va a 15 sobre 23,** y el composer a 15.
- **Los ajustes de un bot y de un workspace son dialogs.** Ningún campo va sin su label. En el teléfono, los del workspace son pantallas de la pila, como Settings: la lista de secciones y cada sección encima, con el mismo atrás *(pedido por el usuario)*. Lo que se abre dentro de una sección es otra pantalla.
- **Todo buscador lleva una × para vaciarlo cuando hay algo escrito** *(pedido por el usuario)*, de 44 px para el dedo; vaciarlo no cierra el teclado (`kit/Clear.tsx`).
- **En el teléfono nada escribe dónde va el scroll de un chat mientras se mueve,** con el dedo o por inercia: Safari pierde esa escritura o la suma dos veces, y el chat salta. Lo que llega arriba se descuenta de un hueco sobre las filas, que se rehace en reposo (`chat/scroll.ts`).
- **El uso, en anillos** *(pedido por el usuario el 29 dic; antes barras)*: un anillo por provider, uno dentro de otro, con el trazo grueso y las puntas redondas, y su pista del mismo color, tenue. **Lleno es lo usado,** en toda la app: poco lleno, poco usado; entero, agotado. Cada provider tiene su color (`--plan-*`), igual en claro y en oscuro, que no cambia con el valor. **Solo la ventana actual,** la que dura menos de un día (la de 5 horas en Claude y Codex): nunca una semanal, ni agotada. Un provider sin ventana corta, como Grok, muestra el límite que tiene, y su nombre dice cuál. Se dibujan tres como mucho, los primeros en el orden de siempre; los demás están en el popover y en el nombre accesible. Sin datos no hay nada. En la computadora va al pie del sidebar, sin texto: el número sale en un tooltip, una línea por provider («Claude, 5 hours: 38% used»; agotada, «out until 6:10 pm»). **En el celular es una píldora** fija sobre la lista, centrada abajo, con el logo y el número de cada uno («38%»): la lista termina encima de ella, y encima va también «Waiting for you». Al tocar cualquiera de las dos se abre el detalle, popover o drawer, y su «All usage» lleva a Settings > Usage. Se dibuja en `UsageRings.tsx` y `UsageButton.tsx`. **Sin puntos de estado aquí.** Cuenta la cuenta con la que corre el workspace abierto: la suya o, si no eligió, la default. Que otra esté agotada no te detiene, y se ve en el detalle *(28 dic)*. **Solo lo que da el provider** *(29 dic)*: lo usado, lo que queda y cuándo se renueva; nada calculado por nosotros, como un ritmo o cuándo se acabaría. En el detalle, un límite agotado dice «Limit reached», solo con texto, y el de un solo modelo no cuenta como el del plan.
- **Los bots llevan caras Bloub, y solo Bloub** *(pedido por el usuario el 28 dic)*. Los demás estilos (Gaze, Pixelbot, Voxel bot, Moods) ya no existen: un bot que tenía uno se ve como el Bloub de su semilla. Sin WebGL se dibuja el mismo Bloub en 2D, sin su acabado. La cara se guarda por partes (forma, acabado, expresión, vista, color del cuerpo y de los ojos; `src/lib/botFace.ts`), no como una semilla al azar. Un bot sin cara elegida saca la suya de su id, siempre la misma, de un conjunto fijo (`src/lib/bloubSet.ts`: 14 formas, 6 pares de color y acabado para cada una, 4 expresiones); tocar ese conjunto cambia la cara de los bots que ya existen. **La cara vive en la máquina del bot** y es la misma en cualquier ventana; apagada la máquina, se ve la última conocida. La cara dice lo que el bot hace: en reposo, pensando, trabajando, escribiendo, esperando tu respuesta, terminó, error o dormido (7 días sin nada, o su máquina sin conexión). En las listas solo se mueve quien trabaja, y salta una vez al terminar. Con reduced motion, nadie. Cada movimiento se dibuja una vez y se repite (`bloubFilms.ts`): dibujarlo en vivo sin tarjeta gráfica ocupa varios núcleos.
- **La cara se elige por partes** *(pedido por el usuario el 28 dic)*: Shape, Color, Expression (la de reposo) y Finish, con la cara cambiando al momento, y es el mismo editor al crear un bot y en sus ajustes (`src/features/face/`). Reset vuelve a la cara con la que llegó (al crear) o a la que tenía al abrir los ajustes. Sin shuffle ni nada al azar. No se ofrecen las expresiones de preocupación, foco y sueño, que dicen lo que el bot hace. Las opciones salen todas a la vez, y al cambiar una parte las de antes se quedan hasta que todas las nuevas están dibujadas: nunca un cuadro vacío ni de a una (`src/state/drawnFace.ts`). En prueba hay dos, con un «Preview» A/B que solo sale en desarrollo, en la esquina de la ventana y nunca dentro del dialog: A, todo en una tarjeta al lado de la cara; B, una página del propio dialog, por pestañas. En el celular es A, como drawer. Elegida una, se va la otra con `whichEditor.ts`, `whichEditor.pretend.ts` y `EditorPreview.tsx`.
- **Providers muestra lo usado** *(propuesta B)*: primero lo que hay que arreglar, luego cada cuenta en una tarjeta baja, la misma para todas, con un solo límite: la ventana que corre ahora o, si no hay, el límite más cercano. Los tokens van en Settings > Usage, y lo usado de una cuenta lleva ahí. Las versiones por máquina van en Machines. El plan va junto a la cuenta, «ana@acme.com (Max)». Con varias cuentas, la default lleva una estrella tras el nombre, «ana@acme.com ★ (Max)»; otra se hace default en su menú ⋯. Van por orden alfabético, no la default primero: al cambiarla se mueve la estrella y ninguna tarjeta. Lo que no tiene cuenta no sale; sin ninguna, la página es un abanico de logos con ese mismo «Add». En el celular usa las letras de Connectors: nombre, cuerpo y etiqueta. Sin puntos de estado ni «Session expired»: «Sign in again» ya lo dice, con el mismo botón blanco que «Sign in» *(28 dic)*.
- **Los tools de un turno son una frase** *(a prueba: el usuario quiere verlo en la app)*: viva mientras trabaja, resumen al terminar; se abre por clase de trabajo, y la orden y su salida quedan un nivel más abajo.
- **Los subagentes son un equipo bajo el composer** *(aprobado por el usuario)*, sin spinner, con sus íconos solapados como cartas en un mazo, nunca sueltos, y con micro-interacciones: cada carta responde al puntero y se acomoda con suavidad.
  - **Su menú: una fila de dos líneas por cada uno** *(pedido por el usuario el 28 dic)*. Arriba, el nombre y, contra el borde derecho, en qué está: el paso, con la luz del chat; «Waiting» en el mismo gris, si espera respuesta de quien lo empezó, o «Stopped» en rojo. Van por orden de llegada, con los «Stopped» al final. Debajo, más tenue, el modelo con el logo de su provider al lado y, a la derecha, los tokens que ha gastado en total; sin ese dato no hay cifra, nunca un 0. Ni la pregunta, ni el error, ni el tiempo: la fila entera abre su chat y ahí está todo. El paso tiene siempre el 42 % del ancho, así que al cambiar no mueve nada. Quien termina cierra su sitio y el menú baja con él. En el celular es un drawer con filas de 60.
  - **Un subagente nunca pide nada al usuario** *(decidido por el usuario el 28 dic)*: lo gestiona quien lo empezó. No existe «needs you» para él, ni azul, ni aviso, ni sonido.
    - El clip solo dice cuántos trabajan y cuántos esperan («3 working, 1 waiting»). Que uno falló se ve solo dentro del menú *(pedido por el usuario)*.
    - Lo que quien lo empezó no puede decidir (un permiso en Auto, el navegador del usuario) sale en el chat de arriba, el que el usuario conduce: la misma tarjeta de siempre, con «For Dependency bumps» sobre el título. La fila en azul es la de ese chat, y en Overview dice «Conductor, for Dependency bumps».
    - En el chat del subagente lo que pidió es un hecho, sin botones: «Asked Conductor…» y, debajo, qué le contestó.
- **Un bot se comporta igual esté como esté su contexto** *(pedido por el usuario)*: el chat nunca dice que empezó una conversación nueva ni por qué.
- **Un aviso corto no lleva el título** de una sesión ni el nombre de un bot dentro de la frase *(pedido por el usuario)*: uno largo se ve raro. «Queued», no «Captain reads this at its next step»; «1 waiting», no «Release notes is waiting for an answer». El nombre va en su propia línea, donde pueda cortarse.
- **Una sola red** *(pedido por el usuario)*: las máquinas no son nodos sueltos. Con Tailscale, cada dispositivo se suma a una misma red, y el celular entra a la red, no a una máquina. Settings tiene una sola lista, **Devices**, solo con máquinas, y «Add machine» en la cabecera. Los celulares no se listan *(pedido por el usuario)*: el banner ya dice que se entra desde ellos. Dentro de un workspace se siguen llamando machines, porque ahí nunca hay celulares.
  - **Solo se agrega lo que ya está en Tailscale** *(pedido por el usuario)*. Al pie, a la izquierda y callado, «Add in Tailscale», con su marca y el ícono de abrir fuera; sin frases bajo la lista *(al usuario no le gustó «Don’t see it? Add it first»)*. Sin nada que agregar, ese mismo botón es el principal, bajo un dibujo y una línea; lo que aparece en Tailscale sale solo.
  - **El celular no se añade ni se configura: se abre una dirección en él** *(pedido por el usuario)*. Sobre la lista, un banner con su dibujo a la izquierda y un botón, «Show code»: abre el código, la dirección y la cuenta de Tailscale que necesita, y si estaba apagado lo enciende. Si algo estorba (HTTPS, permiso, sesión, la main machine apagada), ese mismo dialog dice esa única cosa con su botón y sigue solo. No se le llama setup ni lleva pasos.
  - **El banner es siempre el mismo, e invita a usarlo** *(pedido por el usuario: si no hay «off», no hay «Phone on»)*: mismo título, misma línea y mismo botón, esté como esté; lo que estorbe se dice solo en el dialog. Encendido, se queda encendido, porque solo entra la misma cuenta de Tailscale: no hay «Turn off». En el propio celular el banner no sale. Es el único de la página, también con un solo computador, y el suyo el único botón negro.
  - **El dialog del celular no tiene pie** *(pedido por el usuario)*: no hay nada que confirmar, y cierran la × y Escape. Dibujo, texto y botón van centrados como un grupo. **Mide lo que mide su contenido en cada estado** *(28 dic, pedido por el usuario)*, con 20 px debajo de lo último, sin alto mínimo ni lugar guardado, y pasa de un alto al otro con calma; también el de cambiar la main machine. **Mientras llega el código está el dibujo del celular en su lugar,** y es su página la que se vuelve el código *(28 dic, elegido por el usuario)*; si tarda menos de 0,4 s no se dice nada. **Donde se espera con un texto va la misma línea que en Devices,** indicador y texto, en el sitio del código o del botón que se pulsó; una espera corta y sin nada que contar se queda dentro del botón.
  - **Sin Tailscale en esta máquina, Devices es solo eso** *(pedido por el usuario)*: un dibujo, «Connect your machines and your phone» e «Install Tailscale». Sin banner, sin máquinas y sin «Add machine». Al pulsar, el botón se va y en su sitio, con su alto, queda una línea: indicador y texto («Downloading 86%», «Waiting for you to sign in») *(pedido por el usuario: «quitamos el botón del todo y dejamos solo el progress indicator al lado del texto»)*. Cancel va debajo, solo donde se puede. El botón vuelve cuando le toca a la persona: si volvió sin terminarlo, a los 3 s, si algo falló o si hay que dar permiso. Al encontrarlo la página sigue sola. **Con la sesión cerrada es el mismo estado vacío** *(pedido por el usuario)*: solo cambia el texto del botón, «Sign in to Tailscale», y nada se mueve; al entrar vuelve la lista, y si se cierra la sesión con Devices abierto, se va, solas las dos. Solo apagado, la lista sigue, y «Turn it on» está en el dialog del celular.
  - **«Install Tailscale» se pulsa una vez y hace todo** *(pedido por el usuario)*: instala y, en cuanto Tailscale contesta sin sesión, abre su inicio de sesión en el navegador, una sola vez y solo en la ventana donde se pulsó. «Sign in to Tailscale» se pulsa a mano si se volvió sin terminar o si ya estaba instalado. Los dos llevan el símbolo oficial de Tailscale antes del texto, en la tinta del botón *(pedido por el usuario: da confianza)*, también en el dialog del celular. En Linux una sola contraseña instala y deja manejarlo, y la línea lo dice. Debajo, sin mover nada: la orden para copiar donde no se puede preguntar, y un error con «Try again» y la página de descarga.
  - **HTTPS se activa solo en la página de Tailscale, y esa página se abre sola** *(pedido por el usuario)*: una vez por cada «Show code» pulsado en este computador, nunca al reabrir la app ni desde el celular. El dialog espera donde saldrá el código, que aparece en cuanto se activa. Si vuelve sin hacerlo, a los 3 s sale debajo «Open Tailscale again». Es un solo caso, sea o no administrador de su Tailscale *(pedido por el usuario)*: si no puede activarlo, se lo dice Tailscale en su página. El permiso del sistema sigue el mismo criterio: sale solo donde lo pregunta el sistema. El código no sale hasta que la dirección responde de verdad (el primer certificado tarda), con un límite de 3 minutos y su «Try again».
  - **Un dialog que es un dibujo, o un código, con su frase y un botón no lleva título** *(pedido por el usuario)*: queda la × y lo demás se centra en toda la tarjeta. Llevan título los que tienen un formulario, una lista para elegir o una pregunta.
  - **Central se llama «Main machine» en la app** *(28 dic, el usuario lo dejó a elección)*, con minúscula dentro de una frase: «studio is your main machine». «Central» queda para el código, el protocolo y estas notas.
  - **La máquina principal dice qué es y cómo se cambia** *(pedido por el usuario)*: una bandeja bajo su tarjeta, como la del composer *(también pedido por el usuario, en vez de una etiqueta junto al nombre)*, y lo mismo en su página, con «Change». La tarjeta y su bandeja son un solo elemento de la lista (`kit/Trayed.tsx`), y la bandeja no abre la página. Ahí se dice también si está apagado o si la mudanza quedó a medias. «Change» abre un solo dialog: cuál, qué pasa, el progreso y el final; «Make main machine», en el ⋯ de otro, abre el mismo con ese ya elegido. Con una sola máquina no sale nada de esto. **Mientras se muda no se puede usar la app ni salir del dialog** *(28 dic, pedido por el usuario)*: el dibujo, «Moving to studio», «Keep the app open until it’s done» y una línea con lo que se hace. Cerrar la app pregunta antes. Si se atasca, «Move not finished», con «Try again» y «Finish later»; al abrir la app de nuevo, sigue sola. *(La mudanza es actuada, falta que el usuario decida; `docs/proposals/cambiar-de-central.md`.)*
  - **Las máquinas apagadas van al final** *(28 dic, pedido por el usuario)*, por nombre, aunque una sea la main machine; antes, esta y las demás encendidas por nombre. El mismo orden al elegir la main machine. Una que se está conectando no se mueve.
- **Lo que se espera se dice en una sola línea, nunca en una lista de pasos** *(28 dic, pedido por el usuario)*: qué se hace ahora, y su porcentaje si lo tiene, sin explicar cómo funciona por dentro (`kit/WaitLine.tsx`). Así al mudar la main machine y al añadir una máquina.
- **Un dialog por pasos no enseña los pasos** *(pedido por el usuario)*: ni barra, ni números, ni «1 de 3». El título es lo que se pregunta y Back está en el pie.
- **Un dialog tiene un solo borde, 20 a cada lado** *(pedido por el usuario)*, medido sobre lo que se ve: título, filas, ×, Back y botones. La regla está en `KIT.md`, The language.
- **Los dibujos de Devices** *(Soft 3D: los eligió el usuario el 28 dic, «son muy buenas esas ilustraciones»)*: uno o dos objetos y a lo más un acento, en 3D, de cantos gordos y mate, con una lámpara ancha arriba y una sombra suave bajo ellos, nunca un contorno ni una cara, que son de los bots. **Colores:** pizarra y gris claro para los aparatos, los azules y la hoja blanca de la carpeta de Library en sus pantallas, y un color más solo para lo que hay que notar. **Son imágenes** (`drawings/*.webp`, con fondo transparente, las mismas en claro y oscuro), centradas en 236 × 160 y quietas: solo entran. Uno nuevo se hace con la misma escena y la misma luz, no a mano ni en vector.
- **Machines no muestra los agentes que están trabajando** *(pedido por el usuario)*.
- **El copy no repite el nombre de la app** *(pedido por el usuario)*: «Restart», no «Restart Crew». Y mayúscula solo en la primera palabra; aparte, solo nombres propios.
- **El menú de connectors del composer** *(pedido por el usuario)*: arriba «Apps in this workspace», cada app con una X que la quita solo de este workspace, sin preguntar. El correo va tras el nombre, «Gmail (ana@acme.com)». En el título, a la derecha, un ícono de ajustes, «Manage connectors»; sin apps no sale. «Add new» es siempre lo último del menú, con apps y sin ellas, el mismo botón en el mismo punto: el secundario del kit, con borde y un +, compacto y centrado, para que no parezca una fila más; en el teléfono, de 44 px de alto. Abre al lado, con un clic y nunca con hover, un panel que sale del propio botón; se cierra con otro clic, Escape o un clic fuera, y ni su sitio ni su tamaño cambian por lo que pase en el menú. Lleva búsqueda por nombre y correo y dos grupos, «Already connected» y «All apps». Solo lo que falta por añadir, sin checks, huecos ni etiquetas al final de la fila. El botón del composer dice «Apps» delante de los logos, que se ven siempre, también en el teléfono: si falta sitio se montan unos sobre otros, separados por un borde del color del fondo, y el texto no se corta. Lo que se quita o se añade cambia en el momento, también en el botón del composer.
- **Un estado vacío es expresivo:** un dibujo con vida y su salida, nunca solo un mensaje *(pedido por el usuario)*.
- **El mazo de agentes muestra al menos un ícono por provider** *(pedido por el usuario)*: primero uno de cada uno, y lo que sobra hasta tres se llena en el orden del equipo. Solo pasa de tres con más de tres providers.
- **Library** *(pedido por el usuario)*: un solo «Add» con sus opciones (archivos, carpeta), también dentro de una carpeta. Sin carpetas no sale su título. Sin contadores en Folders ni Files. Las carpetas no llevan cara ni globo encima. Un archivo hecho por un bot dice «Created by {nombre}»; uno que subió la persona no dice nada. Borrar un archivo pregunta antes, y se puede conservar uno para que no se borre solo a los 30 días.
- **Cerrar el último tab del panel derecho cierra el panel** *(pedido por el usuario)*, con la animación de su botón: por la ×, ⌘W, el menú, o un tab que se va solo (un terminal que termina, uno llevado al centro). Un New tab solo también se cierra. Al abrirlo de nuevo está el New tab. El teclado pasa a la página del centro. Cambiar de tab o de workspace no lo cierra. *Reemplaza «El último tab no se cierra: queda en un tab nuevo» para el panel derecho.*
- **Un mensaje sin leer va solo en contorno,** donde quedará al leerse, y nada se mueve cuando se lee. Cómo está («Sending», «Queued») se dice una vez por grupo de mensajes seguidos, bajo el último *(pedido por el usuario)*. Uno que falló lo dice él mismo.
- **«/» muestra skills** *(pedido por el usuario)*: en una sesión, además los comandos que no están ya en el composer; en un bot, solo skills. Sin nada que mostrar no se abre.
- **Un mensaje en cola no lleva acciones** *(pedido por el usuario)*: ni «Send now» ni editar. Solo su contorno y un «Queued» bajo el último.
- **El vacío del menú de apps** *(pedido por el usuario)*: el abanico, el título y un solo botón, «Add new». El abanico ya está casi abierto y apenas se mueve con el mouse o el foco en ese botón. En un táctil los logos quedan quietos: no hay hover.
- **Enter envía siempre** *(pedido por el usuario)*, también dentro de una lista o de código. Shift+Enter es la línea: en una lista, el ítem siguiente, y en uno vacío, la salida.
- **En el teléfono nada flota** *(pedido por el usuario)*: todo lo que en escritorio es popover, menú, submenú, menú contextual, select o confirmación es un drawer completo, que sube desde abajo a todo el ancho. Con agarradera y título; se cierra deslizando hacia abajo, tocando fuera o con atrás; mide lo que su contenido hasta casi toda la pantalla, y ahí se desplaza por dentro. Los drawers son cartas de una pila, y se ve una a la vez: al abrir algo desde otro (un submenú, una pregunta, un paso, un select de un formulario) la carta padre baja y la hija sube, encadenadas y cada una con su alto; volver lo deshace. Solo se mueven en vertical, con el mismo resorte, y el velo es uno y no parpadea. Deslizar o tocar fuera cierra toda la pila, salvo un formulario, que queda como estaba. Con menos movimiento, se funden. Los dialogs y Search también suben desde abajo. Detrás, la ventana se encoge un poco y queda sobre negro *(29 dic, pedido por el usuario)*: una sola vez aunque haya varias cartas, va con el dedo al cerrar, y con menos movimiento no se mueve. Lo da el kit (`DrawerHead`, en cada popup): nada tiene una versión móvil propia, y una prueba falla si un popup no lo lleva.
- **En el teléfono no hay tabs: hay pantallas, una sobre otra, y un solo atrás** *(pedido por el usuario)*. Debajo de todas está la lista; encima, lo que se abre de ella, y lo que se abre de eso. El atrás es uno: el botón, el deslizar desde el borde y el historial del navegador hacen lo mismo. Abierta como app en un iPhone, la pila va en una sola entrada del historial, porque ninguna página puede apagar el gesto del sistema y saldrían los dos. Va solo en su fila, y el título debajo, en el mismo lugar en todas las páginas, con o sin botón a su derecha; el chat conserva su nombre en la fila porque abre su menú. Nada de caminos dentro de caminos. Volver lleva a de donde se vino, con su scroll y lo que se estaba escribiendo, y una edición sin guardar pregunta antes de salir. Lo que se abre desde un aviso no viene de lo que había en pantalla *(29 dic, pedido por el usuario)*: queda justo sobre la lista de su workspace, y volver lleva a ella. Los tabs del escritorio no se tocan: la pila va aparte (`src/shell/phone/`).
- **En el teléfono solo queda fija la cabecera del panel principal** *(29 dic, pedido por el usuario)*. Todo lo demás se va con lo que se desplaza: en Settings, la fila del atrás y el título; en las listas, el buscador y sus nombres. Settings está al principio de la lista principal, junto a los ajustes del workspace. No cambian el composer, los avisos que flotan ni lo que hay dentro de un drawer.
- **Una pantalla pasa entera sobre otra** *(pedido por el usuario: que se sienta nativa)*: entra desde la derecha, y la de debajo se corre un poco y se oscurece; volver es lo mismo al revés, 420 ms, solo con `transform` y `opacity`. Desde el borde izquierdo va con el dedo, uno a uno, y al soltar decide lo lejos o lo rápido que iba; una edición sin guardar vuelve a su lugar y pregunta. Una pantalla que espera debajo se saca de la ventana y no se esconde con `visibility`: eso obliga a reestilar todo lo que tiene justo cuando empieza a moverse. Con menos movimiento pedido no se mueve nada, y si el teléfono ya la movió con el dedo, no se repite.
- **Al abrirla no hay pantalla en blanco** *(29 dic, para que se sienta nativa)*: el teléfono pinta primero la lista como se dejó, con sus caras, y la cambia por la de verdad cuando está completa, sin que nada salte (`src/shell/phone/lastList.ts`). Un toque en la fila de arriba lleva al inicio de la página, y llevar la conversación con el dedo hasta el composer guarda el teclado.
- **«/» y «@» en el teléfono** *(propuesta nuestra)*: la lista va pegada sobre el composer, a todo su ancho, y el teclado sigue abierto. La ficha de un enlace, igual. Una sesión nueva baja su composer hasta el teclado mientras se escribe, para que la lista tenga lugar encima.
- **Lo que en escritorio solo dice un tooltip, en el teléfono está escrito** bajo lo que describe, y mantener apretado abre lo que en escritorio abre el clic derecho.
- **Usarla desde el teléfono empieza en Settings > Devices, «Show code»** *(pedido por el usuario)*: está apagado hasta entonces. Lo que falte lo pide la app a Tailscale, con un botón que dice qué hace, y sigue sola cuando está; una orden para copiar es el último recurso, en un servidor que pide contraseña. Nunca se recoge una contraseña en la ventana, ni se pisa otra cosa que ya esté en esa dirección.
- **CPU, Memory y Disk no llevan color** *(pedido por el usuario)*: una sola tinta neutra, `t2`, en las tarjetas y en la página del computador.
- **Sin mouse no hay hover** *(pedido por el usuario)*: lo que solo pasa al pasar por encima (estilos, fichas, tooltips, menús o vistas que se abren solas) es de un mouse de verdad, `(hover: hover) and (pointer: fine)`, y en JS `pointerType === "mouse"`. En el CSS no hay que hacer nada: al compilar, cada `:hover` queda dentro de esa condición (`dev/hover.ts`). En JS, `byMouse` y `MOUSE` de `src/lib/media.ts`. Bajo un dedo, ese mismo `:hover` es el estado de apretado: vale para lo que el dedo tiene (`data-held`, que pone `src/shell/phone/press.ts`), al instante, y se va si el dedo se mueve. Ninguna acción puede existir solo en hover: con un dedo está a la vista (`no-mouse:`) o en su menú. Los gráficos se siguen leyendo arrastrando el dedo.
- **Lo que se mueve no recoloca nada** *(28 dic)*: se animan solo `transform` (`translate`) y `opacity`, nunca `left`, `right`, `width` ni una máscara. Un lado que se abre o se cierra pone todo en su sitio una vez, antes de salir, y luego desliza (`data-moving` en `shell.css`, `slide` en `state/frame.ts`). El texto salta de línea una sola vez: al empezar si se abre, al terminar si se cierra.
- **Selectores que recalculan la página entera, prohibidos en lo que cambia a menudo** *(28 dic)*: `:has()` con `*` como sujeto o dentro, y hermanos universales (`* + *`, `:hover + *`, `~ *`). Se nombra la clase a los dos lados: `.group/row:hover + .group/row`. Tampoco `*` bajo un atributo de la ventana. Se mide con `scripts/perf/frames.mjs`.
- **La versión y la actualización** *(28 dic)*: al pie del sidebar, «Update ready» y «Restart», solo en la app de escritorio y solo con la versión ya descargada. Nunca reinicia sola; si hay algo en marcha, pregunta antes y dice qué pasa: los chats se pausan y siguen solos, los servicios y terminales de esta máquina se detienen. Lo demás está en Settings > About, última de App y también en un release: versión y «Check for updates», novedades, datos de la build para copiar, ayuda y licencias. Una build de desarrollo no ofrece actualizar; el celular ve la versión y las novedades, sin acciones. «Check for updates» del menú de macOS abre About y comprueba. El enlace para reportar lleva solo versiones y sistema.
