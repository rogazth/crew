# Propuesta: Crew multi dispositivo, paso 1 ("el cliente agrega")

Estado: propuesta para revisar. Nada implementado.

## 1. Resumen

1. Cada máquina que corre agentes es un **nodo**: su propio `crewd`, su propio SQLite, sin sincronización entre daemons.
2. Cada **cliente** (ventana del Mac, teléfono, web) se conecta a todos los nodos y mezcla lo que muestra. La ventana ya lo hace hoy para sesiones y workspaces.
3. Un **workspace** pasa a ser una identidad con id global. Lo que hoy es una fila `workspaces` en un daemon pasa a ser su **placement** en ese nodo, es decir, dónde vive en disco.
4. Todo lo que cruza de un nodo a otro (handoff, mover un bot, copiar metadatos del workspace) lo transporta el cliente. El estado del traslado se anota en los nodos, así cualquier cliente puede retomarlo.
5. Los conectores siguen el modelo de vault que ya existe: un nodo guarda los grants y los demás le piden las llamadas. Ese nodo debería ser falcon-heavy.

## 2. Capas

| Capa | Qué es | De qué es dueña |
|---|---|---|
| Nodo | Una máquina con `crewd` y SQLite | Sesiones, transcripts, bots, buzón, rutinas, worktrees, terminales, procesos. Tiene un `node_id` estable (nuevo). |
| Cliente | Ventana Electron, app móvil, web | Su libreta de nodos, sus tokens de dispositivo, sus preferencias de vista (orden del rail, workspace activo). Ningún dato de negocio. |
| Workspace | Identidad lógica: id global, nombre, icono, repo, reglas | Nada en disco por sí mismo. Existe mientras tenga un placement. |
| Placement | El workspace en un nodo concreto | La carpeta raíz, el checkout (propio o enlazado), los worktrees y las carpetas de bots en ese nodo. |
| Environment | Lo que eliges en el composer: nodo y worktree | Una vista del cliente, no una tabla. |
| Sesión | Una conversación con un CLI | Vive en un solo nodo y un solo placement. El id de reanudación del proveedor no viaja. |
| Bot | Identidad persistente: memoria, historial, buzón, rutinas | Vive en un solo nodo. |
| Vault | El nodo que guarda los grants OAuth | Es el único que refresca tokens. Los demás nodos son miembros. |

```mermaid
flowchart TB
  subgraph Clientes
    Mac["Ventana Mac"]
    Phone["Telefono"]
  end
  subgraph NodoMac["Nodo: Mac"]
    D1["crewd + SQLite"]
  end
  subgraph NodoFalcon["Nodo: falcon-heavy"]
    D2["crewd + SQLite + vault"]
  end
  subgraph NodoVps["Nodo: VPS"]
    D3["crewd + SQLite"]
  end
  Mac -->|"WebSocket local"| D1
  Mac -->|"WebSocket por Tailscale"| D2
  Mac -->|"WebSocket por Tailscale"| D3
  Phone -->|"Tailscale"| D1
  Phone -->|"Tailscale"| D2
  Phone -->|"Tailscale"| D3
  D1 -.->|"solo llamadas de conectores"| D2
  D3 -.->|"solo llamadas de conectores"| D2
```

La línea punteada es el único enlace entre nodos en el paso 1. Ya existe y solo transporta llamadas de herramientas de conectores (`crates/crewd/src/vault.rs`).

## 3. Lógica de negocio

### (a) Emparejar un cliente y un nodo

**Cómo funciona hoy**

- La libreta de nodos es la tabla `remotes` del daemon del Mac (`crates/crew-core/src/remote.rs`), sin tokens.
- Los tokens los guarda Electron cifrados con el llavero (`electron/remote-tokens.ts`).
- Cada `crewd serve` tiene un único token persistente en `<data>/token`, que el Mac lee por ssh al instalar (`electron/remote-ssh.ts`).
- El daemon del Mac escucha solo en `127.0.0.1`, con un token nuevo en cada arranque (`Listen::local` en `crates/crewd/src/lib.rs:113`). El teléfono no puede alcanzarlo hoy.

