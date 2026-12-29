# Ningún subagente espera al usuario

Decisión del usuario: «Ningún subagent needs you. Los subagentes los gestiona el orquestador/delegador». Un subagente pide solo a quien lo delegó, de uno en uno hacia arriba. Al usuario solo le pide **el chat de arriba**, el que él conduce, y en ese chat.

## Recorridos

**Permiso.** Va siempre como carta a quien delegó (el *titular*). Negar vale siempre. `allow`:

- con autonomía full, se concede;
- en Auto, no concede nada. Si el titular es otro subagente, la petición pasa a quien lo delegó a él. Si es el chat de arriba, se abre **una tarjeta en su chat** con el nombre del subagente y la acción sacada de la petición real, y nada escrito por el orquestador. El sí del usuario concede esa petición, una vez.

**Pregunta.** Igual que hoy, a quien delegó.

**Quien delegó está pausado o parado.** Pausado por contestar solo cartas (7d6700a4), lo que pide un subagente suyo lo despierta, a cualquier profundidad. Parado (espera el límite de su plan, o su último turno falló), no: si es el chat de arriba, la carta espera en su buzón y el subagente con ella, y el usuario ve cómo está ese chat; si es un subagente, nadie iría a despertarlo y la petición sube al siguiente. También sube cuando un subagente termina su turno sin contestar lo que ya leyó.

**No queda nadie.** Quien delegó se borró, o era una rutina que ya acabó: el permiso se niega y la pregunta se descarta, y el subagente sigue y lo cuenta en su resultado. Una rutina en marcha puede negar, o permitir con autonomía full; no abre tarjeta, porque nadie la lee.

**Navegador del usuario.** La petición se enseña en el chat de arriba.

## Correcciones a la propuesta

1. **El navegador no puede pasar a ser «del chat de arriba» entero.** El permiso cubre a quien pide y a los que tiene debajo: si lo pidiera el de arriba, se abriría para todos sus subagentes. Cambia dónde se pide (`askedIn`), no a quién cubre (`sessionId`).
2. **`allow` en Auto contesta al momento y no espera al usuario.** Bloqueado, chocaría con el límite de cada CLI y no podría atender a los demás.
3. **Parado no es lo mismo arriba que en medio.** A un subagente parado no va nadie.
4. **Varios permisos a la vez.** Claude pide en paralelo y hoy solo se ve el último. Hace falta una lista.

## Qué cambia

| Dónde | Qué |
| --- | --- |
| `crew-core/src/turns/asks.rs` (nuevo) | La lista: subagente, petición, titular, por quién pasó, su carta y su tarjeta |
| `turns.rs` | `child_asks` apunta y manda la carta; `pass_up`; `raise` abre la tarjeta; `respond` reconoce el id de una tarjeta. Se van `asks_parent` y `root_of` |
| `turns.rs`: `settle_child`, `settle_turnless_child` y `exit_idle_child` | Lo que un subagente no contestó sube |
| `blocks.rs` | El fin de turno del chat no resuelve la tarjeta de un subagente |
| `session_tools.rs` | `peer_status`, `decide`, `await_turn`, `read`; fuera `WAITS_ON_USER` para un subagente |
| `session.rs` | `pendingConfirms` cuenta también estas tarjetas |
| `browser_access.rs` | `askedIn` |
| protocolo | `subagent {id, name}` en `approval.requested` y en el bloque; `askedIn` en `BrowserAccessRequest`; `asksOf` siempre `parent` |
| `mailbox.rs`, `prompts.rs`, `ARCHITECTURE.md` | Los textos |

Estados de un subagente: `working`, `question`, `approval`, `idle`, `exited`, `error`. Nunca `waiting_for_user`. Mientras el usuario decide, quien lo dice es el chat de arriba.

## Casos

- **`wait: true`.** Vuelve al momento con `approval` o `question`. También si lo que llega es de un subagente de más abajo que ha subido: si no, quien debe contestar estaría bloqueado esperando.
- **Reinicio.** Las cartas y las tarjetas a medias se retiran; los subagentes siguen y vuelven a pedir. Las tarjetas abiertas se apuntan en `app_state` para poder cerrarlas.
- **Nadie contesta.** El subagente espera, sin plazo, como hoy. El usuario puede escribir al chat, parar al subagente o contestar en la tarjeta de su conversación, que sigue ahí. La primera respuesta vale.
- **Ventana vieja, crewd nuevo.** La tarjeta es un `approval.requested` más del chat: la pinta sin el nombre y la contesta con `turn_respond`. El navegador lo sigue enseñando en el subagente.
- **Ventana nueva, crewd 0.13.1.** Sigue llegando `asksOf: "user"` y no hay tarjeta arriba. La ventana la enseña en el chat de arriba y contesta al subagente con su `requestId`.
- **Otras máquinas.** Entre máquinas solo viajan mensajes y no se listan subagentes: no cambia nada. Un chat con una tarjeta abierta se lee como `waiting_for_user`.

## Pruebas

Negar y permitir en full y en Auto; la tarjeta con la petición real y su sí de una sola vez; subida por un subagente en Auto, parado o que termina sin contestar; chat de arriba pausado (despierta) y parado (sin aviso); sin padre y con rutina; dos permisos a la vez; `wait: true` en los dos niveles; tarjeta retirada al parar el subagente, al fin de turno y al reiniciar; navegador con `askedIn` y sin permiso para el padre ni los hermanos.
