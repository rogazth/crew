# Para preguntarle al usuario al final de la ronda

- Uso: el popover muestra solo la ventana de 5 horas, sin el límite semanal ni las marcas de ritmo. ¿Vuelve el semanal? (propuesta: no, salvo que vaya a acabarse antes que la de 5 horas)
- Workspaces: arrastrar se anuncia con el cursor de mano. ¿Basta o quiere un asa visible en hover?
- Editar un bot: hoy solo con clic derecho en su fila. ¿También un botón visible (en el header del chat del bot)?
- Un primario por vista: tomamos el centro y el right panel como dos vistas (Send en el centro, Keep en el panel; Book queda secundario). ¿Está bien esa lectura?

- Nombre del workspace: hoy se edita en la cabecera del nav del dialog, bajo el ícono. ¿Ahí o en General?
- "Add a connector" en el dialog del workspace sale a Settings > Connectors. ¿O conecta sin salir del dialog?
- Bots: la app tiene estilos de cara; el prototipo tiene uno solo y no muestra la fila Style. ¿Hace falta?
- Routines y Services: abrir una ejecución pasada abre la sesión del bot (no hay vista de ejecución). ¿Basta?

# Notas de dirección

- prefs.js no lo carga index.html: es un Settings más rico (connectors, machines, gráficos) que quedó huérfano. Se mueve a work/legacy/prefs.js para que el agente de Settings saque de ahí.
- altair no tiene fuentes CJK ni emoji y no instalo nada fuera de la carpeta: el japonés y los emojis de `state=stress` se ven como cajas aquí. Hay que mirarlos en el Mac.
- `state=stress` agregado (22 workspaces, 14 bots, 45 sesiones, nombres largos, japonés, emoji). Machines y connectors de Settings estaban fijos en el código; el agente de Settings los pasa a datos.
- Settings (R1e), para el usuario: ¿Escape en Settings vuelve a la app (hoy sí)? ¿La máquina central no se puede quitar, solo cambiar (hoy así)? ¿Grupos del menú de Settings sin títulos (hoy así)? ¿"What is new" como subpágina de About?
- Settings (R1e), trampas globales: `[data-c]` lo toma la planilla en events.js (usar otro atributo); nombres de ACT se pisan en silencio entre superficies (workspace.addMac pisaba al de Settings); `#win` se desplaza en horizontal porque #panel queda fuera del lienzo (Playwright lo mueve 355px al hacer click en un pop).

## Decidido por el director en la segunda crítica (confirmar si no te gusta)
- Settings › General: la fila Background se oculta en el estilo Default (ahí no se ve fondo) en vez de quedar gris sin explicación.
- Un solo patrón para "hay actualización" en Machines y Agents: texto azul "Update", igual al "Restart" del sidebar. About mantiene su botón lleno.
- Diálogo de bot sin Cancel: X y Escape guardan el borrador.
- Con rail Places, la vista principal muestra el detalle del elemento elegido, no una segunda lista.
- Abierto: Settings › Connectors lista por conector y el diálogo del workspace por cuenta (dos filas Gmail). Lo dejo así salvo que prefieras uno solo.
- Island: cuando el panel derecho muestra un archivo, se vuelve "papel" del color de la página y deja de leerse como isla. Lo dejé así; dime si prefieres que siga siendo isla.

## Búsqueda global (R2d), propuesto y construido (confirmar)
- Una sola lista por grupos (Chats, Files, Routines, Services, Settings, Workspaces, Commands) en vez de las pestañas de la app real. El grupo que mejor responde va primero: una routine que se llama así gana a un chat que solo la menciona.
- Busca chats de todos los workspaces, por nombre y por lo que se dijo en ellos (con la línea encontrada debajo). Los de otro workspace llevan su nombre al lado. También busca dentro de los archivos.
- Una X para cerrar, además de Escape y el click afuera.
- Sin texto: Recent (primero lo que espera o falló, luego lo más nuevo) y Commands (los usados en esta sesión primero; no se guardan entre sesiones).
- Lo encontrado se marca en el color del texto, no con resaltado de color.
- Abrir un chat por un mensaje lo lleva a ese mensaje y lo destella un momento.

