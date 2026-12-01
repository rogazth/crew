# Asesor: escenarios, victorias fáciles y trampas

Verificado en código: todo chat, terminal y página visitados quedan montados con `hidden`, de todos los workspaces (`TurnChats.tsx:64`, `Terminals.tsx:71`, `WorkspacePanes.tsx:182`). El transcript no está virtualizado (`Rows.tsx:38` mapea todo; `useVirtualRows` solo se usa en el explorador). Los eventos ya se agrupan por frame (`transcript.ts:275`). El resto son hipótesis a medir.

## 1. Escenarios que probablemente faltan

- **Costo acumulado de paneles ocultos.** Tras visitar N chats, los ocultos siguen suscritos y reconcilian al recibir eventos. Simular: abrir 5, 20 y 50 chats, hacer streaming solo en los ocultos, medir tiempo de script y latencia de tipeo en el visible. Es la curva que explica "pesada con el día".
- **Cambio de workspace hacia un chat largo.** Quitar `hidden` fuerza estilo y layout de todo el transcript (p95 de 300 a 540 mensajes, máximo 7889 en un bot). Medir el cambio por tamaño del destino, no un promedio.
- **Bot con miles de mensajes recibiendo ráfaga.** `applyEvent` copia el arreglo completo por evento (`blocks.ts:370`), antes del agrupado por frame: O(n) por delta. Simular 100 eventos por segundo sobre 5000 bloques.
- **Reconexión y despertar del equipo.** `transcript.ts:65` recarga todos los hilos listos a la vez, junto con pty, mcp, background y contextMeter; un salto de `seq` también recarga. Simular: matar y reiniciar crewd con 30 hilos cargados; SIGSTOP al renderer 60 s con streaming activo.
- **Salida gigante de herramienta** (máximo real 1.29 MB): costo de parseo, diff y shiki al abrirla y al terminar el stream.
- **Docenas de subagentes terminando juntos:** tormenta de eventos de sesión, sidebar, badges y notificaciones. Medir renders del sidebar con 576 sesiones.
- **Ventana oculta o minimizada con streaming:** rAF se pausa, los bloques se acumulan y se publican de golpe al volver. Medir el primer frame tras mostrarla.
- **Noche abierta:** heap, nodos DOM, listeners y tamaño del mapa `threads` a 0, 15 y 30 min; `forget` solo corre al borrar sesiones.
- **Terminales con salida continua ocultas:** contextos WebGL de xterm (límite cercano a 16 por proceso) y escritura fuera de pantalla.
- **Máquina remota con latencia** y un diff o mermaid grande en streaming.

## 2. Victorias fáciles, con su chequeo barato

1. **Paneles ocultos que renderizan.** Chequeo: React Profiler con streaming en un chat oculto; si `Rows` o `Markdown` hacen commit, pausar la suscripción cuando `visible` es falso y publicar al mostrar.
2. **Layout al mostrar.** Chequeo: traza de Performance del cambio; si domina Recalculate Style o Layout, probar `content-visibility: auto` con `contain-intrinsic-size` por fila. Ya existe el patrón en `index.css:1822`.
3. **Relojes de 1 s** (`Activity.tsx:285` y `676`, `AgentView.tsx:130`, `Panel.tsx:77`). Chequeo: contar commits por segundo en reposo con 10 sesiones trabajando; condicionar a visibilidad.
4. **Filas no memoizadas o props inestables.** Chequeo: Profiler con "why did this render" durante streaming; solo debe renderizar la última fila.
5. **Listeners globales de sesiones.** 93 usos de `useSyncExternalStore`: grep de selectores que devuelven objetos o arreglos nuevos, y contar renders del sidebar por evento ajeno.
6. **JSON grande en el hilo principal.** `JSON.stringify` de la lista completa en `registry.ts:308` y el parseo de mensajes de más de 1 MB. Chequeo: tareas largas en la traza.
7. **Reposo real.** Con todo quieto, CPU del renderer debe ser cercano a 0; si no, buscar `setInterval`, rAF y animaciones CSS infinitas en paneles ocultos.

## 3. Trampas

- **Virtualizar el transcript primero.** Rompe el anclaje de scroll (`Transcript.tsx` tiene lógica delicada), buscar en chat, selección y alturas variables. `content-visibility` da casi todo con mucho menos riesgo.
- **Desmontar paneles ocultos.** Pierde borrador, scroll y estado de xterm, y el remontaje cuesta más que el cambio actual. Mejor pausar que desmontar; como mucho, un LRU de los muy antiguos.
- **`memo` y `useMemo` a ciegas,** o adoptar React Compiler en medio del trabajo: ruido sin medición.
- **Web Workers para markdown:** Streamdown ya memoiza por tramo; el costo de serializar suele anular la ganancia.
- **Más throttling de eventos:** ya hay uno por frame; subirlo se nota como lag de tipeo del agente.
- **`startTransition` en el streaming:** puede dejar sin CPU a las actualizaciones bajo carga y complica el scroll.
- **Optimizar el daemon o SQLite** sin que una traza muestre al renderer esperando.
