# Workspaces multi-entorno: plan de implementación

Estado: propuesta, tercera versión. Incorpora la revisión del advisor y las decisiones del usuario del 20 de diciembre de 2026 (sección 7.2). Reemplaza el modelo de `multi-dispositivo-paso-1.md` (el cliente agregaba todo); de ese documento solo se reutilizan los flujos de handoff, el movimiento de bots y la lista de cambios por archivo que siguen valiendo.

**Qué cambió en esta versión:**
- Crear un workspace no pide carpeta. En qué máquinas está lo decide la persona: esta queda marcada y las demás se agregan a mano (2.11). Dónde corre cada sesión es un selector del composer, junto a modelo y worktree (2.10, fase C3).
- El workspace deja de mostrar "desconectado". El estado de cada máquina se ve en las sesiones y en el selector de máquina (fase C2).
- Un agente de cualquier máquina puede pedir cambios al registro: reglas, descripción e ícono (2.2). Antes recibía `forbidden`.
- Hay una herramienta nueva para que un agente cambie el ícono del workspace (fase A1).
- Los agentes y bots de máquinas distintas se escriben entre sí (fase C9a, construida). No hizo falta esperar a C4 ni a C6.
- Cambiar de Central mueve las cuentas de los conectores en vez de cerrarlas (3.9, fase V1).
- Home es un workspace más (2.2).
- El orden de implementación está en 4.1.

Convención de nombres:
- **Central** es el nombre visible del nodo principal (decidido, P2).
- En código, el módulo nuevo de crewd se llama `central`, porque `struct Hub` ya existe en `crates/crewd/src/lib.rs:232` y es otra cosa: el reparto de eventos a las ventanas.

Sobre las citas de archivo y línea: corresponden al árbol de trabajo del 20 de diciembre de 2026, con L1 implementada y sin commit. `crates/crewd/src/lib.rs` y `store.rs` se mueven con cada cambio, así que una cita vale por el nombre de la función y la línea es orientativa.

---

## 1. Resumen del modelo

Hoy Crew es un conjunto de daemons (crewd) independientes, cada uno con sus workspaces, sesiones y bots. La app de escritorio se conecta a cada daemon y junta los resultados en el cliente (`listAllWorkspaces`, `src/lib/client/registry.ts:452`).

El vault (`crates/crewd/src/vault.rs`) ya funciona como punto central: un daemon se declara vault, emite tokens por máquina, y los miembros abren la conexión hacia él para recibir la configuración de conectores.

Este plan convierte el vault en **Central**. Además de conectores, Central guarda el registro de workspaces y la lista de sesiones de todas las máquinas, retransmite en vivo lo que pasa en ellas, reenvía órdenes y guarda copia de las conversaciones.

No hay CRDT: cada dato tiene un único escritor.

| Dato | Escritor | Quién guarda copia |
|---|---|---|
| Conectores, grants y bindings | Central | nodos (snapshot, como hoy) |
| Registro de workspaces: nombre, ícono, descripción, reglas, repos | Central, por pedido de un cliente o de un agente de cualquier nodo (2.2) | nodos |
| Placement: carpeta local y repos clonados o vinculados | el nodo | Central (para mostrar) |
| Sesiones, transcript, worktrees | el nodo donde corre la sesión | Central |
| Bots, rutinas y carpeta del bot | el nodo hogar del bot | Central (índice) |
| Cartas entre bots de nodos distintos | el nodo remitente, hasta el resultado final del destino | Central, mientras la lleva |

**Lo que ve la persona**
- Un workspace "crew" único muestra las sesiones de todas las máquinas encendidas, con la insignia de cada máquina.
- **El workspace nunca aparece "desconectado"**, porque no pertenece a una máquina. Lo que puede estar apagado es una máquina, y eso se ve en dos lugares: en cada sesión que corre ahí y en el selector de máquina del composer.
- Las sesiones de máquinas apagadas se leen desde la copia que guarda Central.
- El móvil habla solo con Central.
- El escritorio habla directo con su propia máquina y con las demás a través de Central, con conexión directa como respaldo.

**Crear un workspace** pide nombre, ícono y repos. No pide carpeta. Con varias máquinas muestra cuáles: esta marcada y las demás no (2.11).
- El workspace nace en el registro de Central.
- Las máquinas marcadas lo preparan solas, en segundo plano. Preparar es armar `<raíz>/workspaces/<slug>/` y clonar los repos ahí mismo, en `<slug>/<repo>/`. Lo que Crew necesita va en `<slug>/.crew/` (2.3).
- Sin Central configurado (una sola máquina), se crea en esta máquina, sin preguntar.

**Dónde corre una sesión.** El composer tiene tres selectores: modelo, worktree y máquina. Cada workspace recuerda la última máquina elegida, y cada máquina su último worktree (2.10).

**Ramas.** Una rama de trabajo puede abarcar varios repos. Al crearla se eligen los repos que participan, todos marcados por defecto (decidido).

**Home** es un workspace más: tiene sus propias reglas y sesiones, y no muestra ni agrupa nada de los otros workspaces (decidido, P5).

**Mover una sesión de máquina (handoff):**
1. Se interrumpe el turno.
2. Los cambios no confirmados se empaquetan con un commit temporal y un git bundle por repo, contra lo que el destino ya tiene.
3. El paquete viaja de nodo a nodo pasando por Central.
4. El destino recrea la rama con los cambios sin confirmar.
5. Se copia la conversación, y el proveedor arranca de cero con los mensajes recientes hasta un tope de tokens.
6. El origen queda de solo lectura con un enlace a la sesión nueva.

### Desarrollo en pistas

El plan avanza en cuatro pistas que pueden ir en paralelo:
- **Pista local (L):** carpeta del workspace, asistente, slug, terminal en la raíz, clave de repo y ramas multi-repo. No necesita Central y mejora Crew aunque nadie configure una segunda máquina.
- **Pista Central (C):** identidad de nodo, registro, selector de máquina, índice y órdenes, copias, handoff, y comunicación y traslado de bots.
- **Pista vault (V):** mover las cuentas de los conectores al cambiar de Central. Usa el enlace del vault que ya existe y no depende del registro.
- **Pista agentes (A):** la herramienta de ícono. Es local y no depende de Central.

Todas agregan migraciones al mismo `migrate_all` secuencial (ver 4.0). El orden concreto está en 4.1.

### Glosario

- **Nodo:** un crewd que corre agentes en una máquina (el Mac, falcon-heavy, un VPS futuro). Tiene identidad propia (`node_id`) y es él quien abre la conexión hacia Central.
- **Central (hub):** el nodo designado en Settings como principal. Es el único escritor del registro y de los conectores, guarda copias, retransmite eventos y reenvía órdenes. También es un nodo y puede correr agentes (2.1).
- **Cliente:** lo que la persona usa para ver y mandar: la app de escritorio o la app móvil. Solo guarda caché. Un cliente edita el registro completo; un agente solo puede pedir cambios de reglas, descripción e ícono (2.2).
- **Workspace:** la unidad global de trabajo. Tiene id global, slug fijo, nombre, ícono, descripción, reglas y lista de repos. No pertenece a ningún nodo. Home es uno más.
- **Placement:** la presencia de un workspace en un nodo: su carpeta en disco y qué repos tiene clonados ahí. Un workspace tiene cero o más placements.
- **Máquina:** el término de UI para un nodo. Se usa igual en Settings (la página que hoy se llama "Environments") y en el selector del composer.
  - El término "entorno" (máquina más rama) de la versión anterior **se elimina de la UI**: el composer tiene un selector de máquina y otro de worktree, separados.
  - En el código, `RemoteEnv` (`crates/crew-protocol/src/lib.rs:243`) sigue siendo el nombre interno de la conexión a una máquina.
- **Handoff:** mover una sesión en curso a otra máquina con su código sin confirmar y su conversación. Es explícito, lo confirma la persona y lo ejecuta la UI. Un agente puede proponerlo, pero no ejecutarlo.

---

## 2. Modelo de datos

Toda migración nueva entra en `migrate_all` de `crates/crew-core/src/store.rs:205` como un bloque `if current < N`. La última hoy es `current < 64` (`store.rs:722`), que es la de L1.

### 2.1 Identidad del nodo y tipos de token (fase C1)

Hoy no existe identidad de máquina, salvo el `id` de la fila en `vault_machines`, que solo conoce el vault (`crates/crew-core/src/connectors/machines.rs`, MIGRATION_V47 y V48).

- **`node_id`:** un UUID que se genera una vez y se guarda en `app_state` con la clave `node:id`. **Ya existe desde L1** (`NODE_KEY` y `node_id` en `crates/crew-core/src/placement.rs`; otro agente está editando ese archivo, así que se cita por nombre); C1 lo reutiliza y no crea otro.
  - Si se copia la carpeta de datos a otra máquina, Central ve el mismo `node_id` con dos tokens distintos y le pide al segundo que regenere el suyo.
- **`Hello`** (`crates/crew-protocol/src/lib.rs:103`): suma `node: Option<String>` y `caps: Vec<String>`, con `#[serde(default)]`.
  - Ningún struct del protocolo usa `deny_unknown_fields`, así que un cliente viejo ignora los campos nuevos.
- **`MachineInfo`** (`lib.rs:112`): suma `node_id`.
- **`vault_machines`** pasa a ser la tabla de miembros de Central. Columnas nuevas:
  - `kind` (`node` o `device`);
  - `node_id UNIQUE`;
  - `version`;
  - `caps` (JSON);
  - `acked_seq`;
  - `last_seen`, con el reloj de Central.

**Permisos por tipo de token** (cierra el hueco 1 en lo técnico; el nivel de confianza en Central queda pendiente del usuario, P3):

| Puede | token `node` | token `device` |
|---|---|---|
| Publicar sus propias sesiones, transcript, placements y cartas | sí, solo con su `node_id` | no |
| Recibir órdenes y responderlas | sí | no |
| Leer el registro y la configuración de conectores | sí | sí |
| Editar el registro completo: nombre, crear, borrar, unir | **no** | sí |
| Agregar o quitar un repo que la persona agregó o quitó en esa máquina (2.2) | sí | sí |
| Pedir un cambio de reglas, descripción o ícono en nombre de un agente (2.2) | sí, solo en workspaces donde tiene placement | no hace falta: edita directo |
| Aprobar o rechazar un pedido pendiente de un agente | **no** | sí |
| Mandar órdenes a nodos: crear sesión, enviar, interrumpir | **no** | sí |
| Escribir una carta a una sesión de otro nodo (fase C9a) | sí, con la regla de autonomía de hoy | no |
| Leer copias de conversaciones | las suyas, para reconciliar | sí |
| Leer una sesión de otro nodo cuando un agente usa `read_session` (C9a) | sí, solo en workspaces donde tiene placement; Central se la pide a su máquina | no hace falta |

**Qué garantía queda y cuál se pierde.** La versión anterior decía que un nodo nunca reescribe reglas. El usuario decidió lo contrario: un agente de cualquier máquina gestiona el workspace, y con autonomía total sin confirmación, igual que hoy en local.
- **Queda:** un nodo no puede crear, borrar ni unir workspaces, ni mandar órdenes a otros nodos, ni aprobar sus propios pedidos.
- **Se pierde:** Central no puede comprobar que una sesión tiene autonomía total; se lo dice el nodo. Un nodo comprometido puede entonces cambiar reglas, descripción e ícono de los workspaces donde tiene placement, y esas reglas llegan a las demás máquinas.
- **Lo que lo acota:** el alcance es solo esos tres campos, cada cambio queda en un historial con máquina y sesión, y se deshace con un clic (2.2).

**Central también es nodo (D12).** Central no se conecta a sí mismo por socket.
- Su `node_id` se registra en `vault_machines` con `kind = 'node'` y sin token (`token_hash` nulo, que no puede autenticar).
- Su bandeja de salida (2.5) se vacía con una llamada directa dentro del proceso: la misma función que atiende `central_push` de un socket, sin red de por medio.
- Actualizar Central reinicia su crewd, que es lo que pasa hoy al actualizar cualquier daemon, así que interrumpe los agentes que corren en ella. Settings lo advierte antes de actualizar ("También se detienen las sesiones que corren en esta máquina").

### 2.2 Registro de workspaces en Central (fase C2)

```sql
central_workspaces (
  id          TEXT PRIMARY KEY,      -- id global
  slug        TEXT NOT NULL UNIQUE,  -- fijo desde la creación
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  icon        TEXT,
  icon_asset  TEXT REFERENCES central_assets(sha256),
  home        INTEGER NOT NULL DEFAULT 0,
  rev         INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
)
central_workspace_rules (workspace_id, id, text, position, created_at)  -- forma de workspace_rules (rules.rs:43)
central_repos (
  workspace_id TEXT REFERENCES central_workspaces(id) ON DELETE CASCADE,
  key          TEXT NOT NULL,        -- clave canónica (2.4)
  url          TEXT NOT NULL,
  name         TEXT NOT NULL,        -- carpeta en la raíz del workspace
  local_only   TEXT,                 -- node_id si no tiene remoto
  position     INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, key)
)
central_assets (sha256 TEXT PRIMARY KEY, mime TEXT, bytes BLOB, created_at)  -- tope 2MB, como MAX_UPLOAD hoy
central_placements (workspace_id, node_id, root TEXT, repos TEXT, updated_at, PRIMARY KEY (workspace_id, node_id))
central_workspaces_merged (old_id TEXT PRIMARY KEY, new_id TEXT, at INTEGER)
central_proposals (            -- pedidos de agentes que esperan a la persona
  id           TEXT PRIMARY KEY,   -- lo genera el nodo; reenviar no duplica
  workspace_id TEXT NOT NULL REFERENCES central_workspaces(id) ON DELETE CASCADE,
  node_id      TEXT NOT NULL,
  session_id   TEXT NOT NULL,
  change       TEXT NOT NULL,      -- JSON: qué campo y qué valor
  state        TEXT NOT NULL,      -- 'pending' | 'applied' | 'rejected'
  created_at   INTEGER NOT NULL,
  decided_at   INTEGER
)
central_registry_log (         -- historial de cambios hechos por agentes
  id           INTEGER PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES central_workspaces(id) ON DELETE CASCADE,
  node_id      TEXT NOT NULL,
  session_id   TEXT NOT NULL,
  change       TEXT NOT NULL,
  before       TEXT NOT NULL,      -- el valor anterior, para deshacer
  at           INTEGER NOT NULL
)
```

**Home.** Es un workspace más del registro, con `home = 1` (decidido, P5).
- Hay **un solo Home** para todas las máquinas. La Home de cada máquina es un placement de ese workspace, y se une sola al registrarse el nodo (no pasa por "Unir").
- Sus reglas y su descripción valen solo para Home. No hay reglas "globales" que bajen a los otros workspaces.
- No muestra sesiones de otros workspaces. Las suyas se ven con la insignia de cada máquina, como en cualquier otro.
- Hoy el cliente esconde la Home de las otras máquinas (`listAllWorkspaces`, `src/lib/client/registry.ts:462`). Ese filtro se quita en C2, porque ya no hay una Home por máquina que esconder.
- Se comporta igual que cualquier otro workspace. Es el que Crew trae por defecto (decidido, P12).