**En el paso 1, cada cliente es dueño de su libreta.** Es lo que hace another app, que guarda su catálogo de conexiones en el propio cliente (`reference/another app/apps/web/src/connection/storage.ts`). En el Mac, la tabla `remotes` se queda donde está, y el teléfono guarda la suya en su almacenamiento seguro.

**Agregar un dispositivo**

1. En el Mac: Ajustes, Dispositivos, "Agregar teléfono".
2. La ventana pide a cada nodo en línea un código de un solo uso (`pair_begin`, vence en 10 minutos).
3. La ventana muestra un QR con la lista `{node_id, nombre, dirección tailnet, puerto, código}`.
4. El teléfono escanea y canjea cada código en su nodo (`pair_redeem`). Recibe un token propio de ese dispositivo.
5. Cada nodo lista y revoca sus dispositivos (`device_list`, `device_revoke`).

El teléfono aprende toda la lista con un escaneo, y ningún token maestro sale del Mac. El token único actual queda como token del dueño, para ssh e instalación.

**Agregar un nodo**

1. Desde el Mac, igual que hoy: ssh, instalar, emparejar (`electron/remotes.ts`).
2. Los demás clientes no se enteran solos. El Mac ofrece "compartir con mis dispositivos", que genera un QR solo para ese nodo.
3. Para acortar esto, cada nodo guarda una lista de pares conocidos (nombre y dirección, sin credenciales) que el cliente escribe al emparejar. Un cliente nuevo ve "también existen falcon y vps", y solo le falta el código.

**El Mac como nodo visible desde el teléfono.** Hace falta un interruptor "Compartir este Mac" que abra un listener en la dirección tailnet con token persistente. Hay precedente: `vault_listen` ya abre un listener tailnet en el Mac. Con el Mac dormido, ese nodo aparece fuera de línea.

### (b) Crear un workspace con el wizard y agregarlo a otro nodo

1. El wizard pide nombre, icono y repo, con tres opciones: clonar desde URL, enlazar una carpeta existente, o sin repo.
2. El cliente elige el nodo inicial y llama `workspace_create` con un `workspace_id` global que genera él mismo.
3. El nodo crea la raíz `~/.crew/workspaces/<slug>/` y guarda esa ruta en la fila. La ruta se guarda en vez de derivarse del nombre, igual que `bots.folder` en `crates/crew-core/src/bot_folder.rs`, para que un renombre no mueva nada.
4. El checkout depende de la opción elegida:
   - **Clonar:** queda en `<raíz>/repo`.
   - **Enlazar** (por ejemplo `~/Developer/crew`): el checkout se queda donde está, y la raíz solo guarda worktrees nuevos, scratch, bots y capturas.
5. "Agregar a otro nodo" repite el paso 2 en ese nodo con el mismo `workspace_id`, nombre, icono, URL del repo, reglas y descripción. Allí se clona desde el mismo origen o se enlaza una carpeta de ese nodo. El selector de carpetas remoto ya existe (`src/hooks/useEnvironments.ts`).
6. La terminal del workspace abre en la raíz. Las terminales de sesión siguen abriendo en su worktree.

**Por qué un id global con placements, y no mover carpetas**

- La fila actual `workspaces` ya funciona como placement, y `Session.workspace_id` apunta a ella.
- Se conserva ese id local como id de placement y se agrega una columna `workspace_id` global.
- El enrutado del cliente es un mapa de un id a un nodo (`registerWorkspace` en `src/lib/client/registry.ts`). Con este esquema no se rompe, y el rail agrupa por el id global.
- another app hace algo parecido: sus proyectos son por environment y el cliente los agrupa por identidad del repositorio. Aquí conviene un id explícito porque un workspace de Crew también tiene bots y reglas, y porque el hub del paso 2 lo va a necesitar.

**Límites que hay que aceptar**

