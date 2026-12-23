# Pendiente para el usuario (23 dic)

El borrador completo con todo lo anotado durante el trabajo está en work/legacy/PENDIENTE-borrador.md.

## Preguntas (necesitan tu decisión)
1. (Más adelante, por decisión tuya) Tarjetas que esperan tu respuesta: ¿la opción recomendada va con botón lleno?
2. Un primario por vista: centro y panel derecho cuentan como dos vistas (Send en el centro, Keep en el panel). ¿Está bien esa lectura?
3. Uso: Settings muestra la ventana de 5 horas y la semanal; los anillos del sidebar, solo la de 5 horas. ¿Basta así?
4. Editar un bot: con clic derecho o el ⋯ de su fila. ¿También un botón visible en el chat del bot?
5. Workspaces: arrastrar se anuncia con el cursor de mano. ¿Basta o quieres un asa visible?
6. Caras de bots: un solo estilo, sin fila Style (la app tiene varios). ¿Hace falta?
7. Routines y Services: abrir una ejecución pasada abre la sesión del bot (no hay vista de ejecución). ¿Basta?
8. Dos cuentas del mismo conector (Gmail) salen en Settings como una fila y en el dialog del workspace como dos, una por cuenta, para prender cada una. ¿Está bien?
9. Island: con un archivo abierto, el panel derecho se vuelve "papel" y deja de leerse como isla. ¿Lo dejo?
10. Primer uso: "unirse" se ofrece como "Connect another machine" (en la app, JoinWorkspaces es unir dos workspaces). ¿Es la lectura correcta?
11. Navegador: no hice sitio "Not secure", buscar en la página, imprimir ni DevTools. ¿Los quieres?
12. Avisos de máquina que no hice: "Update Crew on X" y repositorios que faltan. ¿Los quieres?
16. El tab "Person…" cortado de tu captura no lo pude reproducir aquí. Mira en tu ventana si sigue.

## Decidido por mí (dime si algo no te gusta)
- Settings: Background oculto en Default; "Update" como texto azul en Machines y Agents; About con su único botón lleno.
- Diálogos: alto fijo con cabecera y pie fijos; mismo borde superior en todos; bot sin Cancel (X y Escape guardan el borrador); conector sin sesión con "Sign in" y switch apagado.
- Sidebar: borrar se deshace con Undo, sin confirmación; Pinned y subagentes anidados (la app no los tiene, los pediste); el padre plegado muestra azul antes que rojo; selección múltiple y Mark as read; orden por actividad que nunca se mueve con el mouse encima; solo se arrastran los bots.
- Búsqueda: una sola lista por grupos en vez de pestañas; busca en todos los workspaces y dentro de archivos; primero lo que te necesita.
- Panel derecho: nombres de tabs en orden, sin prioridad del abierto, para que nada se mueva; un nombre cortado conserva al menos 6 letras, si no queda ícono; los tabs ícono no muestran X al pasar.
- Cambios y diffs: agregado en tinte neutro, quitado tachado en gris, sin verde ni rojo (rojo es "falló").
- Chat: Stop detiene y la cola espera con "Send now"; preguntas contestadas se pliegan a una línea; tu último mensaje se puede editar; los chats siguen avanzando aunque mires otro.
- Avisos dentro de la app arriba a la derecha (abajo tapaban el composer).
- Estados del sistema: sin conexión se escribe y se encola; Attic server (House) apagado salvo en "Just starting"; en "A lot going on" llegan solos dos avisos; modelo retirado continúa en el mismo chat; avisos de máquina de una sesión nueva dentro de la línea del chip, sin mover nada.

## Notas
- altair no tiene fuentes japonesas ni emoji: en `state=stress` se ven cajas. Míralos en el Mac.
- Parámetros de revisión al inicio de index.html (`?sys=offline|machine-off|quota|first|notify|update|not-here|setup-fail`, `state=usual|busy|new|stress`).
- Ronda 3: Settings sin cajas (abierto, separado por espacio); el último proveedor del gráfico de Usage no se puede quitar, para que nunca quede vacío; Full access pide confirmación; el foco de los campos es suave también con el teclado; al arrastrar una carpeta sobre New workspace el borde se marca en azul.
- Ronda 4: New workspace pasó a la misma composición que los demás dialogs (imagen cuadrada como en el sidebar, en vez del círculo; botón normal, en vez del ancho completo). Las caras de un bot se eligen debajo de la suya. El nombre de una rutina o un servicio es un campo del formulario, y el título solo lo muestra.