**Los repos de un workspace.** La lista es una para todas las máquinas; los archivos son de cada una, y el código viaja por git. Crew no hace fetch ni pull. Está en `crates/crew-core/src/central_repos.rs`.
- **Agregar** un repo en cualquier máquina lo agrega a la lista, y cada máquina donde está el workspace lo clona sola. Una carpeta sin dirección se queda en su máquina, y las demás la muestran como de esa.
- **Quitar** un repo en cualquier máquina lo quita en todas. Los archivos quedan en el disco, los enlaces se van y una copia en curso se detiene. También se puede quitar desde aquí una carpeta que solo tiene otra máquina.
- **Lo quitado queda anotado** (`central_repos_gone`). Lo que una máquina dice que tiene solo suma a la lista; si no se había enterado de que algo se quitó, no lo trae de vuelta, y lo suelta al enterarse. Agregarlo de nuevo a mano sí lo trae.
- **Con Central apagado** agregar y quitar funcionan: valen al instante en esa máquina y esperan en `central_repo_changes` a que Central los oiga. De dos cambios sobre el mismo repo vale el más nuevo.
- **Lo que falta traer** está en `central_to_bring`, que es de cada máquina y sobrevive a un reinicio y a que Central se mude. Se trae de a una copia por vez (`crates/crewd/src/central/bring.rs`), y una máquina que estaba apagada se pone al día al volver. Solo entra lo de los workspaces que la persona puso en esa máquina (2.11); los repos que llegan por unir dos workspaces esperan a que la persona los elija.
- **La máquina que era Central** vuelve como cualquiera que estuvo apagada: se pone al día, no trae de vuelta lo que se quitó, y lo que agregó o quitó sin que la nueva se enterara vale igual. Una recién unida sí trae a la lista lo que tenía, aunque se hubiera quitado, pero ninguna otra lo copia sola.
- **Una copia que falla** se muestra con su motivo y no se reintenta sola. Una que cortó un reinicio sí sigue.

**Íconos.** Hoy el ícono subido es un archivo en el nodo: `icon_upload` en `workspace_icon.rs:107-111`, escrito por `upload` (línea 158) y `upload_file` (línea 189). Con este cambio pasa a `central_assets`, y cada nodo lo baja por hash.

**Cambios que pide un agente.** Hoy un agente cambia la descripción y las reglas con dos herramientas (`update_workspace_description` y `workspace_rules`, `crates/crew-core/src/tools.rs:639` y `:652`). Las dos pasan por `confirmations::ask` (`crates/crew-core/src/confirmations.rs:278`): con autonomía total el cambio se aplica al instante y no hay tarjeta (`:280`); si no, queda una tarjeta esperando a la persona. La fase A1 suma una tercera herramienta para el ícono.

Con Central, eso mismo funciona desde cualquier máquina:
1. El nodo manda `central_propose {id, session_id, workspace, change, auto}`. `auto` es verdadero si la sesión tiene autonomía total (`Caller::full_autonomy`, `crates/crew-core/src/caller.rs:178`).
2. Central comprueba que el nodo tiene placement en ese workspace y que `change` es de reglas, descripción o ícono. Cualquier otra cosa recibe `forbidden`.
3. **Con `auto`:** Central aplica el cambio, sube `rev`, lo anota en `central_registry_log` y replica. El agente recibe el resultado en la misma llamada.
4. **Sin `auto`:** Central guarda el pedido en `central_proposals` y avisa a los clientes. La tarjeta aparece en la sesión, en cualquier dispositivo. Al aprobarla, el **cliente** manda `central_proposal_decide` con su token de dispositivo; un nodo no puede aprobar.
5. El nodo de la sesión recibe el resultado y lo muestra al agente como hoy.

Detalles:
- **Ids de reglas.** Los genera Central y las réplicas los conservan, así que "editar la regla w14" significa lo mismo en todas las máquinas.
- **Dos agentes a la vez.** Central aplica en orden de llegada. Editar o quitar una regla que ya no existe devuelve un error que lo dice, y el agente vuelve a leer.
- **Central apagado.** La herramienta devuelve un error claro ("Central no está disponible; el cambio no se hizo"). No se guarda para después: coherente con D5.
- **Sin Central configurado.** Todo sigue local, como hoy.
- **Deshacer.** Los ajustes del workspace muestran los cambios hechos por agentes (quién, desde qué máquina, cuándo) con "Deshacer", que vuelve a `before`.
- **Ícono.** Una imagen subida viaja dentro del pedido, en base64, igual que hoy va de la ventana al daemon (`IconUpload` en `WorkspaceIconSet`, `crates/crew-protocol/src/lib.rs:685`), con el tope de 2 MB de hoy (`MAX_UPLOAD`, `crates/crew-core/src/workspace_icon.rs:102`). No depende del transporte de blobs de C7.
- **Ícono tomado del repo.** "Auto" y "archivo del repo" dependen de un clon. El nodo que hace el pedido lee la imagen de su clon y manda los bytes, así las máquinas sin ese repo muestran el mismo ícono.

### 2.3 Placement en el nodo (fases L1 y C2)

La tabla `workspaces` del nodo (MIGRATION_V1, `store.rs:6-33`; struct en `crates/crew-core/src/workspace.rs:12`) **pasa a ser el placement**. Todo lo listado en 2.8 cuelga de `workspaces.id`, así que cambiar ese id es el riesgo más caro del plan, y este diseño lo evita.

Columnas nuevas:
- **L1:**
  - `slug TEXT NOT NULL`;
  - `root TEXT`.
- **C2:**
  - `global_id TEXT`: NULL sin Central y UNIQUE cuando no es NULL;
  - `rev INTEGER NOT NULL DEFAULT 0`.

**Regla de ids (D3).** Hacia clientes y hacia Central siempre viaja el id **global**, y el nodo traduce en su borde. En concreto:
- **`proto_session`** (`proto_session` en `crates/crewd/src/lib.rs`) emite `workspace_id = global_id` (si es nulo, el local);
- **RPCs `workspace_*`:** traducen en ambos sentidos (de `workspace_list` a `workspace_reorder` en `dispatch`, `lib.rs:1917-2063`);
- **`connector_bindings.scope_id`** (`crates/crew-core/src/connectors/mod.rs:61`) se guarda en Central con id global. El nodo lo traduce al aplicar el snapshot.

"Unir" no cambia ids locales: solo apunta el `global_id` del placement al workspace que queda.

```sql
placement_repos (
  workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
  key          TEXT NOT NULL,     -- clave canónica del remoto principal
  also         TEXT NOT NULL DEFAULT '[]',  -- claves de los demás remotos (fork y upstream)
  path         TEXT NOT NULL,
  origin       TEXT NOT NULL,     -- 'cloned' | 'linked' | 'local'
  state        TEXT NOT NULL,     -- 'ready' | 'cloning' | 'no-access' | 'missing'
  checked_at   INTEGER,
  PRIMARY KEY (workspace_id, key)
)
```

**La carpeta del workspace.** Lo que se ve en ella es de la persona; lo de Crew va en `.crew/`:

```
<root>/
  <repo>/          clonado, o un enlace a la carpeta vinculada
  .crew/
    worktrees/     las ramas
    bots/          la carpeta de cada bot
    screenshots/
    library/
```

- Cada carpeta de `.crew/` se crea cuando se usa por primera vez. Al crear el workspace solo están la raíz y los repos.
- `.crew` está reservado: un repo con ese nombre queda como `.crew-2`.
- El explorador, las menciones con @ y la búsqueda no muestran `.crew/` desde la raíz. Una sesión que trabaja en un worktree de ahí ve sus archivos como siempre.

Ramas multi-repo (fase L2):

```sql
branches (
  id TEXT PRIMARY KEY, workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,          -- nombre que ve la persona
  path TEXT NOT NULL,          -- <root>/.crew/worktrees/<slug(name)>
  created_at INTEGER NOT NULL, UNIQUE (workspace_id, name)
)
branch_repos (
  branch_id  TEXT REFERENCES branches(id) ON DELETE CASCADE,
  key        TEXT NOT NULL,
  git_branch TEXT NOT NULL,    -- la rama git en ese repo; normalmente = name (hueco 6)
  path       TEXT NOT NULL,    -- worktree de ese repo
  adopted    INTEGER NOT NULL DEFAULT 0,  -- 1 si es un worktree viejo reutilizado (D4)
  PRIMARY KEY (branch_id, key)
)
```

`sessions.worktree` sigue siendo una ruta (protocolo `Session`, `crates/crew-protocol/src/lib.rs:1154`). Para una rama multi-repo apunta a la carpeta de la rama, que contiene un subdirectorio por repo.

**Rama ya abierta en otro worktree (D4).** Git no deja tener la misma rama en dos worktrees. Si un repo ya tiene la rama abierta, por ejemplo en `<work>/worktrees/<repo>/<rama>` (lo que hoy crea `worktree::add_in`, `crates/crew-core/src/worktree.rs:187`), `add_group` no la vuelve a crear: registra ese worktree en `branch_repos` con `adopted = 1` y crea un enlace simbólico dentro de la carpeta de la rama. El selector muestra las dos clases: ramas nuevas (carpeta del workspace) y worktrees anteriores.

### 2.4 Clave canónica de repo (fase L1)

Se porta `canonicalRepositoryPath` y `parseGitRemoteRepository` de `reference/another app/packages/shared/src/git.ts:140` y `:153` a un módulo nuevo, `crates/crew-core/src/repo_key.rs`.
- Las formas `git@host:owner/repo.git`, `ssh://...` y `https://...` dan la misma clave `host/owner/repo`.
- Un repo sin remoto recibe la clave `local:<node_id>:<uuid>` y aparece como "solo en esta máquina".

**Remoto distinto por máquina (hueco 16).** Puede pasar que una máquina tenga `origin` apuntando a un fork y otra a upstream.
- Por eso `placement_repos.also` guarda las claves de **todos** los remotos.
- La sugerencia de Unir aparece si cualquier clave coincide.
- "Unir con..." también se puede hacer siempre a mano desde los ajustes del workspace.

### 2.5 Sesiones, bandeja de salida y correo entre nodos (fases C4, C7 y C9a)

Columnas nuevas en `sessions`:
- `handoff_from` y `handoff_to`: ids que pueden ser de otro nodo, así que no son FK;
- `frozen`.

El protocolo `Session` gana `node`, `frozen`, `handoff_from` y `handoff_to`. `SessionCreate` (`lib.rs:507`) gana `node`, porque `workspaceId` ya no alcanza para enrutar (`src/lib/client/route.ts`).

**Bandeja de salida** (corrige el hueco 3):

```sql
node_outbox (
  kind     TEXT NOT NULL,      -- 'session' | 'transcript' | 'placement' | 'bot' | 'file'
  key      TEXT NOT NULL,
  from_pos INTEGER,
  seq      INTEGER NOT NULL UNIQUE,  -- de un contador en app_state, en la misma transacción
  at       INTEGER NOT NULL,
  PRIMARY KEY (kind, key)
)
```

- Una fila no lleva el dato, solo indica qué cambió y desde dónde. Al enviar, el nodo lee el estado actual.
- **Cada vez que algo se vuelve a ensuciar, su `seq` sube.** Si una sesión cambia mientras su lote anterior va en camino, el ack de ese lote (`seq <= acked`) no la borra, porque su `seq` nuevo es mayor.
- Al fusionar dos cambios en la misma fila, `from_pos` queda en el mínimo de ambos.

**Live (hueco 2).** La bandeja es lo durable, no lo inmediato. Lo inmediato va aparte, por la retransmisión en vivo (3.2).

**Correo (construido en C9a, migración 70).** `mailbox.from_session` es FK a `sessions(id)`, y quien escribe desde otra máquina no tiene fila aquí. La tabla no se reconstruyó: ganó dos columnas, `from_remote` (la sesión que escribe) y `from_machine` (el nombre de su máquina). La carta conserva su id en todo el camino, y ese id evita que una reentrega la duplique.

Las cartas no usan `node_outbox`. Tienen su propia tabla `outbox` en la máquina que escribe, porque ahí la fila sí lleva el dato: es la verdad hasta el resultado final.

Desde C7, una carta dirigida a una sesión con `handoff_to` se reenvía a la sesión nueva (hueco 7).

**Agentes y bots de máquinas distintas (fase C9a).** Hoy un agente solo ve a los de su máquina: `find_peer` y `list_peers` leen `session::list` del store local (`crates/crew-core/src/session_tools.rs:423` y `:449`). Con Central (construido):
- **Central pregunta a las máquinas.** Por la conexión que cada máquina ya tiene abierta, manda el evento `central-ask` y recibe `central_answer`. Solo pregunta a las que anuncian `agents-v1`. Por eso C9a no necesita el índice de C4 ni las copias de C6.
- **`list_peers`** suma las sesiones y bots del mismo workspace en otras máquinas. Central les pregunta a todas a la vez, con 3 segundos de plazo, y guarda la última respuesta de cada una (`central_agents`) para mostrar las de una máquina apagada, marcadas como tales.
- **`send_message`** a una sesión de otra máquina se guarda en `outbox`, pasa por Central (`central_letters`) y llega al destino. El agente espera hasta 5 segundos el resultado; si la máquina está apagada, recibe que el mensaje espera, y se entrega cuando vuelve. Un rechazo tardío le llega como aviso, una sola vez. A los 30 días sin entregarse, termina con un aviso.
- **`read_session`** de una sesión de otra máquina se la pide a esa máquina. Si está apagada, responde que se podrá leer cuando esté encendida. C6 podrá cambiar eso.
- **Regla de autonomía.** Una sesión no puede escribirle a otra con más autonomía que ella. Entre máquinas la aplica **el nodo destino** al recibir la carta, con la autonomía del remitente que viene con ella.
- **Qué no entra.** `delegate`, `stop_session` e `interrupt_session` siguen siendo de la misma máquina: un agente no crea ni detiene sesiones en otra (sección 6).

### 2.6 Lo que guarda Central de las sesiones (fases C4 a C7)

```sql
central_sessions (id PRIMARY KEY, node_id, workspace_id /* global */, payload, len, digest, updated_at)
central_messages (session_id, pos, payload, PRIMARY KEY (session_id, pos))
central_files (node_id, path, sha256, size, mime, expires_at, PRIMARY KEY (node_id, path))  -- adjuntos (hueco 14)
central_orders (id PRIMARY KEY, node_id, method, params, state, created_at, answered_at, answer)
central_letters (seq PRIMARY KEY, id UNIQUE, from_node, to_node, to_session, workspace_id, letter, at, outcome, tries, next_at)  -- existe (C9a)
central_agents (node_id, workspace_id, agents, at, PRIMARY KEY (node_id, workspace_id))  -- existe (C9a)
central_handoffs (id, session_id, from_node, to_node, new_session, state, bundles, created_at, updated_at, error)
central_blobs (id PRIMARY KEY, sha256, size, path, expires_at)
```

**Transcript.** `messages` no es solo de agregar filas:
- la fila es `(session_id, pos)`;
- la cola se reescribe en cada flush (`crates/crew-core/src/messages.rs:256`);
- y existe un borrado de las posiciones `pos > n` (`messages.rs:277`).

El nodo envía las filas desde `from_pos` y el largo actual; Central hace upsert y borra las posiciones `pos >= len`. `digest` es un hash del largo y de la última fila, y se usa para reconciliar (3.4).

**Adjuntos (hueco 14), aceptado con ajuste.** Lo que la persona pega o sube se guarda en `<data>/tmp/uploads` del nodo y se borra a los 7 días (`crates/crew-core/src/paths.rs:85-88`, `TMP_KEEP`). El propio código dice que un chat que lo muestra después "lo encuentra borrado".
- Central copia en `central_files` los adjuntos que el transcript referencia, con el **mismo** plazo de 7 días y el mismo tope de tamaño que las subidas, y los sirve por HTTP.
- Pasado ese plazo, un adjunto se ve roto tanto en la máquina como en la copia, igual que hoy.

### 2.7 Migración de lo existente

**Workspaces (L1).**
- `slug = slug(name)`, usando la función de `crates/crew-core/src/bot_folder.rs:119`, y `-2` si hay colisión.
- **Todo workspace trabaja en su raíz (`path = root`).** Antes de L1, `path` era la carpeta que la persona eligió, normalmente su propio repo (por ejemplo `~/Developer/crew`). Esa carpeta no sirve de raíz: `.crew/` y los demás repos quedarían dentro del repo de la persona.
  - La raíz nueva es `<work>/workspaces/<slug>/`. En la mayoría de los casos esa carpeta ya existe, porque es la que hoy usan las carpetas de bots y las capturas (`bot_folder::workspace_root`, `bot_folder.rs:72`).
  - No se mueve ni se copia nada.
  - La carpeta anterior queda como **repo vinculado**:
    - si es un repo git, una fila de `placement_repos` con `origin = 'linked'` (`'local'` si no tiene remoto) y todas las claves de sus remotos;
    - si no es un repo, `origin = 'folder'` con la clave `folder:<node_id>:<uuid>`.
  - En `<root>/<nombre>` se crea un enlace simbólico a esa carpeta, de modo que el agente la ve desde la raíz.
  - `path` cambia a `root` al arrancar crewd (`placement::start_in_own_folders`), y solo después de comprobar que la carpeta y el enlace están. Si algo falla, el workspace queda como estaba y se reintenta en el arranque siguiente. Cada máquina hace lo suyo.