- Nombre, icono y reglas se copian por placement. Al editarlos, el cliente los reparte a los nodos en línea y reconcilia al reconectar; gana la edición más reciente. Es la única sincronización del paso 1.
- Los worktrees existentes en `~/.crew/worktrees/<repo>/<slug>` (`crates/crew-core/src/paths.rs:108`) no se mueven. Solo los nuevos van bajo la raíz.
- Clonar en otro nodo requiere que ese nodo tenga credenciales git. El wizard debe comprobarlo y avisar.

### (c) Crear una sesión desde el teléfono en falcon y verla en el Mac

1. El teléfono, conectado a falcon, llama `session_create` sobre el placement de falcon.
2. falcon guarda la sesión y emite el evento a todos sus clientes conectados; el daemon ya atiende varios clientes a la vez.
3. Si la ventana del Mac está abierta, la sesión aparece en vivo. Si se abre después, `session_list` contra falcon la trae.
4. El rail del Mac muestra un solo workspace con sesiones de varios nodos, cada una con su insignia de máquina (`SessionRemoteSegment` ya la dibuja).

El lado Mac de este escenario casi funciona hoy. Falta el cliente móvil, su emparejamiento y agrupar por workspace global. El caso inverso, ver desde el teléfono las sesiones del Mac, depende de "Compartir este Mac" y de que el Mac esté despierto.

### (d) Elegir environment en el composer

**Antes del primer envío**

- La pantalla de inicio (`src/surfaces/WorkspaceStart.tsx`) ya crea la sesión al enviar y ya tiene selector de worktree.
- Se le agrega un selector de nodo al lado. Lista los placements del workspace, deshabilita los nodos fuera de línea y ofrece "Agregar a otro nodo...".
- Elegir solo cambia el estado del cliente y no cuesta nada. Al enviar, `session_create` va al nodo elegido.

**Con la sesión iniciada**

- Los segmentos de solo lectura de `src/surfaces/chat/ComposerParts.tsx` (`WorktreeSegment`, `SessionRemoteSegment`) se vuelven un botón.
- Elegir otro nodo abre una confirmación que explica qué viaja y qué no, y lanza el handoff.

### (e) Handoff

**Quién transporta en el paso 1: el cliente que lo inicia**, porque es el único conectado a ambos nodos. El diario del traslado vive en el nodo origen, con fases al estilo de `reference/another app/electron/team-move.mjs`. Si el cliente se cae a mitad de camino, cualquier otro cliente puede retomarlo.

**Pasos**

1. **Preparar.** El cliente pregunta al destino qué commits tiene de ese repo (`handoff_probe`). Si el workspace no tiene placement en el destino, primero corre el flujo (b).
2. **Congelar.** El origen interrumpe el turno. Si hay subagentes trabajando, pide confirmación para detenerlos.
3. **Capturar el código.** El origen crea un commit temporal con lo modificado, lo staged y lo no rastreado. Usa un índice temporal, así que ni la rama ni el índice real se mueven. Luego genera un `git bundle` con solo lo que le falta al destino.
4. **Transportar.** El cliente descarga el bundle del origen y lo sube al destino por streams. Si ambos nodos tienen el remote al día, el bundle es pequeño y viaja bien incluso desde el teléfono.
5. **Restaurar.** El destino importa el bundle a una ref privada (`refs/crew/handoff/<id>`), crea el worktree en la misma rama y deja los cambios del commit temporal sin commitear.
   - Si la rama ya existe allí y divergió, no se pisa: avanza si es ancestro, o se crea `<rama>-handoff`.
   - En la primera versión todo vuelve sin stage. La tarjeta lo avisa.
6. **Archivos ignorados.** El origen lista candidatos (`.env*` y patrones configurables, con tope de tamaño), y tú marcas cuáles copiar. Nunca se copian por defecto, porque suelen ser secretos y los valores de una máquina pueden no servir en otra.
7. **Conversación.**
   - Los bloques del transcript se copian al destino como historial de solo lectura de la sesión nueva.
   - La sesión nueva arranca con un tramo de mensajes recientes, literales y acotados a un presupuesto de tokens (16.000 por defecto). Es el modelo de `reference/another app/docs/user/portable-handoffs.md`: no es un resumen escrito por un agente.
   - El resto del historial queda consultable con `read_session`.
