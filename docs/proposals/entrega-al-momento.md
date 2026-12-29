# Entrega al momento: mensajes y connectors

> Estado: **decidido, sin empezar** · 29 dic 2026

## Las reglas

1. **Mensaje con el agente trabajando:** entra enseguida. Si hay un comando en marcha, el comando pasa a segundo plano, sigue hasta acabar y el agente lee el mensaje.
2. **Varios mensajes seguidos con el agente parado:** Crew espera a que dejes de escribir (1,5 s de silencio, 10 s como mucho) y los entrega juntos.
3. **Connectors:** Crew espera 1 s desde el último interruptor y pone el resultado final en los agentes abiertos, también a mitad de turno y sin reiniciarlos.

Un mensaje nunca mata un comando.

## Lo comprobado

Claude Code 2.1.357 (con Haiku) y Grok 1.0.121 se probaron con el CLI real, casi todo una sola vez por caso. Codex y OpenCode no están instalados aquí: lo suyo sale de leer su código (openai/codex `1aa0996`, sst/opencode `cfbdbdc`) y **hay que probarlo antes de construirlo**.

### Mensaje con un comando en marcha

| | Hoy en Crew | ¿Se puede pasar el comando a segundo plano? |
|---|---|---|
| **Claude** | Lo lee al acabar el comando: enviado a los 6,9 s, leído a los 47,0 s. | **Sí, probado.** Con la petición `background_tasks`: enviado a los 6,6 s, leído a los 7,6 s. El comando terminó solo y Claude abrió un turno para contarlo. |
| **Grok** | Crew lo deja en cola hasta el final del turno. | **Sí, probado.** `session/prompt` con `_meta.sendNow` pasa el comando a segundo plano y lee el mensaje al instante; el comando terminó. Sin comando en marcha sirve `_x.ai/interject`, que entra en el mismo turno, en el paso siguiente. |
| **Codex** | Entra en el paso siguiente (`turn/steer`). | **No hace falta casi nunca, según el código.** Un comando devuelve el control a los 10 s (30 s como mucho) y sigue vivo. El peor caso es cuando Codex se queda esperando a ese comando: hasta 5 min, ajustable con `background_terminal_max_timeout`. |
| **OpenCode** | Entra en el paso siguiente. A los 2 min (10 como mucho) el comando ya pasa solo a segundo plano. | **Sí, según el código:** `POST /api/session/:id/background`. Falta ver si está en la versión publicada. |

Límites encontrados en Claude:

- **El orden se puede romper.** Si pide dos comandos en el mismo mensaje y el segundo depende del primero (`migrate` y `test`), mover el primero hace que el segundo arranque antes de tiempo. Lo reproduje.
- **A los 30 min mata lo que se movió.** Con `BASH_DEFAULT_BACKGROUND_TIMEOUT_MS` a 4 h, el aviso del CLI pasa a decir 4 h. Hay que ponerlo sí o sí. No esperé a que venciera.
- **Solo mueve comandos.** Una herramienta de un connector que tarda no se mueve: el mensaje se leyó cuando terminó.
- **Tarda unos 3 s en poder moverse** desde que empieza. Los más cortos acaban antes.
- **Si el paso siguiente necesita el comando**, Claude contestó, lo esperó y siguió después. Es criterio del modelo, no una garantía. Grok hizo lo mismo.

Alternativas descartadas: un comando propio de Crew obliga a rehacer permisos y tarjetas en cuatro CLIs; un hook corre antes o después del comando, no durante; pedirle al agente que lance lo largo en segundo plano falla cuando se olvida. Esto último sirve solo como refuerzo.

### Varios mensajes con el agente parado

Tres mensajes cada 1,5 s a Claude: empezó con el primero y leyó los otros por el camino. Crew ya tiene una espera de este tipo (2 s, 10 s como mucho) para lo que se mandan los agentes, pero se salta lo que escribe el usuario.

### Connectors

| | Hoy en Crew (según nuestro código) | A mitad de turno |
|---|---|---|
| **Claude** | En el siguiente mensaje. | **Sí, probado.** `mcp_set_servers` tarda 0,1 s con un comando en marcha, y Claude usó la herramienta nueva en ese turno. Al quitar uno, deja de verlo. |
| **Grok** | No le llega hasta que se reabre su proceso: **es un fallo.** | **Sí, probado al añadir.** Repetir `session/load` con la lista nueva; la usó en el mismo turno y el comando siguió. Reenvía toda la historia, que Crew debe ignorar. |
| **OpenCode** | En el siguiente mensaje. | **Sí, según el código:** relee las herramientas en cada paso. |
| **Codex** | En el siguiente mensaje, **matando y reabriendo el proceso**, con lo que tuviera en segundo plano. | **Por ver.** Sabe recargar en caliente, pero lee ficheros de configuración y Crew le pasa los connectors de otra forma. |

Sin probar: quitar un connector mientras se usa. La regla sería esperar a que acabe esa llamada.