- **Home** conserva su carpeta como raíz. Esa carpeta la crea Crew (`workspace.rs:50-56`), no es un repo de la persona.
- **Carpeta de las sesiones existentes.** Hoy una sesión sin worktree trabaja en `workspaces.path` (`session::cwd`, `crates/crew-core/src/session.rs:406-413`). Si ese valor cambiara, la sesión retomaría en otra carpeta y el proveedor no encontraría su conversación, porque Claude guarda las sesiones por carpeta.
  - L1 agrega `sessions.cwd`, que se fija al crear la sesión.
  - La migración la llena con el `path` actual en las sesiones que ya existen.
  - `session::cwd` pasa a usar, en orden: el worktree, `sessions.cwd` y la raíz.
  - Las sesiones nuevas sin rama arrancan en la raíz.
- **Las ramas nuevas** se crean en `<root>/.crew/worktrees/<repo>/<rama>`, nunca dentro del repo vinculado. Git las registra en el `.git` del repo original, porque son worktrees suyos.

**Registro en Central (C2).** Al unirse, cada workspace se registra con `global_id = id`. Los ids ya son UUID.

**Duplicados.** Cuando dos workspaces de nodos distintos comparten una clave, Central sugiere "Unir".
- Unir pide elegir nombre, ícono y descripción, y junta las reglas sin duplicar texto.
- `central_workspaces_merged` responde a los ids viejos.

**Worktrees en `<work>/worktrees/<repo>/<rama>`.** Se quedan donde están (D4) y se pueden adoptar en una rama nueva.

**Carpetas de bots.**
- `bots.folder` guarda la ruta, así que no se mueve nada.
- `bot_folder::workspace_root` (`bot_folder.rs:72`) hoy calcula la ruta desde el **nombre**, y por eso un renombre manda los bots nuevos a otra carpeta. Pasa a usar el slug.
- Lo mismo vale para `browser_tools::screenshots` (`browser_tools.rs:975`).

**Home.** Decidido (P5): es un workspace más. En C2, la Home de cada máquina se registra como placement del único workspace Home (2.2). No se mueve ninguna carpeta ni sesión.

**Workspaces creados antes de L1 sobre una carpeta de la persona.** Decidido el 20 de diciembre: trabajan en `~/Crew/workspaces`. Cambiado el 22 de diciembre: la carpeta original se **vincula**, no se clona ni se copia. Reemplaza lo decidido antes.
- Terminales, sesiones nuevas y rutinas arrancan en la raíz. Las sesiones que ya existen siguen en la carpeta donde empezaron (`sessions.cwd`). Un bot también, mientras dure su conversación con el proveedor: pasa a la raíz en el próximo corte natural (inactividad, cambio de modelo), o enseguida si esa carpeta ya no existe (`bot_episode_start`).
- Los procesos guardados siguen corriendo donde corrían (`process::pin_cwds` si la carpeta no es un repo). Si la carpeta de su repo no está, no corren en otra: dan un error (`workspace::base_folder`).
- La carpeta vinculada se revisa cada vez que se lee el workspace (`placement::look_again`): si falta queda `missing`, y al volver funciona sin reiniciar. Si estaba ausente al migrar, se sabe qué es cuando vuelve. Si cambia el `origin`, su clave se actualiza al arrancar.
- Si la carpeta original contiene la del workspace (`overlap` con `holds`, por ejemplo `/home/ubuntu`), no hay enlace, porque haría un ciclo. A los agentes se les dice por su ruta y los ajustes lo explican.
- **"Link a folder"** hace lo mismo con una carpeta nueva, en un workspace nuevo o existente. Sacarla, o borrar el workspace, quita solo el enlace.
- Las carpetas que ya se habían copiado (`origin = 'imported'`) quedan como copias y siguen funcionando.
- El vínculo existe solo en su máquina. Otra máquina clona el repo desde su remoto; si no tiene remoto, trabaja sin él.
- A los agentes se les dice con qué trabaja el workspace en dos líneas, solo como información (`prompts::folders_text`): `Linked repositories and folders: crew, api, datasets.` y, si hay carpetas que solo tiene otra máquina, `On other machines, which you can't open: notes, designs.` Los nombres son los que `ls` muestra en la raíz. No dicen si algo se está copiando ni si una máquina está apagada, así que una sesión solo recibe un aviso cuando la lista cambia.
- Una terminal en una máquina donde el workspace todavía no tiene carpeta la prepara primero (`workspace_prepare`). Si no se puede, dice el motivo en la terminal.

**Máquina recordada.** `remote:last` (`LAST_MACHINE`, `src/lib/remoteUi.ts:3`) se borra en C3: la reemplaza la preferencia por workspace de 2.10.

**Raíz de disco.** Decidida (P1): `~/Crew/workspaces`.
- `paths.rs` separa la carpeta de datos (`~/.crew`) de la de trabajo. En la app instalada, `layout.json` dice `workDir: ~/.crew` y `homeFolder: ~/Crew`.
- La carpeta de workspaces (`paths::workspaces()`) es `workspacesDir` de `layout.json` si lo trae; si no, `<homeFolder>/workspaces` cuando el lanzador nombró la carpeta de Home (la app instalada y las máquinas unidas por SSH: `~/Crew/workspaces`); si no, `<work>/workspaces`. Un build de desarrollo (`~/.crew-dev`) y un sandbox de e2e quedan dentro de su propia carpeta.
- En un servidor arrancado con `crewd serve` sin `layout.json` ni `--data-dir`, crewd usa `~/Crew/workspaces` (`crates/crewd/src/main.rs`, `layout`). Se cambia escribiendo `workspacesDir` en el `layout.json` de su carpeta de datos.
- Las carpetas de bots anteriores a L1 están en `<work>/workspaces/<nombre>/bots/` (en la app instalada, `~/.crew/workspaces/`, no `~/Crew`). Como `bots.folder` guarda la ruta, se quedan ahí. Las capturas viejas de `browser_tools` que estaban junto a ellas también se quedan, pero las nuevas van a `<root>/.crew/screenshots`.

**De `repos/` a la raíz.** Los builds de desarrollo entre el 20 y el 22 de diciembre tenían `repos/`, `worktrees/`, `scratch/` y `bots/` en la raíz. Ninguna versión publicada los tuvo. Al arrancar crewd (`placement::lay_out`, `crates/crew-core/src/placement/flat.rs`):
- Los enlaces se rehacen en la raíz y los viejos se quitan, salvo que una sesión o un proceso use esa ruta.
- Un clon pasa a la raíz con un `rename`, solo si nada se refiere a él: ni una sesión, ni un proceso, ni una pestaña guardada, ni otro workspace, ni un worktree de git. Si algo lo usa, queda donde está con un enlace en la raíz, y se intenta de nuevo en el próximo arranque.
- Las carpetas viejas se borran solo vacías. Lo que tenga contenido queda, y las rutas guardadas siguen sirviendo.
- Solo se miran los workspaces que existían en el primer arranque con este cambio: uno posterior puede tener su propia carpeta `repos/`.

**Fixture de migración.** Va en el repo como `crates/crew-core/tests/fixtures/pre-central.sql`. Es un volcado saneado del esquema V63 (el anterior a L1) con:
- dos workspaces de igual nombre;
- un workspace sin remoto;
- un bot con carpeta;
- una sesión con worktree viejo.

Las pruebas de migración de L1 y C2 lo cargan.

### 2.8 Inventario de lo que cuelga de `workspaces.id` (hueco 10)

| Qué | Dónde | Cómo se trata |
|---|---|---|
| `sessions` | FK, `store.rs:16` | queda local, por id local |
| `bots` | FK, `store.rs:834` | queda local en el nodo hogar |
| `workspace_rules` | FK, `rules.rs:45` | se replica desde Central (2.2) |
| `workspace_accounts` | FK, `agent_accounts.rs:76` | **queda por nodo**: es qué cuenta de proveedor usa ese workspace en esa máquina. El probe de handoff lo revisa (3.5). |
| `processes` (procesos guardados) | FK, `crates/crew-core/src/process/mod.rs:32` | queda por nodo: un comando que corre en una máquina |
| `connector_bindings` | `scope_id` sin FK, `connectors/mod.rs:61` | en Central con id global, traducido por el nodo. Un workspace creado desde el teléfono nace con los mismos valores por defecto que uno creado en el escritorio, porque los bindings viven en Central. |
| `app_state` `tabs:{id}`, `worktree:{id}`, `draft:start:{id}`, `home_workspace_id`, workspace activo | `workspace.rs`, `delete` | queda local |
| Permisos de navegador | en memoria, `crates/crew-core/src/browser_access.rs:79` | queda local |

### 2.9 Borrado (hueco 11, parte técnica)

- **Borrar un workspace en una máquina (L1):** se quita de Crew y se conserva la raíz en disco (fase L1).
- **Quitar un repo con ramas abiertas:** se rechaza, y la UI lista las ramas que lo usan.
- **Borrar una sesión:** el nodo publica la baja en la bandeja (`kind = 'session'` con estado borrado), y Central borra su índice, su copia y sus adjuntos.
- **Dar de baja un nodo muerto:** se hace desde Settings.
  - Revoca el token, igual que hoy `revoke`.
  - Marca sus sesiones en Central como "de una máquina dada de baja" y **no** borra sus copias (coincide con el advisor en D8: nunca purgar la copia de un nodo que no aparece).
  - Borrarlas es una acción aparte y explícita.
- **Borrar un workspace con nodos apagados:** pendiente del usuario (P8).

### 2.10 Dónde corre una sesión: máquina, worktree y modelo (fases L2 y C3)

El composer tiene tres selectores separados. Ninguno se pregunta al crear el workspace; en qué máquinas está es otra cosa (2.11).

| Selector | Qué lista | Qué se recuerda | Dónde se guarda |
|---|---|---|---|
| Modelo | los proveedores y modelos de la máquina elegida | el último usado, global, como hoy (`lastAgentsSetting`, `src/lib/providers.ts:708`) | sin cambio |
| Worktree | las ramas del workspace **en la máquina elegida** | el último por workspace y por máquina | en esa máquina, como hoy (`worktree:{id}` en `app_state`) |
| Máquina | todas las máquinas, con su estado | la última **por workspace** | en el dispositivo, clave `start:{workspace}` |

**Por qué la máquina se recuerda por workspace y no global.** La máquina válida depende del workspace: "crew" puede estar preparado en la Mac y en el servidor, y "blog" solo en la Mac. Un recuerdo global mandaría "blog" al servidor, donde no está. Y se guarda en el dispositivo porque la preferencia es de quien mira: el teléfono y el escritorio pueden querer máquinas distintas.

**Estados de una máquina en el selector:**

| Estado | Qué muestra | Qué pasa al elegirla |
|---|---|---|
| Encendida, con el workspace preparado | nombre | se usa |
| Encendida, sin el workspace | aparte, bajo "Not on these machines", con "Set up" | elegirla lo pone en esa máquina (2.11): crea la carpeta y clona los repos |
| Encendida, le falta un repo o no tiene acceso | "Falta <repo>" | se puede usar; el aviso explica qué falta y cómo arreglarlo |
| Apagada | "Apagada", con hace cuánto | no se puede elegir |
| Necesita actualizarse | "Actualiza Crew en <máquina>" | no se puede elegir |

**Reglas de preselección:**
1. La máquina recordada para ese workspace, si está encendida.
2. Si está apagada: esta máquina (en el móvil, Central). El selector muestra el cambio ("falcon-heavy está apagada") y **el recuerdo no se pisa**: solo cambia cuando la persona elige a mano.
3. Sin recuerdo: esta máquina si tiene el workspace; si no, la primera encendida que lo tenga; si ninguna, esta máquina, con "Set up" en el lugar del composer.

**Al cambiar de máquina** en el composer:
- el selector de worktree se vuelve a cargar con las ramas de esa máquina y su último worktree;
- el modelo se conserva si esa máquina lo tiene; si no, pasa al modelo por defecto de esa máquina y el selector lo marca;
- el texto escrito no se pierde.

**En una sesión que ya existe** la máquina no se cambia con el selector: se muestra fija, con su estado. Moverla es un handoff (C7).

**Con una sola máquina** el selector de máquina no se muestra. No hay nada que elegir y es ruido.

**Qué reemplaza en el código de hoy:**
- `MachinePalette` (`src/App.tsx:734`), que pregunta "dónde vive el workspace" al crearlo, pierde ese paso.
- El dato de máquina de solo lectura de la pantalla de inicio (`src/surfaces/WorkspaceStart.tsx:283-284`) y `RemoteSegment` (`src/surfaces/chat/ComposerParts.tsx:390`) pasan a ser el selector.
- `WorktreeSegment` (`ComposerParts.tsx:402`) y `WorktreeFact` (`src/surfaces/chat/panePlace.tsx:55`) siguen, leyendo de la máquina elegida.

### 2.11 En qué máquinas está un workspace

Lo decide la persona, nunca Crew. Todas las máquinas ven el nombre, el ícono y las reglas de cada workspace; la carpeta, los repos y las sesiones solo están donde alguien lo puso. Está en `crates/crew-core/src/central_machines.rs`.

```sql
central_machines (
  workspace_id TEXT REFERENCES central_workspaces(id) ON DELETE CASCADE,
  node_id      TEXT,
  is_on        INTEGER NOT NULL,
  at           INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, node_id)
)
```

- **Al crear**, el selector "Machines" trae solo esta máquina elegida; las demás se marcan en su menú, y la que no se puede elegir dice por qué. Una carpeta de esta máquina obliga a que quede marcada.
- **Después**, los ajustes del workspace listan las máquinas donde está, con "Add machine" y "Remove"; también se agrega con "Set up" al elegir dónde empieza una sesión.
- **De dos decisiones vale la más nueva.** Central puede decirlo de cualquier máquina, y cada máquina de sí misma. Una apagada lo cumple al volver.
- **Sin decisión escrita** manda la carpeta: si el workspace la tiene en esa máquina, está ahí. Así siguen igual los workspaces de antes.
- **Quitarlo de una máquina** detiene lo que corre ahí y deja de recibir cambios. No borra archivos: la carpeta queda, y es la misma si el workspace vuelve. Los chats se leen, y se continúan cuando vuelve.
- **Siempre está en al menos una máquina.** Home está en todas.
- **Nada lo prepara en silencio:** crear una sesión, agregar un repo o recibir una carta donde no está se rechaza.

---

## 3. Protocolo

### 3.1 Conexiones y autenticación

1. **Nodo → Central.** Usa el patrón del vault:
   - `Link` conecta y manda `{"auth": token}`, y reconecta con una espera de 1s a 30s.
   - Central lo atiende en `handle_socket` (`lib.rs:1295`) por `peer_of` y `serve_peer` (`crates/crewd/src/vault.rs:323` y `:346`).
   - `peer_call` (`vault.rs:430`) hoy solo acepta `vault_config`, `vault_call` y `vault_tools_refresh`; desde ahora acepta los métodos `central_*` que su tipo de token permite (2.1). Para no chocar entre fases, `peer_call` gana **una sola línea** que delega todo método `central_*` al módulo `central`.
2. **Cliente → Central.**
   - Usa un token `device`, que se emite al emparejar.
   - Central atiende un subconjunto del protocolo normal del daemon, reutilizando `dispatch` (`lib.rs:1868`).
3. **Cliente → nodo directo.** Es lo de hoy, y queda como respaldo.