8. **Cerrar.** La sesión origen queda congelada en solo lectura, con enlace a la nueva (`handoff_to`). La nueva guarda `handoff_from` con `node_id` e id de sesión. El worktree origen no se borra; se ofrece limpiarlo después.

**Qué no viaja:** el id de reanudación del proveedor, el razonamiento y el estado de herramientas, las terminales y procesos en marcha, los subagentes y las identidades del navegador de agentes.

**Handoff propuesto por un agente**

- La herramienta `propose_handoff(nodo, motivo)` pinta una tarjeta en el chat. Al confirmar, el cliente ejecuta el mismo flujo.
- Para que el agente pueda nombrar nodos, el daemon tiene que saber dónde más vive el workspace. El cliente escribe en cada placement la lista de los otros (nombre y `node_id`, sin credenciales).

### (f) Bots

**Dónde viven:** en un nodo, con su memoria, buzón, historial, rutinas y carpeta. Los que tienen rutinas deberían vivir en falcon, porque las rutinas y el ordenamiento nocturno de memoria corren en el daemon (`crates/crew-core/src/dreaming.rs`).

**Mensajes entre nodos: no se soportan en el paso 1, y se dice explícitamente.**

- El buzón es por daemon (`crates/crew-core/src/mailbox.rs`) y no hay enlace de daemon a daemon.
- Una sesión en el nodo B no puede escribirle a un bot del nodo A, y `list_peers` en B no lo muestra.
- El cliente sí lo muestra, atenuado, con "vive en falcon".
- Tú sí puedes hablar con cualquier bot, porque tu cliente está conectado a todos los nodos.

**Bots que trabajan en otros nodos: se difieren al paso 2.** Que un bot de A abra sesiones en B exige un enlace con permisos entre nodos. another app lo tiene en beta como "Linked environments". Mientras tanto, un bot trabaja con sesiones y subagentes de su propio nodo.

**Mover un bot** es raro y se confirma. Sigue el modelo de another app:

1. Copiar memoria, historial, buzón, rutinas y carpeta mientras el bot sigue activo.
2. Congelarlo en el origen: sin turnos y con las rutinas apagadas.
3. Hacer una copia final y verificar.
4. Encender las rutinas en el destino. Desde ahí solo se avanza, para que una rutina nunca corra en dos lugares.
5. El origen queda como un registro que apunta al nuevo hogar.

El cliente transporta; el diario vive en el origen.

### (g) Conectores

**Estado actual.** El mecanismo ya existe: `vault_mint`, `vault_join`, `vault_listen`, `vault_start` y `vault_retire` en `crates/crewd/src/lib.rs`. Los miembros guardan una copia de la configuración y mandan sus llamadas al vault. Ningún token cruza.

**Propuesta**

- El vault es falcon-heavy, que está siempre encendido.
- El Mac y el VPS se unen como miembros.
- Inicias sesión una vez y sirve en todos los nodos.

**Cambio en el cliente.** Hoy los métodos de conectores están en `LOCAL_METHODS` y siempre van al Mac (`src/lib/client/route.ts:45`: "this Mac's, for now"). Deben ir al nodo vault, que cualquier nodo sabe identificar con `vault_status`.

**Iniciar sesión desde cualquier dispositivo.** La separación ya existe en el código:

- El vault arma el inicio de sesión y guarda el secreto PKCE.
- El cliente captura la redirección `http://127.0.0.1:17899/callback` (`crates/crew-core/src/connectors/flow.rs:29`) y se la entrega al vault con `vault_callback`.
- En el teléfono, el navegador de la app tendría que interceptar esa redirección. Algunos proveedores (Google, por ejemplo) bloquean el inicio de sesión dentro de vistas web embebidas. Esto hay que probarlo antes de prometerlo. Mientras tanto, el inicio de sesión se hace desde el Mac.

**Si el vault está fuera de línea**

- Las herramientas de conectores fallan en todos los nodos con un error claro. El código ya lo contempla.
- La lista de herramientas sigue visible, gracias a la copia local de la configuración.
- Los miembros no guardan tokens en caché, a propósito.
- Todo lo demás sigue funcionando.