## Ronda 2, decisiones provisionales (confirmar)
- Sidebar: borrar una sesión se deshace desde un aviso con Undo, sin diálogo de confirmación (la app real confirma).
- Sidebar: sesiones fijadas (Pinned, entre Bots y Sessions) y subagentes anidados bajo su sesión. La app real no tiene ninguna de las dos; las pediste en la auditoría. Los subagentes empiezan plegados salvo que uno te necesite.
- Sidebar: menú de agrupar y ordenar con menos opciones que la app; por defecto sin agrupar (la app agrupa por estado).
- Sidebar: solo los bots se arrastran; las sesiones siguen el orden elegido.
- Búsqueda: una sola lista agrupada (Chats, Files, Routines, Services, Settings, Workspaces, Commands) en vez de las pestañas de la app; busca chats en todos los workspaces.
- Navegador: en los cambios de archivos, lo agregado va con tinte azul y lo quitado tachado en gris, no verde y rojo (rojo es "falló").
- Navegador: "Changes" es un interruptor dentro del tab Files, no un tab aparte. Sin historial por archivo (la app tampoco lo tiene); sí historial del navegador.
- Navegador: no construí sitio "Not secure", buscar en la página, imprimir ni DevTools. ¿Los quieres?
- Estados del sistema (R2e): un chat cuyo modelo se retiró (Photo book for Grandma, Grok 3) queda de solo lectura con "Continue with Grok 4.7", que sigue en el mismo chat con el modelo actual y conserva la historia (no abre otra sesión).
- Estados del sistema: sin conexión se puede seguir escribiendo; lo enviado queda en la cola del chat y sale solo al volver la red. Aviso "Back online" al volver.
- Estados del sistema: primer arranque (state new) pide "Connect an agent" antes del composer; los caminos son New workspace, Meet your first bot y Connect another machine. JoinWorkspaces del código fuente es unir workspaces, no unirse a uno: lo traté como "conectar otra máquina". ¿Es lo que querías?
- Estados del sistema: Attic server (donde vive House) está apagado en todos los estados salvo new, así House muestra la máquina apagada sin parámetros. El chat queda bloqueado con "Try again"; Try again siempre funciona (igual que en Settings › Machines).
- Estados del sistema: tras reiniciar por la actualización aparece "Crew is on 0.43" con "What’s new". Los toasts salen abajo al centro (kit de R2b); la referencia los pone arriba a la derecha.
- Estados del sistema: sesión en pausa por uso (?sys=quota) muestra "Until 6 pm" en su fila del sidebar en vez del spinner. Con bots como caras, un bot en una máquina apagada no se marca (las caras no tienen cola).
- Estados del sistema: en el primer arranque el uso del sidebar muestra 100% para Claude y Codex aunque no haya cuenta conectada (sidebar, no lo toqué).
- Estados del sistema: en "A lot going on" llegan solos dos avisos (alguien te necesita, algo falló) a los 20 y 34 segundos; en el día normal no.
- Avisos dentro de la app: pasan arriba a la derecha como en la app, porque abajo tapaban el pie del composer (lo marcó el crítico).
- Primer uso: "unirse a un workspace" se ofrece como "Connect another machine", porque en la app JoinWorkspaces es unir dos workspaces. ¿Es la lectura correcta?
- Tabs del panel derecho que quedan como ícono: sin X al pasar el mouse (como Chrome con tabs angostos), porque la X sobre el ícono cerraba el tab al querer abrirlo. Se cierran con clic del medio, menú del clic derecho, o abriéndolos.
- Chat (R2a): cada sesión y bot de cada workspace tiene su propia conversación. Los workspaces de "A lot going on" ya no comparten la misma lista de bots y sesiones: cada uno tiene los suyos (Furry, Taxes, Storefront API…), en app/data.js.
- Chat: solo esperan respuesta o fallan las sesiones que el sidebar marca así (azul o rojo); en las demás la pregunta ya está contestada o el fallo resuelto, para que el chat y el sidebar digan lo mismo.
- Chat: pedir permiso y preguntar usan botones elevados iguales (Publish / Not yet), no uno lleno: el lleno de la vista es Send. El agente dice en palabras cuál tomaría.
- Chat: el diff marca lo agregado con un tinte neutro y "+", lo quitado en gris con "−"; sin verde ni rojo (rojo es "falló"). Igual que el panel.
- Chat: buscar en el chat (Cmd+F o "/Find in chat") abre una barra flotante arriba a la derecha; lo encontrado se tiñe en gris neutro (el actual más fuerte), como la búsqueda global; el resultado nunca queda bajo la barra.
- Chat: lo que escribes mientras el agente trabaja queda en cola, pálido, con lápiz (vuelve al composer para editarlo) y X (quitarlo). Al terminar sale el primero de la cola; Stop no lo manda: el primero ofrece "Send now", que detiene y lo envía (en la app real, el steer).
- Chat: una sesión que trabaja sigue avanzando aunque mires otra; al volver la ves terminada (paso a paso cada ~2,6 s).
- Chat: imágenes que envías van sobre la burbuja, no dentro; un clic las abre en grande con flechas y Escape.
- Chat: "/" ofrece primero tres comandos del chat (Find in chat, New session, Change the model) y luego las skills; "@" ofrece bots, sesiones y archivos.
- Chat: el aviso del flight card que se veía como una franja vacía tras un toast o borrar una sesión venía de una regla `.fold` del sidebar sin ámbito (ya acotada a #side); no se reproduce.
- Chat: Stop detiene de verdad; lo que está en cola espera con "Send now" (antes Stop mandaba el siguiente en cola).
- Chat: una pregunta contestada o un permiso resuelto se pliega a una línea con la respuesta; si eran varias preguntas, la línea se abre para ver cada una. En la tarjeta de varias preguntas, "Back" vuelve a la anterior.
- Chat: tu último mensaje se puede editar (lápiz al pasar el mouse) mientras nada vino después que lo cierre (permiso, pregunta, fallo) y el agente no trabaja; editarlo borra lo que vino después y lo devuelve al composer.
- Chat: los subagentes del panel derecho se ven con las mismas piezas del chat (encargo, pasos, pregunta, fallo con Try again); el pill de abajo dice Working o Waits for you con Stop.
- Chat: las tarjetas que esperan tu respuesta (permiso, pregunta) usan botones elevados, no llenos; Send sigue siendo el único lleno. El crítico propone llenar la opción recomendada. ¿Cuál prefieres?
- Panel derecho: los nombres de los tabs se reparten en orden, sin dar prioridad al abierto, para que nada se mueva al cambiar de tab; el tab abierto puede quedar como ícono.
- Agregados de la app: selección múltiple de sesiones y "Mark as read"; en búsqueda, primero lo que te necesita. No agregué agrupar por worktree ni el filtro dentro de la lista (la búsqueda global lo cubre).
- Estados del sistema (R2e): en una sesión nueva, los avisos sobre la máquina elegida van en la línea del chip de máquina, cortos ("Not here" con Set up, "Not installed" con Use Claude, "Off, starts on This Mac"; la frase completa en el tooltip), sin agregar altura ni mover nada; en un chat existente bloquea ("is no longer on"). Si el agente elegido no está instalado en esa máquina se ofrece "Use Claude" en vez de cambiarlo solo. Ahora House en "A usual day" muestra este aviso al abrir una sesión nueva en This Mac, porque House vive en Attic server. No hice los avisos "Update Crew on X" ni el de repositorios que faltan. Pruebas: ?sys=not-here y ?sys=setup-fail.