## Cómo quedaría

**La espera vive en crewd.** Así vale igual para la ventana y el móvil, y sigue si cierras la app. El mensaje se guarda en la base de datos al llegar.

| Situación | Espera |
|---|---|
| Un mensaje y nada más | 1,5 s |
| Sigues escribiendo | Hasta 1,5 s después de parar; 10 s como mucho desde el primero |
| Quieres respuesta ya | Ninguna: Enter otra vez, con el cuadro vacío |
| El agente ya trabaja | Ninguna |
| Comando `/`, o respuesta a una pregunta o a un permiso | Ninguna; lo que estuviera esperando sale antes |
| Mensajes de otros agentes | 2 s, como hoy. Si escribes tú, salen con lo tuyo |

Los tiempos son una propuesta para ajustar usándolo. "Sigues escribiendo" necesita una señal nueva de la ventana y del móvil a crewd, sin el texto. Mientras espera, Crew puede ir abriendo el proceso del agente si estaba cerrado.

**Solo tus mensajes mueven comandos.** Los de otros agentes entran en el paso siguiente.

**Connectors:** un solo temporizador por workspace en crewd, 1 s desde el último cambio. Si enciendes y apagas el mismo, no se manda nada.

**Lo que ves:** tus mensajes salen en el chat al enviarlos y el agente aparece trabajando desde el primero. Durante la espera puedes retirarlos. El comando movido sigue en su sitio y en la lista de segundo plano. Desaparece "Queued" salvo cuando algo espera de verdad.

## Casos límite

- **Stop durante la espera:** no arranca nada y los mensajes vuelven al cuadro de texto.
- **Stop con un comando ya movido:** el comando sigue. Al terminar, Claude abrió un turno él solo y **retomó lo que se había parado** (probado). Crew tiene que cortar ese turno y mostrar solo que el comando acabó.
- **Se cierra la app:** crewd sigue contando. **Se cierra crewd:** al arrancar entrega lo guardado.
- **Ni perder ni duplicar:** se mantiene lo de hoy. Cada envío lleva un identificador y un mensaje cuenta como entregado solo cuando el CLI confirma que lo leyó.
- **El turno acaba justo entonces:** lo no leído abre el turno siguiente, como hoy.
- **El comando acaba justo antes de moverlo:** no pasa nada, el mensaje entra en el paso siguiente.
- **Adjuntos:** van con su grupo. Hoy una imagen sin texto no puede entrar a mitad de turno y se queda en cola; hay que probar a mandarla.
- **Comando que espera tu permiso:** no se ha probado; aún no ha arrancado, así que no hay nada que mover.
- **Grok:** `sendNow` cierra su turno como "cancelado". Crew debe pintarlo como el mismo turno, no como un Stop.

## Pasos

"Guardián" es la rama `crew/actualizar-crewd-sin-cortar-agentes-6c58`, sin unir, que cambia `turns.rs` y `background.rs`.

| # | Paso | Tamaño | ¿Solo y ya? |
|---|---|---|---|
| 1 | Probar Codex y OpenCode reales con los mismos casos | S | Sí, donde estén instalados |
| 2 | Connectors al momento en Claude y OpenCode, con la espera de 1 s | M | Sí, con roce pequeño en `turns.rs` |
| 3 | Connectors en Grok (arregla el fallo) | M | Sí, casi todo en `turns/grok.rs` |
| 4 | Juntar tus mensajes en crewd, y Enter para saltar la espera | M | **Tras el guardián** |
| 5 | Señal de "sigue escribiendo", ventana y móvil | S | Tras el 4 |
| 6 | Claude: mover el comando, límite de 4 h, orden y Stop | L | **Tras el guardián** |
| 7 | Grok: `_x.ai/interject` y `sendNow` | M | `interject` sí; `sendNow` tras el 6 |
| 8 | OpenCode: mover el comando. Codex: bajar los 5 min a 30 s | S | Tras el 1 y el 6 |
| 9 | Connectors en Codex sin reabrir el proceso | M–L | Tras el 1 |
| 10 | Quitar los restos de `/reload` y de la cola | S | Al final |

Si crewd se actualiza en plena espera, el guardián debe rehacer los temporizadores (los mensajes ya están guardados) y recordar qué comandos se movieron y si hubo Stop.

Orden que recomiendo: 1, 2 y 3 ahora; unir el guardián; luego 4, 5, 6 y el resto.

## Decidido

Se sigue lo recomendado, salvo que el usuario diga otra cosa:

1. **Espera de 1,5 s** en un mensaje suelto con el agente parado. Enter otra vez, con el cuadro vacío, la salta.
2. **Orden antes que rapidez** si Claude pidió varios comandos a la vez: el mensaje espera a que solo quede el último y entonces lo mueve.
3. **Stop no mata el comando que ya se movió.** Sigue a la vista, con su propio botón para pararlo.