**Costos a conocer**

- En `crewd serve`, los grants se guardan en `<data>/vault.json` con permisos 0600, no en un llavero (`crates/crew-core/src/connectors/vault.rs`).
- Cambiar de vault obliga a iniciar sesión otra vez en cada cuenta, así que conviene decidirlo una sola vez.

## 4. Qué pasa si un nodo está fuera de línea

| Función | Efecto |
|---|---|
| Lista de workspaces | El workspace sigue visible si tiene otro placement. El cliente ya guarda los workspaces de cada remoto (`workspaceCache` en `registry.ts`). |
| Sesiones de ese nodo | No se ven ni sus sesiones ni sus transcripts hasta que vuelva. Siguen corriendo si el nodo está vivo pero no se alcanza. |
| Crear sesión | Ese nodo aparece deshabilitado en el selector. Los demás funcionan. |
| Handoff | Imposible desde o hacia ese nodo. Uno a medias espera en su fase y se retoma. |
| Bots de ese nodo | No se ven ni reciben mensajes. Sus rutinas corren si el nodo está vivo. |
| Conectores | Si el nodo es el vault, fallan en todos lados. Si es un miembro, solo en ese nodo. |
| Búsqueda global | Resultados parciales, indicando qué nodo falta. |
| Metadatos del workspace | La edición se aplica en los nodos en línea. El ausente se pone al día cuando vuelve. |
| Navegador del usuario | Vive en el Mac. Sin el Mac conectado, los agentes remotos usan su propio navegador. |
| Notificaciones al teléfono | Solo con la app abierta y conectada. No hay push sin un relay. |

## 5. Cambios en el código

**Modelo de datos** (`crates/crew-core/src/store.rs`, `workspace.rs`, `crates/crew-protocol/src/lib.rs`)

- `node_id` estable por directorio de datos, expuesto en `Hello` y `MachineInfo`. Hoy no existe.
- `workspaces`: columnas `workspace_id` (global; por defecto igual a `id`), `root`, `repo_url`, `peers_json` y `updated_at`. `path` sigue siendo el checkout.
- `sessions`: `handoff_from`, `handoff_to` y un estado congelado.
- Tablas nuevas: `device_tokens` (hash, nombre, último uso, revocado), `pairing_codes`, `handoffs` (diario por fases) y `bot_moves`.
- `bot_folder::workspace_root` usa la raíz guardada en vez del nombre.
- `paths::worktrees()` crea los worktrees nuevos bajo la raíz del placement.

**Protocolo** (`crates/crewd/src/lib.rs`)

- Emparejamiento: `pair_begin`, `pair_redeem`, `device_list` y `device_revoke`. La autenticación acepta el token del dueño o un token de dispositivo.
- Listener tailnet opcional en el daemon del Mac.
- Workspaces: `workspace_create` acepta `workspaceId`, `repoUrl` y modo (clonar, enlazar o vacío). Se agregan `workspace_meta_set` y `workspace_peers_set`.
- Handoff: `handoff_probe`, `handoff_export`, `handoff_import`, `handoff_ignored_list`, `handoff_commit` y `handoff_resume`, más la herramienta `propose_handoff`.
- Bots: `bot_export`, `bot_import`, `bot_freeze` y `bot_switch`.

**Enrutado del cliente** (`src/lib/client/route.ts`, `registry.ts`)

- `LOCAL_METHODS` se separa en tres grupos:
  - Del dispositivo: preferencias de vista, libreta e historial del navegador.
  - Del vault: conectores y cuentas.
  - En abanico: `messages_search` contra todos los nodos, mezclando resultados.
- `LOCAL` deja de suponer que existe un daemon propio, porque el teléfono no tiene. La libreta y la caché necesitan una interfaz de almacenamiento del cliente.
- `RemoteEnv.id` pasa a ser el `node_id`, para que todos los clientes nombren igual a cada nodo.
- El rail agrupa placements por `workspace_id` (`src/hooks/useWorkspaces.ts`).

**Interfaz**