**Dónde escucha Central (hueco 15, aceptado).**
- Hoy `listen` hace `bind` de cualquier dirección que reciba (`crates/crewd/src/vault.rs:242`) y no tiene TLS.
- Se agrega una validación: Central solo escucha en loopback o en una dirección de tailnet (100.64.0.0/10 o fd7a:115c:a1e0::/48). Cualquier otra se rechaza con un texto que explica por qué.
- Exponer Central en una IP pública con TLS queda fuera de este plan.

**Límites (hueco 15, aceptado con corrección).**
- Hoy el límite **no** es por cliente: es por máquina. `RateLimit` (600 por minuto) e `InFlight` (32) usan `machine.id` como clave (`vault.rs:457`, `vault.rs:461`, `vault.rs:503`).
- El problema que señala el advisor existe igual: un nodo mete todo su tráfico en un solo socket.
- Se separan presupuestos por máquina y por clase:
  - las llamadas a conectores mantienen 600 por minuto y 32 en vuelo;
  - `central_push` y las respuestas a órdenes van limitadas por bytes por segundo y no por llamada;
  - los eventos en vivo no cuentan contra ningún límite de llamadas.

### 3.2 Mensajes

**Del nodo a Central:**

| Método | Fase | Qué hace |
|---|---|---|
| `central_register {node, version, caps, info, acked, summary}` | C1 (`summary` desde C4) | `summary` es la lista `(session_id, len, digest)`; ver 3.4 |
| `central_placements {items}` | C2 | |
| `central_propose {id, session_id, workspace, change, auto}` | C2 | Un agente pide cambiar reglas, descripción o ícono (2.2). Responde `applied`, `pending` o un error. |
| `central_push {seq, items}` | C4 | Lote de la bandeja. Central lo aplica en una transacción y responde `{acked}`. |
| `central_live {session_id, event, payload}` | C4 | Retransmisión en vivo (hueco 2) |
| `central_agents`, `central_read` | C9a | La lista de agentes del workspace en todas las máquinas, y la lectura de uno, para `list_peers` y `read_session` |
| `central_letter`, `central_letters {ids}` | C9a | Entrega una carta a Central; pregunta cómo van las que siguen pendientes |
| `central_answer {ask, ok \| error}` | C9a | La respuesta a un `central-ask` |
| `central_blob_put/get` | C7 | Por HTTP (3.6) |

`central_registry_edit` **no existe**: un nodo no edita el registro a su antojo. Lo único que puede hacer es `central_propose`, que Central limita a tres campos y a los workspaces donde ese nodo tiene placement (2.1 y 2.2). El resto del registro solo se edita desde un cliente.

**Del cliente a Central, además del protocolo normal:**

| Método | Fase | Qué hace |
|---|---|---|
| `central_proposal_decide {id, approve}` | C2 | Aprueba o rechaza el pedido de un agente. Solo con token `device`. |
| `central_registry_undo {log_id}` | C2 | Deshace un cambio hecho por un agente |

**De Central al nodo:**

| Mensaje | Fase | Qué hace |
|---|---|---|
| `vault-config` | existe | Igual que hoy |
| evento `central-registry {rev}` | C2 | El nodo pide `central_registry {since_rev}` y aplica |
| `central_watch {sessions}` | C4 | Qué sesiones tienen a alguien mirando en un cliente de Central |
| `central_order {id, method, params}` | C4 | Órdenes de un cliente: `session_create`, `turn_start`, `turn_stop`, `turn_send_now`, `turn_respond`, `turn_answer`, `session_restart`, `transcript_tail`, `worktree_*`, `repo_*` |
| evento `central-proposal {id, state}` | C2 | El resultado de un pedido que esperaba a la persona, para el nodo de esa sesión |
| evento `central-ask {ask, method, params}` | C9a | Una pregunta: `agents_list`, `agents_read` o `agents_deliver` (entrega una carta). Solo a máquinas con `agents-v1`. |
| evento `central-letter` | C9a | Cómo va una carta que salió de ese nodo |
| `central_handoff {step}` | C7 | Un paso del handoff |

**Retransmisión en vivo (hueco 2, aceptado).** Hoy el daemon emite a sus ventanas, entre otros:
- `transcript-apply`, con `seq` por sesión (`lib.rs:424`);
- `session-status`, `needs-input`, `user-asked`, `session-updated` y `mailbox-changed`.

En el nodo, el `Link` se suscribe al `Hub` interno igual que una ventana. Para las sesiones de `central_watch`, manda cada uno de esos eventos como `central_live`; para las demás, solo los de estado (`session-status`, `needs-input`, `user-asked`). Central los reparte a sus clientes y **no los guarda**.

Si un cliente se pierde un evento, que es lo que pasa hoy en una reconexión, pide `transcript_tail`, como ya hace. Con esto el teléfono ve el turno en curso y las preguntas sin esperar la bandeja.

`turn_start` reutiliza `send_nonces` (`messages.rs:64-98`) con el id de la orden como nonce. Si Central no sabe si una orden llegó, pregunta `central_order_status {id}` al reconectar.

### 3.3 Cliente ↔ Central, y qué ruta usa el escritorio

**Lo que responde Central.** Central contesta en su nombre:
- `workspace_*`;
- `session_list` (`lib.rs:2079`), uniendo `central_sessions`;
- `transcript_tail` (`lib.rs:2943`) y `messages_search` desde la copia cuando el nodo está apagado.

El resto se reenvía como orden. Si el nodo está apagado, responde con el error tipado `node_offline {node, last_seen}`. Además emite el evento nuevo `node-status`.

**Una sola ruta de datos por nodo (D14, aceptado con un ajuste).**
- **La máquina propia:** siempre directo.
- **Otra máquina:** sus listas, eventos y órdenes llegan por Central si el escritorio está conectado a Central. Si no lo está, llegan directo, como hoy. **Nunca por las dos rutas a la vez**: el registro del cliente marca, por nodo, cuál es su fuente actual.
- **El ajuste:** la terminal (PTY), `GET /fs` (`crates/crewd/src/http.rs:1-3`) y el navegador de otra máquina siguen yendo directo cuando hay conexión directa. No son fuentes de estado, sino canales interactivos y pesados, así que no generan dos versiones de nada. Pasarlos por Central solo agregaría latencia. Si no hay conexión directa, no están disponibles.

**Unión en el cliente.** El cliente no es fuente de verdad, pero junta datos por dos caminos: lo que llega directo y lo que llega por Central. Ambos usan una sola función de unión por id global, que hoy es `listAllWorkspaces`, en `src/lib/client/registry.ts:452`.

### 3.4 Orden de eventos, reconexión y reconciliación

- **Sin reloj de pared entre máquinas.** El orden lo dan el `seq` del nodo y el `rev` de Central. Los timestamps que llegan de un nodo solo se muestran. `last_seen` y `updated_at` usan el reloj de Central.
- **Reconexión normal.** El nodo reenvía las filas de la bandeja con `seq > acked_seq`.
- **Reconciliación por resumen (hueco 3, segunda parte).**
  - En cada `central_register`, el nodo manda `summary`: `(session_id, len, digest)` de cada sesión suya.
  - Central lo compara con `central_sessions`. Por cada sesión que falta o difiere, responde `resync [session_id]`, y el nodo la vuelve a ensuciar desde `pos = 0`.
  - Esto cubre tres casos:
    - Central restaurado de un respaldo, cuando el nodo ya borró lo que estaba confirmado;
    - la carga inicial al unirse;
    - y cualquier divergencia que no se haya detectado.
  - Al revés, una sesión que Central tiene y que el nodo ya no reporta queda marcada como "no reportada", pero **nunca se purga su copia** por reconciliación: el nodo pudo haber perdido datos o haberse restaurado. La copia solo se purga con una baja explícita que llega por la bandeja (2.9).
- **Desconexión larga.** La bandeja fusionada tiene como mucho una fila por sesión. Al volver, el nodo envía en lotes acotados (propuesta: 256 filas o 1MB).
- **Con Central apagado (D5).** Se puede trabajar, crear sesiones y **clonar o preparar un repo que ya está en el registro**, porque eso es dato del nodo. No se puede editar el registro.

### 3.5 Handoff

Es una máquina de estados en `central_handoffs`, que solo avanza y donde cada paso es idempotente por `handoff_id`.

1. **`requested`.**
   - Solo se aceptan sesiones de usuario sin subagentes activos (`parent_id` y `launched_by` del protocolo `Session`, `crates/crew-protocol/src/lib.rs:1154`) que no sean la sesión de un bot (hueco 7).
   - Las sesiones de bot se mueven con el bot (C9b).
2. **`probed`.**
   - **El origen** informa, por repo:
     - rama, HEAD y cambios;
     - si hay un merge o rebase a medias, y en ese caso el handoff **se rechaza** con el motivo (D6);
     - los candidatos de archivos ignorados, filtrando `node_modules`, `target`, `dist`, `build`, `.next` y `.venv`, y marcando `.env*` (D9).
   - **El destino** informa (huecos 4 y 9):
     - por repo, qué commits tiene de esa rama y de su base (`git rev-parse` de la rama local, de la de seguimiento remoto y del HEAD por defecto, si existen);
     - si el CLI del proveedor de la sesión está instalado;
     - si `workspace_accounts` tiene una cuenta para ese proveedor;
     - si el modelo está disponible.
   - Lo que falta se muestra antes de confirmar.
3. **`frozen`.**
   - El origen interrumpe el turno (`turn_stop`) y marca `frozen`.
   - **Vacía su bandeja para esa sesión y espera el ack con el `len` final** (hueco 8). Desde aquí la copia de Central está al día.
4. **`packed`.**
   - Por repo, el origen hace un commit temporal con un índice temporal, sin mover la rama.
   - Guarda ese commit en `refs/crew/handoff/<id>/origin` como **ref de seguridad** (hueco 5).
   - Crea un bundle excluyendo los commits que el destino dijo tener (`^<commit>`). Si el destino no tiene nada, el bundle es completo y la UI muestra el tamaño antes de seguir (hueco 4).
   - Sube los bundles y los ignorados elegidos.
5. **`delivered`.** El destino:
   - hace fetch del bundle a `refs/crew/handoff/<id>`;
   - crea la rama. Si en **cualquier** repo la rama local divergió, en ese repo usa `<rama>-handoff` y lo registra en `branch_repos.git_branch`, de modo que la rama sigue siendo una sola para la persona (hueco 6);
   - aplica el árbol sin confirmar: lo modificado queda modificado y **los archivos nuevos quedan sin rastrear** (D6);
   - copia los ignorados elegidos.
   - Central **borra los blobs** en cuanto el destino confirma (D9), y la UI lo dice.
6. **`restored`.** El destino crea la sesión con `handoff_from`, copia los bloques desde Central y arma el primer pedido al proveedor (D7):
   - el primer mensaje de la persona va siempre;
   - después, los mensajes recientes literales hasta 16k tokens;
   - cada resultado de herramienta se reduce a una línea.
   - El agente puede leer lo demás con `read_session` sobre su propia sesión, porque los bloques copiados están en ella. `read_session` ya es una herramienta que el agente conoce (`crates/crew-core/src/mailbox.rs:1622`).
7. **`switched`.** El origen marca `handoff_to` y queda de solo lectura. Las cartas a esa sesión se reenvían a la nueva.
   - Si se limpia o no el worktree del origen está pendiente del usuario (P10). Mientras tanto, la ref de seguridad queda.

**Fallos y vuelta atrás.**
- Si falla antes de `switched`, el origen se descongela y el destino borra lo que creó.
- **La ida y vuelta** es otro handoff: A pasa a B y luego B a A. En la vuelta, el destino A tiene la rama y la ref de seguridad. Si A no limpió su worktree, el paso 5 encuentra cambios locales y crea `<rama>-handoff` en vez de pisarlos. Hay una prueba específica para esto en C7.

**Handoff de emergencia (fase C8).** Se usa cuando el origen está apagado:
- usa la copia de Central y la rama tal como esté en el remoto;
- antes de confirmar, la UI dice qué se pierde;
- el origen recibe `handoff_to` cuando vuelve.

### 3.6 Transporte de blobs (D11)

Usa el mismo puerto HTTP que ya sirve `GET /fs` (`crates/crewd/src/http.rs:1-3`):
- `PUT` y `GET` en `/central/blob/<id>`, con `Bearer`, y el token se revalida;
- el contenido va en streaming a disco y se verifica con sha256;
- `Range` permite reanudar.

Los adjuntos de 2.6 se sirven por la misma vía, en `/central/file`.

### 3.7 Compatibilidad entre versiones

- `PROTOCOL` sigue en 1 (`lib.rs:98`; el chequeo está en `src/lib/client/registry.ts:380`).
- Las capacidades viajan en `caps`: `central-v1`, `registry-v1`, `branches-v1`, `sessions-v1`, `live-v1`, `orders-v1`, `transcripts-v1`, `handoff-v1` y `bots-v1`. Central solo usa con un nodo lo que ese nodo anuncia.
- Se actualiza Central primero.
- Si Central recibe una fila de un `kind` que no conoce, responde `unknown_kind` y el nodo la conserva. Es la regla de `reference/another app/docs/design/relay-layer.md:280`.
- Un nodo sin capacidad aparece con "Actualiza Crew en <máquina>". El escritorio ya actualiza los crewd remotos (`electron/remote-updates-plan.ts`).

### 3.8 Respaldo de Central y traspaso del rol (hueco 12, aceptado; fase C2b)

Hay datos que solo viven en Central:
- los workspaces sin placement;
- los grants;
- los hashes de tokens de miembros y dispositivos;
- las copias de nodos dados de baja;
- las cartas en tránsito.

La afirmación anterior de que "ningún dato vive solo en Central" era falsa y se elimina.

- **Respaldo.**
  - `central_backup` escribe un archivo SQLite (`VACUUM INTO`) con las tablas `central_*`, `vault_machines` y la configuración de conectores.
  - Se ejecuta a pedido desde Settings y automáticamente una vez al día, con 7 copias rotativas.
  - Los grants del vault en una máquina servidor viven en `<data>/vault.json` (`crates/crew-core/src/connectors/vault.rs:14-18`), así que el respaldo incluye ese archivo, con los mismos permisos 0600.
- **Traspaso del rol** a otra máquina. Hay dos caminos, según si la Central anterior responde:
  - **La anterior está encendida (lo normal):** se usa la mudanza de 3.9. Mueve las cuentas de los conectores y, desde C2b, también las tablas `central_*` y `vault_machines`. No hace falta respaldo.
  - **La anterior se perdió:** se restaura el respaldo en la máquina nueva.
    - Las cuentas de conectores del respaldo pueden haber vencido: si la Central anterior renovó un token después del respaldo, el del respaldo ya no sirve y esa cuenta pide iniciar sesión otra vez. La UI lo dice por cuenta.
  - En los dos casos:
    1. El escritorio, con conexión directa a cada nodo, reapunta su `vault-link.json` a la dirección nueva con el mismo token. Los hashes viajan con la mudanza o el respaldo, así que los tokens siguen siendo válidos.
    2. Al reconectar, la reconciliación por resumen (3.4) recupera lo que faltara.
    3. Los dispositivos emparejados necesitan la dirección nueva: se vuelve a escanear el QR.

### 3.9 Cambiar de Central sin cerrar las cuentas de los conectores (fase V1)

**Qué pasa hoy.** Cambiar el vault cierra todas las cuentas, a propósito. El encabezado de `crates/crewd/src/vault.rs:18-21` lo dice: el cambio "no mueve ningún token"; la máquina nueva recibe solo la configuración, y la anterior devuelve sus permisos a cada servicio y los borra.
- En la ventana: `changeVault` (`src/surfaces/settings/integrations/vault.ts:213-258`) llama `vault_start` en la nueva y `vault_retire` con `revoke: true` en la anterior.
- En el daemon: `start_empty` deja cada cuenta en "inicia sesión otra vez" y `retire_grants` revoca y borra (`crates/crew-core/src/connectors/flow.rs:379` y `:398-414`).

