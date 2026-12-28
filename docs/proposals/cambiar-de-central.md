# Elegir qué máquina es Central

> Estado: **propuesta; el daemon está listo, la ventana sin empezar** · 28 dic 2026 · completa 3.8, 3.9 y V1 de [workspaces-multi-entorno.md](workspaces-multi-entorno.md)

## Problema

Settings › Machines muestra cuál es Central, pero no deja cambiarla. Si Central es un portátil, cada vez que se cierra se detienen los conectores y los mensajes entre máquinas.

**Casi todo está hecho.** El daemon ya sabe mudar las cuentas y la lista (`crates/crewd/src/central/moving.rs`). La ventana que lo dirigía está en `master` (`src/surfaces/settings/integrations/vault.ts` y `vault-dialog.tsx`); el rediseño no la trajo, y su prueba espera en `e2e/pending/vault-move.test.ts`.

## Qué vive en Central

| Qué | Al cambiar |
|---|---|
| Cuentas de los conectores | Se mudan selladas, una sola vez. Nunca las usan dos máquinas a la vez |
| Lista de workspaces, repositorios y en qué máquinas está cada uno | Cada máquina tiene copia. La nueva sigue desde la suya |
| Máquinas conectadas y sus permisos | No se copian: la nueva da un permiso a cada máquina |
| Mensajes en camino | No se copian: la máquina que los escribió los guarda hasta que llegan y los vuelve a mandar |
| Acceso del teléfono | No se muda: la dirección es de cada máquina |

No cambian de sitio los bots, los chats, las rutinas, los archivos ni las cuentas de Claude o Codex: son de cada máquina. Un bot que vive en la Central anterior sigue ahí, y duerme cuando ella se apaga.

## Idea

Traer al rediseño la mudanza que ya existe. Los dos fallos que tenía el daemon ya están arreglados.

**Lo que ve la persona**

1. «Change», bajo la tarjeta del computador principal, o «Make main computer» en el ⋯ de otro. No sale si los otros no pueden llegar a él, por ejemplo si solo se entra por ssh.
2. Un dialog con cuál, y qué pasa: los conectores se mudan con la sesión iniciada, o quedan en pausa hasta que vuelva el anterior si está apagado; la app no se puede usar mientras tanto; el teléfono recibe un código nuevo.
3. Mientras se muda, el dialog cubre la app y no deja salir. Dice «Keep the app open until it’s done» y una sola línea con lo que se hace. Cerrar la app pregunta antes. Si se cerró igual, al abrirla sigue sola.
4. Al terminar lo dice, con el código nuevo para escanear si usaba el teléfono.

**Lo que pasa por debajo, en orden**

1. La nueva crea una clave de un solo uso.
2. La anterior deja de usar las cuentas, espera las llamadas en curso (30 s como mucho) y las sella con esa clave. La ventana lleva el paquete sin poder abrirlo.
3. La nueva las guarda, las relee del disco y da un recibo. Ahí pasa a ser Central, con la lista desde su copia.
4. La anterior borra las suyas con el recibo, sin cerrar la sesión en cada servicio.
5. La ventana conecta las demás máquinas a la nueva, y las apagadas cuando vuelven.

**Si algo falla**

| Qué pasa | Cómo queda |
|---|---|
| Se corta antes de que la nueva guarde | La anterior sigue siendo Central |
| No se sabe si la nueva guardó | La anterior queda en pausa y el dialog dice «Move not finished», con «Try again» y «Finish later», que lo deja dicho en Devices. La ventana pregunta hasta saberlo |
| Se corta antes de que la anterior borre | La nueva ya es Central. La anterior borra cuando vuelva |
| La anterior estaba apagada | La nueva toma su lugar. Al volver, la anterior entrega sus cuentas. Donde ya se inició sesión de nuevo, queda la sesión nueva |
| La anterior no vuelve nunca | Hay que iniciar sesión otra vez en cada conector |

## Lo que se arregló en el daemon

Sin cambio de esquema, y con pruebas que cortan a la mitad:

- **Una máquina apagada durante el cambio ya no pierde lo que no alcanzó a oír.** La nueva Central guarda lo dicho de cada máquina que usaba la anterior hasta que se conecte o la persona la quite. También pasa a la siguiente, si Central vuelve a cambiar antes.
- **Con la anterior apagada, la nueva sigue la lista que había**, con las máquinas en que se puso cada workspace o de las que se quitó.
- **Al volver, la anterior no deshace nada.** Lo que se borró, renombró o quitó sin ella queda así, y lo que ella había creado y nadie alcanzó a oír se añade.

Queda un límite: si justo antes de apagarse la anterior puso un workspace en una tercera máquina, y ni la nueva ni esa máquina lo oyeron, se pierde. Hay que volver a ponerlo.

**Para la ventana:** una máquina que aún no se ha conectado a la nueva Central no sale en `central_status.machines`, así que `shareWith` la conecta como a cualquiera. Para quitarla, `vault_revoke` acepta su `node` en `machineId`. `vault_move_forget` solo deja de esperar las cuentas: no quita la máquina.

## Tamaño

**M** en total:

- Hecho: los dos fallos del daemon, con sus pruebas.
- M: la ventana. La lógica de `vault.ts` se adapta (unas 600 líneas, con lo de reintentar y retirar a la anterior); el diálogo se hace de nuevo.
- S: el teléfono, y pasar `vault-move.test.ts` de `pending` a las pruebas que corren.

El respaldo diario para una Central perdida (3.8) queda fuera: es otra pieza, también M.

## Por decidir

1. **¿Se puede cambiar con la anterior apagada?** Recomiendo que sí, con las cuentas en pausa y dicho antes de aceptar. Ya se había decidido así (P11).
2. **¿Qué pasa con el teléfono?** Recomiendo encenderlo en la nueva, mostrar el código y apagarlo en la anterior solo cuando el teléfono haya entrado por la nueva. La alternativa es dejar las dos direcciones abiertas.
3. **¿Se hace antes el respaldo?** Recomiendo que no: el cambio sirve sin él, y perder a Central hoy ya obliga a iniciar sesión de nuevo.