- Wizard de workspace. Reemplaza el selector de carpeta (`src/hooks/useWorkspaces.ts:62-73`) y `openOn` en `src/hooks/useEnvironments.ts`.
- Selector de nodo en `src/surfaces/WorkspaceStart.tsx` y en `src/surfaces/chat/ComposerParts.tsx`.
- Tarjeta de handoff con la lista de archivos ignorados.
- Sesión congelada con enlace a la nueva.
- Ajustes: Dispositivos (QR, revocar) y "Compartir este Mac".
- Terminal del workspace con la raíz como directorio de inicio (`src/surfaces/WorkspacePanes.tsx:124-130`).

## 6. Fases

| Fase | Qué entrega |
|---|---|
| 0. Cimientos | `node_id`, tokens por dispositivo, emparejamiento por QR, "Compartir este Mac" y la separación de `LOCAL_METHODS`. |
| 1. Workspace en varios nodos | Id global con placements, wizard, raíz por placement, agregar a otro nodo, rail agrupado y selector de nodo antes del primer envío. |
| 2. Vault en el nodo siempre encendido | Conectores enrutados al vault y un flujo guiado para mover el vault a falcon y unir el Mac y el VPS. |
| 3. Cliente móvil | Lista mezclada, chat, crear sesiones y aprobaciones. Con las fases 0, 1 y 3 se cumple el escenario de las 4 sesiones. |
| 4. Handoff | Primero desde la interfaz, después con la herramienta `propose_handoff`. |
| 5. Mover un bot | Copiar, congelar y cambiar, con diario. |

**Queda para el paso 2 (hub)**

- Mensajes entre bots y sesiones de nodos distintos.
- Bots que trabajan en otros nodos.
- Bundles que viajan directo entre nodos.
- Ver sesiones de un nodo apagado.
- Búsqueda unificada con índice.
- Sincronización real de metadatos.
- Push al teléfono con la app cerrada.
- Libreta de nodos compartida.

**Lo que el paso 1 deja listo para el hub**

- Ids globales para nodo, workspace y sesión.
- Historial de handoffs con `node_id`.
- Diarios guardados en los nodos, no en el cliente.
- Ningún dato de negocio guardado solo en un cliente.

## 7. Decisiones abiertas

1. **Dónde vive el vault.** Recomendación: falcon-heavy. Con el vault en el Mac, las sesiones 24/7 se quedan sin conectores cada vez que el Mac duerme. Costo: los grants quedan en un archivo 0600 en falcon, y al migrar hay que iniciar sesión una vez más.
2. **Mostrar el Mac como nodo al teléfono.** Recomendación: sí, como opción apagada por defecto. Sin esto, desde el teléfono no se puede ver lo del Mac. Con esto, el Mac abre un puerto en el tailnet.
3. **Forma del cliente móvil.** Recomendación: empezar con un cliente web servido por el propio nodo dentro del tailnet, reutilizando `src/`, y dejar la app nativa para cuando haya relay de push. Falta medir cuánto de `src/` depende de Electron, y eso define el costo.
4. **Staged en el handoff.** Recomendación: en la primera versión todo vuelve sin stage, avisándolo en la tarjeta. Conservar la diferencia, con dos commits temporales como hace `git stash`, puede venir después.
5. **Workspaces existentes.** Recomendación: no migrar nada a la fuerza. Los actuales quedan como placement enlazado, con `workspace_id` igual a su id. Para unir dos que ya existen (Mac y falcon con el mismo repo) hay una acción "Unir", sugerida cuando coincide la URL del remote.

## Lo que falta verificar

- **Inicio de sesión de conectores desde el teléfono.** La captura de la redirección en un navegador móvil no está probada.
- **Credenciales git.** No se comprobó que falcon y el VPS las tengan para clonar.
- **Handoff entre máquinas sin referencia directa.** El documento de another app cubre cambio de proveedor y reinicio, no traslado entre máquinas. El transporte por bundle es diseño propio.
- **Archivos grandes.** No se midió si el canal de streams actual (`openStream` en `registry.ts`) aguanta un bundle grande. Puede hacer falta un endpoint HTTP en `crates/crewd/src/http.rs`.