**Esto ya existió y se quitó.** El commit `90eca6fc` movía las cuentas selladas de una máquina a otra. El commit `cbeaa86f` (2 de noviembre de 2026) lo sacó con el argumento "los tokens de inicio de sesión nunca cruzan máquinas", y dejó una prueba que afirma que ningún método entrega una cuenta a otra máquina (`crates/crewd/src/lib.rs:4778-4779`, "No method hands a grant to another machine"). El pedido del usuario revierte esa decisión, y conviene decirlo con todas las letras: **los tokens vuelven a cruzar máquinas**, una sola vez, sellados, y solo al cambiar de Central.

**Por qué mover y no copiar.** Varios servicios rotan el token de renovación: cada vez que se usa, el anterior deja de valer. Si dos máquinas tuvieran la misma cuenta, la primera que renueve dejaría a la otra con un token muerto. Por eso el código dice que "solo el vault renueva: un token rotativo tiene un solo dueño" (`crates/crew-core/src/connectors/vault.rs`). La mudanza respeta esa regla: en ningún momento hay dos máquinas usando la misma cuenta.

**La mudanza, paso a paso.** La dirige la ventana, que es la que tiene conexión con las dos máquinas. Las cuentas van **de la anterior a la nueva directamente**, selladas; la ventana solo pasa mensajes que no puede abrir.

1. **`vault_move_open`** en la nueva. Genera un par de claves para esta mudanza, que vale una sola vez y por dos minutos, y devuelve la pública junto con la lista de cuentas que ya tiene. Esas no se piden: gana la de la nueva.
2. **`vault_move_seal {key}`** en la anterior.
   - Deja de atender llamadas a conectores: responde "Central se está mudando; intenta en un momento". Es el mismo aviso que tenía la mudanza anterior.
   - Espera a que terminen las llamadas en curso, con un tope de 30 segundos.
   - Toma el candado de renovación de cada cuenta (`refresh_lock`, `flow.rs:474`), para que ninguna renovación ocurra a mitad de camino.
   - Sella las cuentas y la configuración con la clave pública y devuelve el paquete. Las cuentas **siguen** guardadas en la anterior, marcadas "en mudanza".
3. **`vault_move_land {bundle}`** en la nueva. Abre el paquete, guarda las cuentas, las lee de vuelta para comprobar que quedaron, y responde con un recibo (hash del contenido).
4. **`vault_move_done {receipt}`** en la anterior. Comprueba el recibo y recién entonces borra sus cuentas, **sin revocarlas** (`retire_grants(false)`). Revocar en el servicio cerraría también la sesión de la nueva: Google, por ejemplo, revoca el acceso de la cuenta entera.
5. La ventana reapunta los miembros a la nueva, como hoy.

**Si algo falla:**

| Falla en | Estado | Qué se hace |
|---|---|---|
| paso 1 o 2 | la nueva no tiene nada | la anterior se descongela sola y sigue siendo Central. No se perdió nada. |
| paso 3, y la nueva responde que no guardó | igual | la ventana manda `vault_move_abort` a la anterior, que se descongela. |
| paso 3, y la nueva no responde | no se sabe si guardó | la anterior **se queda congelada**. No retoma sola, porque si la nueva sí guardó habría dos dueños. La ventana pregunta a la nueva hasta saber, y Settings muestra "Mudanza sin terminar" con "Reintentar". |
| paso 4 | la nueva tiene las cuentas y funciona | la anterior borra las suyas la próxima vez que la ventana la alcance. Mientras tanto sigue congelada y no renueva nada. |

La regla que sostiene todo: **una vez que la anterior entregó el paquete, nunca vuelve a usar esas cuentas por su cuenta.** Solo sale de ese estado con un `done` (borra) o con un `abort` que la ventana manda después de confirmar con la nueva que no guardó nada.

**Si la Central anterior está apagada.** La persona puede cambiar igual (decidido, P11). El diálogo muestra un aviso pequeño, sin un paso extra de confirmación: "Tus conectores quedan en pausa hasta que <máquina> vuelva a encenderse."
- La nueva arranca como hoy, con la configuración y sin cuentas. Cada cuenta muestra "En pausa: esperando a <máquina>" en vez de "Inicia sesión otra vez".
- **Cuando la anterior vuelve,** la ventana hace la mudanza diferida (hoy ese mismo momento ya existe: `ensureMembers` retira a una Central reemplazada cuando reaparece, `vault.ts:167`):
  - las cuentas que en la nueva siguen en pausa se mueven con los pasos 1 a 4;
  - las cuentas en las que la persona ya inició sesión de nuevo **no se pisan**: la anterior borra la suya sin revocar.
- **Mientras la anterior estuvo apagada no renovó nada,** así que sus tokens de renovación siguen valiendo al volver, salvo que el servicio los venza por tiempo sin uso. En ese caso esa cuenta pide iniciar sesión.
- **Si la anterior no vuelve nunca,** la persona inicia sesión otra vez o restaura un respaldo (3.8). "Olvidar <máquina>" en Settings cierra la espera.

**Quién puede recibir las cuentas.** La máquina anterior no comprueba de quién es la clave a la que sella: confía en la ventana, que la trae.
- No es un hueco para otras máquinas: su conexión no puede llamar a ningún `vault_move_*` (`VaultHost::peer_call`, con prueba). Solo sirve el token del usuario.
- Comprobar la clave contra la lista de máquinas no agregaría protección. Con ese mismo token se puede dar de alta una máquina (`vault_mint`) o abrir una terminal en la anterior.
- **Cuándo cambia esto:** al haber tokens de dispositivo más limitados que el de la ventana (C5). Esos no deben poder llamar a `vault_move_*`.

**Qué no cambia:** las cuentas de los proveedores de IA (Claude, Codex y los demás) no pasan por aquí. Siguen siendo de cada máquina (sección 6).

---

## 4. Fases

### 4.0 Reglas comunes

- **Una fase, un PR mergeable.** Cada fase se mergea por separado y no cambia nada para quien no configura Central.
- **La suite existente pasa en todas las fases**, con y sin Central configurado. Es criterio de aceptación de cada una.
- **Migraciones.** `migrate_all` es secuencial. Cada PR toma el número siguiente **al momento del merge**, no al empezar, y quien mergea segundo renumera. Un PR de migración no se mergea sin haberse rebasado sobre el último master.
- **Pruebas de integración.** Siguen el modelo de los tests del vault con dos daemons (`crates/crewd/src/lib.rs`, en el módulo de tests) y usan los proveedores falsos que ya existen ahí (`fake-claude-*`, por ejemplo en `lib.rs:5289` y `lib.rs:5995`).
- **`crates/crewd/src/lib.rs` es el punto de choque.** Casi todas las fases tocan `dispatch` (`lib.rs:1868`). Regla: los RPC nuevos de una fase viven en el módulo de esa fase (`central/registry.rs`, `central/moving.rs`, y así) y `dispatch` gana **una sola línea** por fase que delega por prefijo. Lo mismo vale para `peer_call` en `vault.rs`. Las pruebas de integración nuevas van en un archivo de tests del módulo, no al final de `lib.rs`.
- **Tono.** Todo texto nuevo de la UI habla de máquinas, workspaces y cuentas, no de nodos, placements ni tokens. Esos son nombres de este documento y del código.

### Dependencias

```
L1 ─┬─> L2 ──────────────────────────────────┐
    └─> C2                                   v
C1 ─┬─> C2 ─┬─> C9a (agentes entre máquinas) │
    │       ├─> C3 (selector de máquina)     C7 ─┬─> C8
    │       ├─> C2b (respaldo; usa V1)       ^   └─> C9b (mover bots)
    │       └─> C4 ─┬─> C5 (móvil)           |
    │               └─> C6 ──────────────────┘
    └─> C1b (Central en Settings; después de V1)
V1 (mudanza del vault): no depende de nada
A1 (herramienta de ícono): no depende de nada; C2 la conecta a Central
F0 antes de C4
```

### 4.1 Orden de implementación

**Paso 0: cerrar L1.** Está implementada y sin commit, y toca 72 archivos, entre ellos `store.rs` (migración V64), `workspace.rs`, los RPC de workspace de `lib.rs` y `App.tsx`. Nada más puede empezar encima sin chocar. Se cierra con sus tres ajustes (vincular carpetas en vez de copiarlas, llevar los workspaces externos a su propia raíz, Home como workspace normal) y se hace commit.

**Paso 1: tres frentes en paralelo.** No comparten archivos, salvo una línea cada uno en `dispatch`:

| Frente | Qué toca | Qué no toca |
|---|---|---|
| **C1** (primer PR, ver abajo) | `crew-protocol/src/lib.rs` (`Hello`, `MachineInfo`), `connectors/machines.rs`, `store.rs` (una migración), módulo nuevo `crates/crewd/src/central/`, una línea en `peer_call` | la UI, `flow.rs`, `tools.rs` |
| **V1** (mudanza del vault) | `connectors/flow.rs`, `connectors/vault.rs`, `connectors/seal.rs` (vuelve), módulo nuevo `crates/crewd/src/central/moving.rs`, `integrations/vault.ts`, `vault-dialog.tsx`, `src/lib/api.ts` | `store.rs`, `machines.rs`, el protocolo de `Hello` |
| **A1** (herramienta de ícono) | `crew-core/src/tools.rs`, `confirmations.rs`, `workspace_icon.rs`, la tarjeta de confirmación en `src/` | `crewd`, el vault |

L2 (ramas multi-repo) puede ser un cuarto frente si hay manos: toca `worktree.rs`, `session.rs` y el composer, y no se cruza con los otros tres.

**Paso 2, en serie sobre `lib.rs`:**
1. **C1b:** Central en Settings (mover y renombrar la UI del vault). Va después de V1 porque las dos tocan `vault.ts` y `vault-dialog.tsx`.
2. **C2.1:** registro, réplica, ids en el borde, Home única, crear sin máquina y rail sin "desconectado".
3. **C2.2:** Unir, íconos en Central, pedidos de agentes (conecta A1) e historial con deshacer.
4. **C3:** "Preparar aquí" y el selector de máquina en el composer.

**Paso 3:** F0 (se puede escribir en paralelo con el paso 2, porque es solo un arnés de pruebas), y después C4 y C6. C9a se adelantó: solo necesitaba C2 y ya está construida. Con ella queda cumplido "agentes y bots de cualquier máquina se comunican".

**Paso 4:** C7, C8, C9b, C5 y C2b, en ese orden salvo que el móvil se adelante (P4).

**Alcance exacto del primer PR (C1).** Solo daemon y protocolo. No cambia nada visible.
- Entra:
  - `Hello.node` y `Hello.caps`; `MachineInfo.node_id`. Se reutiliza `placement::node_id`.
  - Una migración sobre `vault_machines`: `kind`, `node_id UNIQUE`, `version`, `caps`, `acked_seq`, `last_seen`.
  - `central_register` en `crates/crewd/src/central/mod.rs`, con la línea de delegación en `peer_call`.
  - Central registrado como nodo de sí mismo (D12).
  - El evento `node-status`.
  - La validación de la dirección de escucha (loopback o tailnet).
  - El conflicto de `node_id` copiado.
- No entra: registro de workspaces, cambios de UI, renombre a "Central" en Settings, QR, mover `vault.rs` de lugar.
- Listo cuando: las pruebas de C1 pasan, las del vault pasan sin cambios, y un crewd viejo sin `node` en `Hello` sigue conectando.

### Fase F0: prototipo de riesgo (solo pruebas)

**Alcance.** Un arnés con tres crewd en un proceso (Central, A y B). Cada uno tiene su carpeta de datos y un `now()` inyectable, y el arnés puede cortar la red de cualquiera.

**Escenarios:**
1. **Desconexión larga.**
   - B pasa 3 días simulados sin Central y genera 5.000 eventos de transcript, con reescrituras de cola y truncados.
   - Incluye una sesión que se vuelve a ensuciar mientras su lote va en camino.
   - Incluye que Central se restaure desde un respaldo anterior.
2. **Relojes.** B va 2 días adelantado y A 6 horas atrasado.
3. **Versiones.** B anuncia solo `central-v1`.
4. **Turno completo desde un cliente conectado solo a Central.** El turno corre en B con `fake-claude-approval-tool`. El cliente ve los `transcript-apply` en vivo, responde la aprobación y ve el final.
5. **Dos espacios de id, de punta a punta.** A y B tienen placements unidos con ids locales distintos. Un cliente crea una sesión desde Central en el placement de B, la ve en `session_list` con el id global y la abre.
6. **Calidad de continuación (manual).** Un script arma el primer pedido de un handoff (D7) desde 5 transcripts reales. Una persona juzga si el agente puede seguir. El resultado queda escrito en el PR.
7. **UI fuera de Electron**, solo si P4 (móvil) se decide web. El bundle web carga contra Central en un navegador y lista sesiones.

**Archivos:**
- `crates/crewd/src/central/sim.rs` (`#[cfg(test)]`);
- un esqueleto de `node_outbox`;
- `central_live` mínimo.

**Aceptación.**
- Escenario 1: tras reconectar, la copia de cada sesión de B coincide fila por fila con `messages` de B. La bandeja nunca tiene más de una fila por sesión.
- Escenario 2: el estado final de Central es **idéntico** con y sin desfase de relojes (se compara un volcado de las tablas `central_*` sin columnas de tiempo).
- Escenario 3: B no recibe `central_order` y el cliente recibe `node_outdated`.
- Escenarios 4 y 5 pasan.
- Escenario 6 tiene su informe escrito.

### Fase L1: carpeta del workspace y asistente (pista local)

**Estado: implementada, sin commit, con tres ajustes** (los dos primeros, cambiados el 22 de diciembre):
- **Vincular carpeta** en vez de importar: la carpeta elegida queda donde está, con un enlace en `<root>/<nombre>`. No se copia nada.
- **Los workspaces que ya existían** sobre una carpeta externa trabajan en su raíz desde el próximo arranque, con la carpeta original vinculada (2.7).
- **Home** es un workspace normal.

L1 ya dejó hechos `node_id` (en `placement.rs`) y los RPC de repos (`workspace_repo_inspect`, `workspace_repo_add`, `workspace_repo_retry` y `github_search` en `lib.rs`), que C1 y C3 reutilizan.

**Alcance:**
- `slug`, `root` y `placement_repos`, con la clave de todos los remotos;
- el módulo `repo_key`;
- un asistente de nombre, ícono y repos (pegar URL y clonar en esta máquina, o vincular una carpeta);
- la raíz, con los repos en ella y lo de Crew en `.crew/`, que se crea al usarse (2.3);
- la terminal del workspace en la raíz;
- `bot_folder::workspace_root` y `browser_tools::screenshots` por slug;
- `sessions.cwd` y la migración de lo existente (2.7);
- **slug contra una carpeta que ya existe:** al crear un workspace, si `<work>/workspaces/<slug>` ya existe en disco y no es la raíz de ningún workspace (por ejemplo, la dejó un workspace borrado), se usa `<slug>-2`, `-3`, y así. Es el mismo patrón que ya usa `bot_folder` para las carpetas de bots (`bot_folder.rs:57-62`). Nunca se reutiliza ni se mezcla una carpeta ajena;
- **borrado local:** borrar un workspace quita la fila y sus datos en Crew (sesiones, reglas y bots), pero **conserva la raíz en disco**, como la opción (b) de P8.
  - Eso incluye los repos clonados, los worktrees con cambios sin confirmar y las carpetas de bots.
  - Cambia lo que se hace hoy: `workspace::delete` borra las carpetas de los bots y las capturas (`delete`, `workspace.rs:269`).
  - La confirmación dice dónde queda la carpeta y ofrece "Mostrar carpeta".
  - Los repos vinculados nunca se tocan, porque son carpetas de la persona.

No necesita Central y puede ir antes que C1.

**Archivos:**
- `crates/crew-core/src/workspace.rs`: `create` (línea 142), `create_new` (línea 151) y `rename` (línea 235);
- `store.rs`, `bot_folder.rs`, `browser_tools.rs` y `repo_key.rs`;
- `crates/crewd/src/lib.rs:1917-2063` (los RPC `workspace_*` de `dispatch`);
- `src/hooks/useWorkspaces.ts:62-73`;
- un asistente nuevo en `src/surfaces/`;
- `src/surfaces/WorkspacePanes.tsx:124-130`.

**UI:**
- Asistente de tres pasos.
- Los ajustes del workspace muestran sus repos con su estado.

**Pruebas:**
- Unitarias:
  - `repo_key` con al menos 12 formas de URL;
  - slug con colisión, contra otro workspace y contra una carpeta huérfana en disco;
  - borrar un workspace conserva su raíz y la carpeta vinculada;
  - migración sobre `pre-central.sql`.
- E2E: crear un workspace con un remoto `file://`, clonar y abrir la terminal en la raíz.

**Aceptación:**
- Sobre `pre-central.sql`, la migración:
  - no mueve archivos;
  - deja que todo `bots.folder` siga existiendo;
  - da slugs distintos a los dos workspaces de igual nombre;
  - no crea ni cambia nada dentro de la carpeta original de ningún workspace;
  - al arrancar crewd dos veces seguidas, la segunda no cambia nada.
- Una sesión existente sin worktree sigue resolviendo la misma carpeta que antes de migrar (`session::cwd`).
- Renombrar un workspace no cambia la carpeta del próximo bot (prueba unitaria).
- La suite pasa.

### Fase L2: ramas multi-repo y selector de worktree (pista local)

**Alcance:**
- `branches` y `branch_repos`, incluida la adopción de worktrees viejos;
- `worktree::add_group`, con todos los repos marcados por defecto;
- el selector de worktree del composer (`WorktreeSegment`, `src/surfaces/chat/ComposerParts.tsx:402`) lista ramas multi-repo y worktrees anteriores, y al crear una rama deja elegir los repos.

**Cambio respecto de la versión anterior:** ya no hay un selector único "Dónde corre". Worktree y máquina son dos selectores (2.10). L2 hace el de worktree; el de máquina es de C3. `RemoteSegment` y `SessionRemoteSegment` (`ComposerParts.tsx:390` y `:414`) no se tocan en esta fase.

**Archivos:**
- `crates/crew-core/src/worktree.rs`;
- `crates/crew-core/src/session.rs:457` (`create_in_worktree`);
- `lib.rs:2089` (`session_create`) y `lib.rs:2472` (`worktree_list`);
- `crates/crew-core/src/session_tools.rs:177`;
- `src/surfaces/WorkspaceStart.tsx:283`.

**Pruebas:**
- Unitarias: `add_group` con 3 repos, en tres casos: rama existente, rama solo en el remoto, y rama ya abierta en un worktree viejo, que se adopta.
- Integración: con un worktree adoptado (enlace simbólico dentro de la carpeta de la rama), un proveedor falso edita un archivo y hace `git commit` a través del enlace. El commit queda en la rama correcta del repo, y `git status` en el worktree real queda limpio.
- E2E: crear una rama con 2 de 3 repos; el agente arranca en la carpeta de la rama, y `ls` muestra solo esos dos y no crea nada dentro del repo vinculado de un workspace migrado.

**Aceptación:**
- El selector de worktree muestra ramas nuevas y worktrees anteriores, y crea una rama con los repos elegidos.
- Las sesiones con worktree viejo abren.
- La suite pasa.

### Fase A1: un agente cambia el ícono del workspace (pista agentes)

**Por qué.** Un agente ya cambia la descripción y las reglas (`tools.rs:639` y `:652`). El ícono solo se cambia desde la ventana (la función `workspace_icon_set` de `crates/crewd/src/lib.rs`, que `dispatch` llama en `:2229`). Falta la herramienta.

**Alcance:**
- Herramienta nueva `set_workspace_icon` en `crates/crew-core/src/tools.rs`, con las mismas cuatro opciones que la ventana (`IconChoice`, `crates/crew-protocol/src/lib.rs:626`):
  - `auto`: la mejor imagen del repo;
  - `repo` con `path`: un archivo de imagen del repo;
  - `upload` con `file`: una imagen que el agente tiene en disco, por ejemplo una que acaba de generar. La herramienta lee el archivo; el agente no manda bytes;
  - `initials`: sin imagen.
- Usa lo que ya existe: `workspace_icon::choose` y `upload` (`crates/crew-core/src/workspace_icon.rs:134` y `:158`), con sus validaciones (tipo de imagen y tope de 2 MB).
- Pasa por `confirmations::ask`, igual que reglas y descripción: `Proposal::WorkspaceIcon` nuevo (`Proposal`, `confirmations.rs:66`) y su `ConfirmKind`. Con autonomía total se aplica al instante; si no, la tarjeta **muestra la imagen propuesta** junto a la actual.
- La imagen propuesta se copia a la carpeta de datos al crear la tarjeta. Si el agente borra o cambia el archivo antes de que la persona apruebe, se aplica lo que la persona vio.
- Al aplicarse, la ventana refresca el ícono en el rail sin recargar.
- Solo cambia el ícono del workspace de la propia sesión.

No necesita Central. En C2.2 el mismo pedido viaja a Central (2.2).

**Archivos:**
- `crates/crew-core/src/tools.rs`, `confirmations.rs` y `workspace_icon.rs`;
- `crates/crew-core/src/prompts.rs`, si la lista de herramientas se describe ahí;
- la tarjeta de confirmación en `src/` (`src/hooks/useConfirmations.ts` y su componente).

**Pruebas:**
- Unitarias:
  - con autonomía total, el ícono cambia y no hay tarjeta;
  - sin autonomía total, queda una tarjeta; al aprobar cambia y al rechazar no;
  - un archivo que no es imagen, o de más de 2 MB, devuelve el error de hoy;
  - `repo` con una ruta fuera del workspace se rechaza;
  - el archivo cambia después de proponer y se aplica la imagen propuesta.
- E2E: un proveedor falso llama la herramienta, la persona aprueba y el rail muestra el ícono nuevo.

**Aceptación:**
- Las tres herramientas de workspace (descripción, reglas, ícono) se comportan igual frente a la autonomía.
- La suite pasa.

**Cercano, para avisar al usuario:** el nombre del workspace sigue sin herramienta. El pedido habla de "reglas, descripción, ícono", así que no entra; si se quiere, es el mismo patrón y un día más.

### Fase V1: cambiar de Central sin cerrar los conectores (pista vault)

Implementa 3.9. No depende del registro ni de C1: usa el enlace del vault que ya existe.

**Alcance:**
- Los cuatro pasos de la mudanza (`vault_move_open`, `vault_move_seal`, `vault_move_land`, `vault_move_done`) y `vault_move_abort`.
- El sellado vuelve (`crates/crew-core/src/connectors/seal.rs`, borrado en `cbeaa86f`; se recupera de `90eca6fc` y se revisa).
- El estado "en mudanza" de la Central anterior: no atiende llamadas, no renueva, y sobrevive a un reinicio del daemon (se guarda en disco, no en memoria).
- `changeVault` (`vault.ts:213`) usa la mudanza cuando la anterior responde.
- **Central anterior apagada:** la advertencia antes de confirmar, el estado "En pausa: esperando a <máquina>" por cuenta, y la mudanza diferida cuando vuelve (en `ensureMembers`, `vault.ts:150-185`).
- "Olvidar <máquina>" para dejar de esperar.
- `vault_retire` con `revoke: true` queda solo para "Quitar el vault y cerrar todas las cuentas", que es otra acción.
- Se actualiza el encabezado de `vault.rs:18-21`, que hoy dice lo contrario.

**Archivos:**
- `crates/crew-core/src/connectors/flow.rs` (sección "Changing the vault", `:370`), `connectors/vault.rs` y `seal.rs`;
- `crates/crewd/src/central/moving.rs` (nuevo), con una línea en `dispatch`;
- `src/surfaces/settings/integrations/vault.ts`, `vault-dialog.tsx` (`:108`) y `src/lib/api.ts` (`:604-608`).

**Pruebas:**
- Se **invierte** la prueba de `lib.rs:4778-4779`, que hoy afirma que ningún método entrega una cuenta a otra máquina. La que sigue (`vault_retire` con `revoke: true`, `lib.rs:4788`, deja las cuentas vencidas) queda para el camino de "quitar el vault".
- Integración, con dos daemons y un servicio OAuth falso que rota el token de renovación:
  - mudanza completa: la nueva llama al conector sin iniciar sesión, y la anterior ya no tiene cuentas;
  - **nunca dos dueños:** el servicio falso cuenta renovaciones por máquina; después del paso 2, la anterior no hace ninguna;
  - el servicio no recibe ninguna revocación;
  - una llamada a un conector durante la mudanza recibe el aviso de reintento y funciona después;
  - corte en el paso 3 sin respuesta: la anterior sigue congelada tras reiniciar su daemon; "Reintentar" termina la mudanza;
  - corte en el paso 3 con "no guardé": `abort` descongela a la anterior y sus cuentas funcionan;
  - corte en el paso 4: la nueva funciona; la anterior borra al reaparecer;
  - anterior apagada: las cuentas quedan en pausa; al volver se mueven; una cuenta en la que la persona ya inició sesión no se pisa;
  - un paquete sellado para otra clave, o usado dos veces, se rechaza.
- E2E: cambiar de Central en Settings con dos conectores activos; los dos siguen en "Conectado".

**Aceptación:**
- Con la anterior encendida, cambiar de Central no pide iniciar sesión en ningún conector.
- En ningún escenario de prueba dos máquinas renuevan la misma cuenta.
- Las cuentas nunca pasan en claro por la ventana ni quedan escritas en un log.
- La suite pasa.

### Fase C1: identidad de nodo

Es el primer PR de la pista Central. Su alcance exacto está en 4.1. No cambia nada visible.

**Alcance:**
- `node_id` y `caps` en `Hello` y `MachineInfo`, reutilizando el `node_id` de L1;
- `vault_machines.kind` y los demás campos nuevos (2.1);
- `central_register`;
- el evento `node-status`;
- Central registrado como nodo de sí mismo (D12);
- la validación de la dirección de escucha (tailnet o loopback);
- el conflicto de `node_id` cuando se copió la carpeta de datos.

El emparejamiento por QR **no** está en esta fase: pasa a C5.

**Archivos:**
- `crates/crewd/src/central/mod.rs` (nuevo). `vault.rs` **no se mueve** en esta fase: V1 lo edita en paralelo. Solo gana la línea que delega `central_*` en `peer_call` (`vault.rs:430`) y la validación en `listen` (`:242`);
- `crates/crew-core/src/connectors/machines.rs` y `store.rs` (una migración);
- `crates/crew-protocol/src/lib.rs` (`Hello`, `:103`; `MachineInfo`, `:112`).

**Pruebas:**
- Unitarias:
  - `Hello` con y sin campos nuevos;
  - conflicto de `node_id`;
  - rechazo de `0.0.0.0` y de una IP pública.
- Integración: dos daemons, uno de ellos Central. El nodo se registra y `last_seen` se mueve; al revocarlo, se corta.

**Aceptación:**
- Un nodo aparece `online` en menos de 5s y pasa a `false` al cortarle la red.
- Las pruebas del vault existentes pasan sin cambios.
- Un crewd sin `node` en `Hello` sigue conectando.

### Fase C1b: Central en Settings

Va después de V1, porque las dos tocan los mismos archivos de la ventana.

**Alcance:**
- la UI del vault pasa de Conectores a la página de máquinas de Settings (D1b), con el nombre **Central** (P2);
- la página "Environments" pasa a llamarse "Máquinas";
- cada máquina muestra su estado desde `node-status` (encendida, apagada hace cuánto, necesita actualizarse);
- el aviso al actualizar Central ("También se detienen las sesiones que corren en esta máquina");
- **quien ya tiene un vault no hace nada:** esa máquina pasa a ser Central sola.

**Archivos:**
- `src/surfaces/settings/pages.ts`, `EnvironmentsPage.tsx`, `integrations/vault.ts` y `vault-dialog.tsx`;
- `src/lib/api.ts` (`getVaultEnv`, `:552`).

**Pruebas:**
- E2E: designar Central en Settings y unir una segunda máquina; cambiar de Central (camino de V1) desde la página nueva.

**Aceptación:**
- En Settings, la máquina principal se llama Central en todos los textos.
- Un usuario con vault configurado ve su máquina como Central sin pasos extra.
- La suite pasa.

### Fase C2: registro global, crear sin máquina, Unir y pedidos de agentes

Son dos PR. C2.1 deja el registro funcionando; C2.2 suma lo que se apoya en él.

#### C2.1: registro, réplica y workspace sin máquina

**Alcance:**
- las tablas `central_workspaces`, `central_workspace_rules`, `central_repos`, `central_placements` y `central_workspaces_merged`;
- `global_id` y `rev`, y la regla de ids en el borde del nodo (D3);
- `connector_bindings` con id global;
- el evento `central-registry` y la réplica a cada nodo;
- la edición del registro desde clientes; con Central caído devuelve un error claro;
- **Home única** (2.2): la Home de cada nodo se une sola al workspace Home;
- **crear un workspace no pide máquina:**
  - el asistente de L1 pierde el paso previo de `MachinePalette` (`src/App.tsx:734`; `src/chrome/MachinePalette.tsx`);
  - con Central, crear escribe solo el registro. El workspace aparece en el rail de inmediato, en todas las máquinas y dispositivos, sin carpeta en ninguna;
  - hasta C3, un workspace así se prepara en esta máquina al abrir su primera sesión;
  - sin Central configurado, se crea en esta máquina como hace L1;
- **el workspace deja de mostrar "desconectado":**
  - se quita del rail el ícono en gris y la insignia de desenchufado (`src/chrome/WorkspaceRail.tsx:345-368`);
  - se quita `MachineBanner` ("X offline", `src/App.tsx:619`) de la vista del workspace;
  - el estado pasa a **cada sesión**: su fila muestra la insignia de máquina y, si esa máquina está apagada, "Apagada" con hace cuánto. Al abrirla, el composer explica por qué no se puede escribir;
  - un workspace cuyas máquinas están todas apagadas se abre igual: muestra sus sesiones con ese estado, y desde C6 se pueden leer.

**Archivos:**
- `crates/crewd/src/central/registry.rs`;
- `crates/crew-core/src/workspace.rs` y `placement.rs`;
- `proto_session` en `lib.rs` y `lib.rs:1917-2063` (los RPC `workspace_*`), con la traducción de ids;
- `src/lib/client/registry.ts:452` (`listAllWorkspaces`; se va el filtro de Home de `:462`);
- `src/chrome/WorkspaceRail.tsx`, `MachineBanner.tsx`, `MachinePalette.tsx` y `src/App.tsx`;
- `src/hooks/useWorkspaces.ts`.

**UI:**
- Un solo "crew" con insignias de máquina en sus sesiones.
- La sección "En estas máquinas" en los ajustes del workspace, con el estado de cada una.
- Nada en el rail depende de que una máquina esté encendida.

**Pruebas:**
- Integración:
  - un renombre llega a ambos nodos;
  - crear un workspace desde un cliente no crea carpeta en ningún nodo; `central_placements` queda vacío para él;
  - dos nodos con Home quedan con el mismo `global_id` de Home sin pasar por Unir, y una regla de Home llega a los dos;
  - `session_list` de cualquier nodo devuelve `workspace_id` global;
  - con Central apagado, editar el registro devuelve el error y trabajar en un workspace ya preparado sigue funcionando;
  - un token `node` no puede crear, borrar ni renombrar un workspace: recibe `forbidden`.
- E2E:
  - crear un workspace: el asistente no muestra ningún paso de máquina ni de carpeta;
  - con la segunda máquina apagada, el rail no cambia; la sesión de esa máquina muestra "Apagada" y las de esta máquina funcionan.

**Aceptación:**
- Las pruebas anteriores pasan.
- No queda ningún texto "offline" o "desconectado" asociado a un workspace.
- La suite pasa, con y sin Central.

#### C2.2: Unir, íconos y pedidos de agentes

**Alcance:**
- Unir, por cualquier clave de remoto o a mano;
- íconos en `central_assets`;
- **pedidos de agentes** (2.2): `central_propose`, `central_proposals`, `central_proposal_decide`, el historial `central_registry_log` y "Deshacer";
  - las tres herramientas (`update_workspace_description`, `workspace_rules` y `set_workspace_icon` de A1) pasan por Central cuando el workspace tiene `global_id`;
  - con autonomía total, sin tarjeta; si no, tarjeta visible en cualquier dispositivo;
- **conectores al Unir.** Hoy una cuenta de conector está activa en todos los workspaces (fila `everywhere`) o en una lista de ids (`connectors/mod.rs:377-386` y `write_workspaces`, `:446`). Al unir el workspace O en W:
  - las cuentas `everywhere` no cambian;
  - una cuenta activa en O o en W queda activa en W, porque se toma la unión;
  - el id O se reemplaza por W en la lista.
  - La unión amplía el acceso: una cuenta que solo estaba en las sesiones de una máquina pasa a las de la otra. Por eso el diálogo de Unir lista esas cuentas con una casilla cada una, marcada por defecto, y la persona puede dejar alguna fuera.

**Archivos:**
- `crates/crewd/src/central/registry.rs` y `central/proposals.rs` (nuevo);
- `crates/crew-core/src/connectors/mod.rs` (`write_workspaces`);
- `crates/crew-core/src/confirmations.rs` (`ask`, `:278`), `tools.rs` y `workspace_icon.rs`;
- `lib.rs:2229` (`workspace_icon_set`) y `lib.rs:2240` (`workspace_profile_save`).

**UI:**
- La sugerencia de Unir.
- En los ajustes del workspace, "Cambios hechos por agentes", con quién, desde qué máquina, cuándo y "Deshacer".

**Pruebas:**
- Integración:
  - dos nodos con remotos fork y upstream reciben la sugerencia de Unir;
  - Unir deja los dos placements con el mismo `global_id` y ninguna sesión pierde su workspace;
  - Unir con una cuenta activa solo en O la deja activa en W, salvo que se desmarque, y una cuenta `everywhere` no cambia;
  - **un agente con autonomía total en el nodo B agrega una regla:** Central la aplica sin tarjeta, y el nodo A la recibe con el mismo id;
  - **un agente sin autonomía total en B propone una regla:** queda pendiente; un cliente la aprueba y llega a A y B; al rechazarla no cambia nada y el agente recibe el rechazo;
  - un token `node` que llama `central_proposal_decide` recibe `forbidden`;
  - `central_propose` sobre un workspace donde el nodo no tiene placement, o con un cambio de nombre o de repos, recibe `forbidden`;
  - reenviar el mismo `central_propose` no aplica el cambio dos veces;
  - dos agentes editan la misma regla: el segundo recibe un error claro y ninguna regla se duplica;
  - con Central apagado, la herramienta devuelve el error y no queda nada a medias;
  - un agente en B cambia el ícono con una imagen subida: A muestra el mismo ícono;
  - "Deshacer" vuelve al valor anterior y replica.
- E2E: Unir desde la UI; aprobar desde el escritorio una regla propuesta por un agente de otra máquina.

**Aceptación:**
- Todos los casos de integración anteriores pasan.
- Una regla, descripción o ícono cambiado por un agente de cualquier máquina se ve en todas.
- La suite pasa.

### Fase C2b: respaldo de Central y traspaso del rol

Es un PR propio, separado de C2. Necesita V1.

**Alcance:**
- `central_backup`, a pedido y diario, con 7 copias;
- la restauración, para cuando la Central anterior se perdió;
- la mudanza de V1 extendida para llevar también las tablas `central_*` y `vault_machines` (3.8), para cuando la anterior responde.

**Archivos:**
- `crates/crewd/src/central/backup.rs` y `central/moving.rs`;
- la página de máquinas de Settings.

**UI.** En Settings de Central: "Respaldo" y "Pasar Central a otra máquina".

**Pruebas:**
- Integración:
  - respaldo y restauración en un tercer daemon, con los nodos reapuntados y los tokens vigentes;
  - el respaldo incluye `vault.json` con permisos 0600;
  - mudanza con la anterior encendida: el registro, los miembros y las cuentas de conectores quedan en la nueva, y un pedido de agente pendiente sigue pendiente;
  - restaurar un respaldo con una cuenta que la anterior renovó después: esa cuenta pide iniciar sesión y las demás funcionan.

**Aceptación:**
- Las pruebas anteriores pasan.
- La suite pasa.

### Fase C3: preparar en cualquier máquina y selector de máquina

**Lo que L1 ya dejó.** Los cuatro RPC que pedía la versión anterior de esta fase ya existen en el daemon: `workspace_repo_inspect` (`lib.rs:1978`), `workspace_repo_add` (`:1982`), `workspace_repo_retry` (`:2007`) y `github_search` (`:1974`), sobre `placement::add_clone` y `placement::retry` (`crates/crew-core/src/placement.rs`). C3 no los rehace.

**Alcance:**
- **`workspace_prepare`:** dado un workspace del registro, crea la carpeta en esta máquina y clona los repos registrados. Usa `placement::ensure`, que hoy arma la carpeta de un workspace local. Repetirlo no duplica: agrega lo que falte de la lista y reintenta lo que falló, también en un workspace que ya tiene carpeta. Funciona con Central apagado si el nodo ya tiene la réplica del registro (D5).
- **Preparación en segundo plano** de lo que la persona puso en esa máquina (2.11): `crates/crewd/src/central/bring.rs`, que arranca cuando crewd ya resolvió las copias que un cierre dejó a medias.
- **El selector de máquina del composer** (2.10), en la pantalla de inicio y en el composer:
  - lista las máquinas con su estado;
  - "Set up" en las que no lo tienen, y el envío queda esperando a que termine;
  - recuerda la última máquina por workspace;
  - al cambiar de máquina recarga worktrees y ajusta el modelo;
  - no se muestra con una sola máquina.
- Se borra `LAST_MACHINE` (`src/lib/remoteUi.ts:3`) y sus usos en `MachinePalette.tsx:36` y `:62`.
- `SessionCreate` gana `node` (`crates/crew-protocol/src/lib.rs:507`). Hasta C4 el escritorio manda la creación **directo** a la máquina elegida, como hoy.

**Archivos:**
- `crates/crewd/src/central/prepare.rs` (nuevo), con una línea en `dispatch`;
- `src/surfaces/chat/ComposerParts.tsx` (`RemoteSegment`, `:390`; `SessionRemoteSegment`, `:414`), `Composer.tsx` y `panePlace.tsx`;
- `src/surfaces/WorkspaceStart.tsx:283-284`;
- `src/lib/remoteUi.ts` y `src/lib/client/route.ts`.

**UI:**
- Tres selectores en el composer: modelo, worktree y máquina.
- El estado sin acceso dice: "falcon-heavy no tiene acceso a github.com/acme/api. Abrir terminal en falcon-heavy".
- En una sesión ya empezada, la máquina se muestra fija con su estado.

**Pruebas:**
- Unitarias (cliente): las reglas de preselección de 2.10, incluida la máquina recordada apagada (se preselecciona otra y el recuerdo no cambia) y un workspace sin ninguna máquina preparada.
- Integración:
  - dos daemons: un cliente conectado **directo** a B llama `workspace_prepare`. B clona desde un `file://` y queda `ready`. Hacerlo por una orden de Central llega en C4, y su prueba está allí;
  - un repo sin acceso deja el workspace preparado con ese repo en `no-access`, y los demás listos;
  - repetir `workspace_prepare` no duplica;
  - con Central apagado, B prepara un workspace que ya tenía en su réplica;
  - tres daemons (`central/bring/tests.rs`): un workspace nuevo queda listo en los tres sin pedirlo; el que estaba apagado se pone al día y el recién unido espera; un repo agregado o quitado en uno llega a todos, también con Central apagado; las copias van de a una y quitar o borrar detiene la que está en curso; una ventana se entera de cómo terminó la copia de otra máquina sin una lluvia de eventos.
- E2E:
  - crear un workspace, elegir la segunda máquina en el composer, "Preparar aquí" y enviar: la sesión corre ahí;
  - volver al workspace: el selector recuerda esa máquina; en otro workspace recuerda la suya;
  - apagar la máquina recordada: el selector preselecciona esta y lo dice;
  - con una sola máquina, el selector no aparece.

**Aceptación:**
- Crear un workspace y empezar a trabajar en cualquier máquina no pide carpeta ni máquina fuera del composer.
- No queda ningún uso de `LAST_MACHINE`.
- La suite pasa.

### Fase C4: índice, retransmisión en vivo, órdenes y escritorio por Central

**Alcance:**
- `node_outbox`, con el `seq` que sube al volver a ensuciarse;
- `central_push` y `central_sessions`;
- la reconciliación por resumen;
- `central_watch` y `central_live`;
- `central_order` con idempotencia, y el error `node_offline`;
- permisos por tipo de token;
- límites por clase;
- en el escritorio, una ruta por nodo (D14);
- `Session.node` y `SessionCreate.node`.

**UI:**
- La insignia de máquina.
- "Apagada desde las 14:20", con el composer deshabilitado y el motivo visible.

**Pruebas:**
- Integración:
  - un `turn_start` repetido con el mismo id produce un solo mensaje;
  - una caída del nodo a mitad de una orden se resuelve con `central_order_status`;
  - una sesión que se ensucia durante el viaje de su lote no se pierde;
  - con Central restaurado a una copia anterior de su base (la prueba copia el archivo, sin depender de C2b), la reconciliación recupera lo que falta;
  - una sesión que el nodo deja de reportar queda "no reportada" y su copia sigue legible; solo una baja explícita por la bandeja la purga;
  - "Preparar aquí" en B, por orden desde un cliente conectado solo a Central;
  - un token `device` sin permiso de nodo no puede hacer `central_push`.
- E2E: un escritorio con las conexiones directas desactivadas (opción de desarrollo) hace en el nodo B:
  1. listar;
  2. abrir;
  3. ver un turno en vivo;
  4. enviar;
  5. interrumpir;
  6. responder una aprobación;
  7. crear una sesión.

**Aceptación:**
- Las siete acciones del E2E funcionan.
- Al apagar Central, el escritorio vuelve a las conexiones directas sin duplicar sesiones en la lista.
- La suite pasa.

### Fase C5: cliente móvil

Depende de P4.

**Alcance:**
- el emparejamiento por QR, que emite un token `device`;
- el cliente móvil con las siete acciones de C4;
- si P4 es web: Central sirve el bundle por HTTPS, y wss con certificado de Tailscale (`*.ts.net`). Hay que verificar que funcione con `crewd serve` en Linux y con el Mac.

**Pruebas:**
- Las siete acciones de C4, ejecutadas desde el cliente móvil contra un Central de prueba.
- Emparejar y revocar.

**Aceptación:**
- Un dispositivo revocado se desconecta en su siguiente pedido.
- Las siete acciones pasan.
- La suite pasa.

### Fase C6: copias de conversación y adjuntos

**Alcance:**
- `kind = transcript` en la bandeja, con un retraso de 2s para fusionar flushes;
- `central_messages`;
- `transcript_tail` y `messages_search` sobre la copia;
- `central_files`, con el mismo plazo de 7 días;
- el uso de disco de Central visible en Settings;
- la retención según P6.

**Archivos:**
- `crates/crew-core/src/messages.rs:256` y `:277`;
- `crates/crewd/src/central/transcripts.rs`.

**Pruebas:**
- Integración: los escenarios 1 y 2 de F0 sobre el código real.
- E2E: apagar B y leer y buscar su sesión desde un cliente de Central, con una imagen adjunta de menos de 7 días.

**Aceptación:**
- La copia coincide fila por fila con `messages` después de reconectar.
- La búsqueda encuentra texto de un nodo apagado.
- La suite pasa.

### Fase C7: handoff

**Alcance:**
- la máquina de estados de 3.5 (no incluye la emergencia);
- blobs por HTTP;
- el probe de los dos lados;
- la ref de seguridad;
- `git_branch` por repo;
- el checklist de ignorados;
- el primer pedido según D7;
- el reenvío de cartas;
- una herramienta de agente que **propone** el handoff.

**Archivos:**
- `crates/crew-core/src/handoff.rs`;
- `crates/crewd/src/central/handoff.rs`;
- `http.rs`;
- `session_tools.rs`;
- `src/surfaces/chat/`.

**UI:**
- En una sesión ya empezada, "Mover a otra máquina" junto a la máquina fija abre la confirmación, con lo que falta en el destino y los ignorados.
- El origen muestra "Movida a falcon-heavy. Abrir".

**Pruebas:**
- Unitarias:
  - commit temporal sin mover la rama ni el índice;
  - bundle contra los commits que dice tener el destino;
  - import con rama divergida en un solo repo de dos;
  - rechazo con un rebase a medias.
- Integración:
  - handoff completo con dos repos;
  - fallo inyectado en cada estado;
  - reintento del mismo id;
  - **ida y vuelta** A, B, A, con y sin cambios locales en A;
  - el destino sin el CLI del proveedor muestra el faltante;
  - una carta a la sesión de origen llega a la nueva.
- Prueba con proveedor falso: el primer pedido del destino contiene el primer mensaje de la persona y los mensajes N a M, y no supera el tope.

**Aceptación:**
- `git diff` y `git status --porcelain` en el destino coinciden con el origen antes del congelado, con los archivos nuevos como sin rastrear.
- Los blobs no existen en Central después de `delivered`.
- La suite pasa.

### Fase C8: handoff de emergencia

**Alcance:**
- el handoff desde la copia de Central y el remoto, con el aviso de lo que se pierde;
- cuando el origen vuelve, recibe `handoff_to`.

**Pruebas:**
- Integración:
  - con A apagado, el handoff crea la sesión en B desde la copia, y la rama queda en el commit del remoto;
  - al encender A, su sesión queda congelada.

**Aceptación:**
- Las pruebas anteriores pasan.
- La UI muestra el aviso antes de confirmar, con la lista de lo que se pierde: cambios sin confirmar, commits sin push e ignorados.
- La suite pasa.

### Fase C9a: agentes y bots de máquinas distintas se escriben

**Estado: construida.** Necesita solo C2. C4 y C6 ya no son requisito: Central pregunta a cada máquina por la conexión que ya existe, en vez de leer un índice o una copia.

**Qué quedó** (detalle en 2.5):
- `list_peers` muestra las sesiones y bots del workspace en todas las máquinas, con la máquina y si está apagada;
- `send_message` a una sesión o bot de otra máquina, y la respuesta por el mismo camino;
- `read_session` de una sesión de otra máquina encendida;
- la regla de autonomía aplicada en el destino, y el freno de 20 turnos seguidos contando los mensajes de otras máquinas;
- un mensaje a una máquina apagada espera y se entrega una vez, en orden, al volver. Lo guarda quien escribe hasta el resultado final, así que resiste cortes, reinicios, un cambio de Central y una copia vieja restaurada;
- límites: 64 KB por mensaje, 200 esperando por destino y 60 por minuto por sesión.

**Qué cambia respecto de lo planeado:**
- `read_session` con la otra máquina apagada responde que está apagada. Leer la copia queda para C6.
- `mailbox` no se reconstruyó: dos columnas nuevas.
- Una máquina con una versión anterior no se alcanza, y `list_peers` lo dice.

**Archivos:**
- `crates/crew-core/src/letters_remote.rs`, `mailbox.rs`, `session_tools.rs` y `session_tools/remote.rs`;
- `crates/crewd/src/central/asks.rs` y `letters.rs`.

**UI:**
- El renglón de un mensaje dice en qué máquina está el otro agente, y su nombre abre esa sesión. También una mención (`[@Nombre](crew:<id>)`).
- Un mensaje que espera lo dice en su renglón, y cambia solo al entregarse o rechazarse.

**Pruebas:** `crates/crewd/src/central/letters/tests.rs` (tres daemons reales, con cortes y reinicios) y `e2e/messages-between-machines.test.ts`.

**Aceptación:**
- Las pruebas anteriores pasan.
- Sin Central, las tres herramientas se comportan como hoy.
- La suite pasa.

### Fase C9b: mover un bot a otra máquina

Necesita C9a y C7 (para mover la carpeta).

**Alcance:**
- `central_bots`;
- el traslado en fases, como en `reference/another app/electron/team-move.mjs`:
  1. copiar;
  2. congelar;
  3. copia final;
  4. verificar;
  5. cambiar el hogar;
  6. archivar el origen.
- El caso de un bot con la casa apagada queda pendiente del usuario (P7).

**Pruebas:**
- Integración:
  - trasladar un bot con rutinas y una carta pendiente;
  - un fallo en "verificar" deja el bot en su origen.
- E2E: trasladar un bot y ver que su próxima rutina corre en la máquina nueva.

**Aceptación:**
- Las reglas, rutinas y archivos de la carpeta son iguales, con hash por archivo.
- La suite pasa.

---

## 5. Riesgos

1. **Volumen de copias en Central.** Se mide en F0 y se muestra en Settings (C6).
2. **Flushes frecuentes de `messages`.** Se mitiga con el retraso de 2s y la fusión de `from_pos`.
3. **Unir mal sugerido** cuando dos workspaces distintos comparten un repo. Unir nunca es automático.
4. **Bundles grandes** cuando el destino no tiene nada. Se muestra el tamaño y hay un tope configurable.
5. **Credenciales git en el destino.** Crew no las guarda, y el texto de la UI tiene que explicar qué falta sin jerga.
6. **Central como punto único.** El escritorio sigue funcionando con conexiones directas. El respaldo diario y el traspaso del rol (3.8, fase C2b) cubren la pérdida de la máquina.
7. **Nombre `Hub` duplicado** en el código. Por eso el módulo es `central`.
8. **Versiones mezcladas.** Se cubre con `caps`, con conservar las filas desconocidas y con actualizar Central primero.
9. **Login de conectores desde el móvil.** El flujo usa loopback en `127.0.0.1:17899` (`crates/crew-core/src/connectors/flow.rs:29`) y no está probado.
10. **Migraciones en dos pistas paralelas.** Se cubre con la regla de 4.0.
11. **Certificados HTTPS de Tailscale** para la web móvil. Están sin verificar en `crewd serve` y se prueban en F0 escenario 7 si P4 es web.
12. **Un agente con autonomía total cambia reglas que llegan a todas las máquinas.** Es lo que pidió el usuario y ya pasa hoy en local, pero el alcance crece: una regla mala escrita en una máquina condiciona a los agentes de todas. Central además confía en lo que el nodo dice sobre la autonomía (2.1). Se acota con el alcance a tres campos, el historial y "Deshacer" (2.2).
13. **Las cuentas de conectores vuelven a cruzar máquinas** al cambiar de Central (3.9). Se había quitado a propósito. El riesgo real es que dos máquinas renueven la misma cuenta y una quede muerta; lo cubren la regla "la anterior nunca retoma sola" y la prueba que cuenta renovaciones por máquina (V1).
14. **Mudanza que queda a medias** con la anterior apagada o inalcanzable: los conectores quedan en pausa. La UI tiene que decirlo por cuenta y ofrecer la salida (reintentar, o iniciar sesión otra vez).
15. **`crates/crewd/src/lib.rs` como punto de choque** entre fases paralelas. Se cubre con la regla de una línea por fase en `dispatch` (4.0) y con el orden de 4.1.
16. **Workspace sin ninguna máquina preparada.** Es un estado nuevo y válido (recién creado, o todas sus máquinas dadas de baja). Cada pantalla que hoy supone una carpeta tiene que tener su caso: terminal, archivos, ícono tomado del repo. Se revisa en C2.1.

## 6. Fuera de alcance

- CRDT o edición concurrente de un mismo dato.
- Que el cliente sea fuente de verdad. Sí junta datos por dos caminos con una sola función (3.3).
- Guardar credenciales git.
- Migrar procesos en ejecución.
- Sincronizar archivos fuera de git, salvo los ignorados elegidos en un handoff.
- Elegir máquina automáticamente por carga.
- Varios Central o un Central de respaldo en caliente. El traspaso manual del rol sí está en el plan.
- Compartir workspaces entre personas.
- Exponer Central fuera de la tailnet.
- Instalar el VPS 24/7.
- **Autenticación centralizada de los proveedores de IA** (Claude, Codex y los demás). Cada máquina sigue iniciando sesión en sus proveedores. Motivo: no es viable para todos por igual. Cada proveedor guarda su sesión a su manera, y varios la atan a la máquina o no permiten usarla desde otra. Una solución que cubra solo a algunos no sirve (decisión del usuario, 20 de diciembre). Lo que sí se centraliza son los conectores (3.9).
- Que un agente cree, detenga o interrumpa sesiones en otra máquina (`delegate`, `stop_session`, `interrupt_session`). Entre máquinas los agentes se escriben y se leen (C9a); crear sesiones en otra máquina lo hace la persona desde el selector.
- Que un agente cambie el nombre o los repos del workspace. Solo reglas, descripción e ícono.
- Mover las cuentas de conectores entre máquinas fuera del cambio de Central.

---

## 7. Decisiones

### 7.1 Cerradas entre autor y advisor

- **D1b. Configuración de Central.** Va como sección dentro de la página de máquinas de Settings. En la UI se dice "máquina" en todos lados. El término "entorno" del composer se eliminó el 20 de diciembre: máquina y worktree son selectores separados (2.10).
- **D3. Ids.** Se conserva el id local y se agrega `global_id`. Hacia clientes y Central viaja siempre el id global, y el nodo traduce en su borde.
- **D4. Worktrees viejos.** Se quedan donde están. Una rama nueva puede adoptar un worktree viejo que ya tenga esa rama, porque git no permite la misma rama en dos worktrees. El selector muestra las dos clases.
- **D5. Central apagado.** Se puede trabajar, crear sesiones y clonar o preparar repos ya registrados. No se puede editar el registro, ni desde un cliente ni por pedido de un agente: la herramienta devuelve un error claro. La excepción son los repos: agregar o quitar uno vale ahí mismo y Central lo oye al volver (2.2).
- **D6. Staged.** Todo llega como no preparado y los archivos nuevos como sin rastrear. Un repo con merge o rebase a medias rechaza el handoff.
- **D7. Contexto tras el handoff.**
  - Tope de 16k tokens.
  - El primer mensaje de la persona va siempre.
  - Cada resultado de herramienta se reduce a una línea.
  - El agente lee el resto con `read_session` sobre su propia sesión.
- **D9. Ignorados.**
  - Checklist sin nada marcado, con `.env` resaltado.
  - Se filtran `node_modules` y las carpetas de build.
  - Los blobs se borran de Central al entregarse, y la UI lo dice.
- **D11. Transporte.** HTTP en el puerto existente, con streaming y `Range`.
- **D12. Central también es nodo.** Se registra consigo mismo dentro del proceso, sin socket. Actualizar Central interrumpe sus agentes, y Settings lo advierte.
- **D14. Ruta de datos.** Una sola ruta de datos por nodo: la máquina propia va directo; las demás van por Central, con directo como respaldo, y nunca por las dos rutas a la vez. La terminal, los archivos y el navegador de otra máquina van directo cuando hay conexión directa (ver 3.3 por qué).

### 7.2 Decisiones del usuario

Cada punto se entiende solo, sin leer código.

**Estado al 20 de diciembre de 2026:**

| Punto | Estado |
|---|---|
| P1 carpeta de los workspaces | decidido: `~/Crew/workspaces` |
| P2 nombre visible | decidido: "Central" |
| P5 Home | decidido: un workspace más, no se cruza con otros |
| P9 orden entre pistas | decidido: se hacen todas; el orden es el de 4.1 |
| Ramas multi-repo | decidido: se eligen los repos, todos marcados por defecto |
| Agentes editan el registro | decidido: sí, desde cualquier máquina; con autonomía total, sin confirmación (2.2) |
| Proveedores de IA centralizados | decidido: fuera de alcance (sección 6) |
| P11 cambiar de Central con la anterior apagada | decidido: se puede, con un aviso pequeño; las cuentas se mudan solas cuando la anterior vuelve |
| P12 una Home o una por máquina | decidido: una sola, el workspace por defecto de Crew |
| Dónde se prepara un workspace nuevo (22 de diciembre) | decidido: en la máquina donde se crea al crearlo, y en las demás solo, en segundo plano. Los de antes esperan a que se elijan |
| Quitar un repo (22 de diciembre) | decidido: lo quita en todas las máquinas, sin borrar archivos |
| Traer cambios de los repos | decidido: Crew no hace fetch ni pull |
| Qué se le dice a los agentes de los repos y carpetas | decidido: los nombres, y cuáles están en otra máquina; sin instrucciones ni estados |
| P3, P4, P6, P7, P8, P10 | abiertos; no bloquean el primer PR. P4 bloquea C5, P6 bloquea C6, P10 bloquea C7, P7 bloquea C9b, P8 bloquea el borrado en C2.1 |

**P1. Dónde viven las carpetas de los workspaces.** **Decidida: `~/Crew/workspaces`.** En servidores, `~/Crew` por defecto, configurable (`workspacesDir` en `layout.json`). Detalle en 2.7, "Raíz de disco".
- Crew tiene dos carpetas:
  - una de datos internos (`~/.crew`), que la persona no debería tocar;
  - otra de trabajo (`~/Crew` en la app instalada), donde ya están hoy las carpetas de los bots.
- Lo decidido antes era `~/.crew/workspaces`. Ahí irían los repos en los que trabajan la persona y sus agentes.
- En una máquina servidor sin la app instalada, la carpeta de trabajo hoy queda dentro de la de datos, así que habría que definirla.
- **Recomendación del autor y del advisor:** la carpeta de trabajo (`~/Crew/workspaces`). En servidores, `~/Crew` por defecto, configurable al unir la máquina.

**P2. Nombre visible de Central.** **Decidido: "Central".**
- Las opciones eran "Nodo principal", "Central" o "Hub". La interfaz está en inglés, y "Central" se lee igual en ambos idiomas.

**P3. Cuánta confianza se le da a Central y a los dispositivos.**
- Central puede ordenar a cualquier máquina que cree sesiones, y esas sesiones tienen terminal. Un teléfono emparejado puede hacer lo mismo.
- En una máquina servidor, Central guarda las cuentas conectadas en un archivo sin cifrar, legible solo por el usuario.
- El plan impide que una máquina mande órdenes a otras, o que cree, borre o una workspaces.
- **Cambió el 20 de diciembre:** un agente de cualquier máquina sí puede cambiar reglas, descripción e ícono, y con autonomía total sin confirmación. Central confía en lo que la máquina dice sobre esa autonomía (2.1). Cada cambio queda en un historial y se puede deshacer.
- **Queda por decidir:**
  - si un dispositivo puede limitarse a ciertas máquinas;
  - si Central puede ser un VPS de un tercero.
- **Recomendación del advisor:**
  - permisos por tipo de token, que ya están en el plan;
  - que Central se quede en falcon-heavy, una máquina de la persona;
  - y que un VPS de terceros solo sea nodo, nunca Central.
- **Recomendación del autor:** además, que al emparejar se pueda elegir a qué máquinas tiene acceso el dispositivo, coincidiendo en que Central no vaya en un VPS de terceros mientras las cuentas se guarden sin cifrar.

**P4. Cómo es la app móvil.**
- Opciones:
  - una web servida por Central e instalable en la pantalla de inicio;
  - una app nativa.
- **Recomendación del advisor y del autor:** web, como fase propia (C5). Necesita HTTPS con certificados de Tailscale, todavía sin verificar.

**P5. Home y la máquina por defecto.** **Decidido: Home es un workspace más y no se cruza con los otros.**
- Hoy cada máquina tiene su propio "Home" para conversaciones sueltas, y el escritorio oculta los Home de las demás.
- Home no muestra sesiones de otros workspaces, y sus reglas no bajan a ninguno.
- La máquina de una conversación de Home se elige con el mismo selector que en cualquier workspace (2.10): la última usada en Home desde ese dispositivo, y la primera vez, esta máquina (en el teléfono, Central).
- Hay una sola para todas las máquinas (P12).

**P6. Cuánto guarda Central de las conversaciones.**
- **Recomendación del advisor:**
  - sin límite por defecto hasta medir;
  - el uso de disco visible en Settings;
  - nunca borrar la copia de una sesión cuya máquina ya no aparece.
- El autor está de acuerdo.

**P7. Bots cuya máquina hogar está apagada.**
- Central guarda solo un índice de los bots, así que un bot con la casa apagada no se puede mudar.
- Si Central guardara la definición completa, podría mudarse igual. Pero si la casa vuelve después, o estaba viva pero aislada, sus rutinas correrían dos veces, salvo que la casa tenga que renovar un permiso periódico con Central para correrlas.
- Opciones:
  - (a) no se mueve hasta que la casa vuelva;
  - (b) guardar la definición en Central y usar el permiso periódico.
- **Recomendación del autor:** (a) en este plan, y (b) cuando exista el VPS 24/7.

**P8. Borrar un workspace con máquinas apagadas.**
- Opciones:
  - (a) se borra del registro, y cada máquina borra su carpeta al volver;
  - (b) se borra del registro, y cada máquina solo lo oculta y conserva la carpeta;
  - (c) no se permite hasta que todas estén encendidas.
- **Recomendación del autor:** (b), porque no borra trabajo de una máquina que la persona no está viendo.

**P9. Prioridad entre las pistas.** **Decidido: se hacen todas ("adelanta lo que quieras"); el orden es el de 4.1.**
- L1 se cierra primero, porque casi todo depende de ella.
- Después van en paralelo C1 (identidad de máquina), V1 (cambiar de Central sin cerrar conectores) y A1 (ícono por agente).

**P10. Qué pasa con la copia del código en la máquina de origen después de mover una sesión.**
- Opciones:
  - (a) limpiar la rama en el origen al terminar, dejando una copia de seguridad recuperable;
  - (b) dejarla como estaba.
- **Recomendación del advisor:** limpiar al llegar a `switched`.
- **Recomendación del autor:** (a) con la copia de seguridad, porque si no, volver a esa máquina más tarde encuentra cambios duplicados y crea `<rama>-handoff`.

**P11. Cambiar de Central cuando la anterior está apagada.** **Decidido: (a), con un aviso pequeño.**
- Con la anterior encendida, las cuentas de los conectores se mudan y nadie tiene que iniciar sesión otra vez (3.9).
- Con la anterior apagada no hay de dónde sacarlas: están guardadas solo ahí.
- Opciones:
  - (a) dejar cambiar igual, con aviso. Los conectores quedan en pausa. Cuando la anterior se enciende, las cuentas se mudan solas; si no vuelve, se inicia sesión otra vez en cada uno;
  - (b) no dejar cambiar hasta que la anterior esté encendida;
  - (c) dejar cambiar y pedir iniciar sesión en todo de inmediato, como hoy.
- **Recomendación del autor:** (a). Si la anterior se rompió, (b) deja a la persona sin salida, y (c) obliga a rehacer todo aunque la máquina vuelva en una hora. El costo de (a) es un estado más que explicar ("En pausa: esperando a <máquina>").

**P12. Una sola Home o una por máquina.** **Decidido: (a), una sola.** Es el workspace por defecto de Crew y se comporta igual a otro.
- "Home es un workspace más" admite dos lecturas:
  - (a) **una sola Home** para todas las máquinas, como cualquier workspace: mismas reglas, y sus conversaciones juntas con la insignia de cada máquina;
  - (b) **una Home por máquina**, cada una con sus reglas, visibles las dos en el rail ("Home de falcon-heavy").
- **Recomendación del autor:** (a). Es lo que significa "un workspace más" en este modelo, deja una sola Home en el rail y en el teléfono, y evita el caso raro de dos workspaces que no se pueden unir. El plan está escrito con (a); pasar a (b) es quitar la unión automática de 2.2 y no cambia el resto.
