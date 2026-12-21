PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE schema_migrations (
           version    INTEGER PRIMARY KEY,
           applied_at INTEGER NOT NULL
         );
INSERT INTO schema_migrations VALUES(1,1796827218500);
INSERT INTO schema_migrations VALUES(2,1796827218500);
INSERT INTO schema_migrations VALUES(3,1796827218500);
INSERT INTO schema_migrations VALUES(4,1796827218500);
INSERT INTO schema_migrations VALUES(5,1796827218501);
INSERT INTO schema_migrations VALUES(6,1796827218501);
INSERT INTO schema_migrations VALUES(7,1796827218501);
INSERT INTO schema_migrations VALUES(8,1796827218501);
INSERT INTO schema_migrations VALUES(9,1796827218501);
INSERT INTO schema_migrations VALUES(10,1796827218502);
INSERT INTO schema_migrations VALUES(11,1796827218502);
INSERT INTO schema_migrations VALUES(12,1796827218502);
INSERT INTO schema_migrations VALUES(13,1796827218502);
INSERT INTO schema_migrations VALUES(14,1796827218503);
INSERT INTO schema_migrations VALUES(15,1796827218503);
INSERT INTO schema_migrations VALUES(16,1796827218503);
INSERT INTO schema_migrations VALUES(17,1796827218503);
INSERT INTO schema_migrations VALUES(18,1796827218503);
INSERT INTO schema_migrations VALUES(19,1796827218503);
INSERT INTO schema_migrations VALUES(20,1796827218504);
INSERT INTO schema_migrations VALUES(21,1796827218504);
INSERT INTO schema_migrations VALUES(22,1796827218504);
INSERT INTO schema_migrations VALUES(23,1796827218505);
INSERT INTO schema_migrations VALUES(24,1796827218505);
INSERT INTO schema_migrations VALUES(25,1796827218506);
INSERT INTO schema_migrations VALUES(26,1796827218507);
INSERT INTO schema_migrations VALUES(27,1796827218507);
INSERT INTO schema_migrations VALUES(28,1796827218507);
INSERT INTO schema_migrations VALUES(29,1796827218507);
INSERT INTO schema_migrations VALUES(30,1796827218507);
INSERT INTO schema_migrations VALUES(31,1796827218507);
INSERT INTO schema_migrations VALUES(32,1796827218508);
INSERT INTO schema_migrations VALUES(33,1796827218508);
INSERT INTO schema_migrations VALUES(34,1796827218508);
INSERT INTO schema_migrations VALUES(35,1796827218508);
INSERT INTO schema_migrations VALUES(36,1796827218509);
INSERT INTO schema_migrations VALUES(37,1796827218509);
INSERT INTO schema_migrations VALUES(38,1796827218510);
INSERT INTO schema_migrations VALUES(39,1796827218510);
INSERT INTO schema_migrations VALUES(40,1796827218510);
INSERT INTO schema_migrations VALUES(41,1796827218510);
INSERT INTO schema_migrations VALUES(42,1796827218510);
INSERT INTO schema_migrations VALUES(43,1796827218510);
INSERT INTO schema_migrations VALUES(44,1796827218511);
INSERT INTO schema_migrations VALUES(45,1796827218511);
INSERT INTO schema_migrations VALUES(46,1796827218511);
INSERT INTO schema_migrations VALUES(47,1796827218511);
INSERT INTO schema_migrations VALUES(48,1796827218512);
INSERT INTO schema_migrations VALUES(49,1796827218512);
INSERT INTO schema_migrations VALUES(50,1796827218513);
INSERT INTO schema_migrations VALUES(51,1796827218513);
INSERT INTO schema_migrations VALUES(52,1796827218514);
INSERT INTO schema_migrations VALUES(53,1796827218514);
INSERT INTO schema_migrations VALUES(54,1796827218515);
INSERT INTO schema_migrations VALUES(55,1796827218515);
INSERT INTO schema_migrations VALUES(56,1796827218516);
INSERT INTO schema_migrations VALUES(57,1796827218516);
INSERT INTO schema_migrations VALUES(58,1796827218516);
INSERT INTO schema_migrations VALUES(59,1796827218516);
INSERT INTO schema_migrations VALUES(60,1796827218516);
INSERT INTO schema_migrations VALUES(61,1796827218517);
INSERT INTO schema_migrations VALUES(62,1796827218517);
INSERT INTO schema_migrations VALUES(63,1796827218517);
CREATE TABLE workspaces (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  path       TEXT NOT NULL,
  created_at INTEGER NOT NULL
, sort_order INTEGER NOT NULL DEFAULT 0, description TEXT NOT NULL DEFAULT '', rules_made INTEGER NOT NULL DEFAULT 0, icon TEXT NOT NULL DEFAULT 'auto', icon_path TEXT NOT NULL DEFAULT '', icon_upload TEXT NOT NULL DEFAULT '');
INSERT INTO workspaces VALUES('1b95ccc9-87d6-47d6-9e44-726880ecd66f','Home','{{ROOT}}/home',1796827218521,1796827218521,'',0,'auto','','');
INSERT INTO workspaces VALUES('91a35a45-60c4-46ae-a932-d1d8b727b230','Tienda','{{ROOT}}/a',1796827218521,1796827218521,'',0,'auto','','');
INSERT INTO workspaces VALUES('dffa9d81-e7e2-4799-b02d-c5b91e5deea2','Tienda','{{ROOT}}/b',1796827218545,1796827218545,'',0,'auto','','');
INSERT INTO workspaces VALUES('192efba2-8c7f-42db-871a-88133c4057bb','Tienda 2','{{ROOT}}/c',1796827218568,1796827218568,'',0,'auto','','');
CREATE TABLE sessions (
  id                  TEXT PRIMARY KEY,
  workspace_id        TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind                TEXT NOT NULL,
  name                TEXT NOT NULL,
  provider            TEXT NOT NULL,
  model               TEXT NOT NULL DEFAULT '',
  provider_session_id TEXT,
  created_at          INTEGER NOT NULL,
  updated_at          INTEGER NOT NULL
, description TEXT NOT NULL DEFAULT '', notifications INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'idle', autonomy TEXT NOT NULL DEFAULT 'ask', provider_title TEXT, worktree TEXT, bot_id TEXT REFERENCES "bots"(id) ON DELETE CASCADE, parent_id TEXT REFERENCES sessions(id) ON DELETE SET NULL, cursor INTEGER NOT NULL DEFAULT 0, seen INTEGER NOT NULL DEFAULT 0, effort TEXT NOT NULL DEFAULT '', launched_by TEXT REFERENCES sessions(id) ON DELETE SET NULL, user_seen INTEGER NOT NULL DEFAULT 0, service_tier TEXT NOT NULL DEFAULT '', claude_dir TEXT);
INSERT INTO sessions VALUES('bff88b37-28f9-4070-9b44-2605682d398f','91a35a45-60c4-46ae-a932-d1d8b727b230','bot','Ceci','claude','claude-opus-5-5',NULL,1796827218590,1796827218590,'',1,1796827218590,'idle','auto',NULL,NULL,'bff88b37-28f9-4070-9b44-2605682d398f',NULL,0,0,'',NULL,0,'',NULL);
INSERT INTO sessions VALUES('b3842dcb-4afa-42ce-af32-38f4daa6c887','91a35a45-60c4-46ae-a932-d1d8b727b230','terminal','Fix checkout','claude','claude-opus-5-5',NULL,1796827218590,1796827218590,'',1,1796827218590,'idle','auto',NULL,'{{ROOT}}/a/.crew-worktrees/fix-checkout',NULL,NULL,0,0,'',NULL,0,'',NULL);
INSERT INTO sessions VALUES('ae008eb4-9023-4286-841e-a10096aed42c','dffa9d81-e7e2-4799-b02d-c5b91e5deea2','terminal','Notes','claude','claude-opus-5-5',NULL,1796827218590,1796827218590,'',1,1796827218590,'idle','auto',NULL,NULL,NULL,NULL,0,0,'',NULL,0,'',NULL);
INSERT INTO sessions VALUES('503a8d32-ffd4-4c13-9984-881c5e06f20f','1b95ccc9-87d6-47d6-9e44-726880ecd66f','terminal','Errands','claude','claude-opus-5-5',NULL,1796827218590,1796827218590,'',1,1796827218590,'idle','auto',NULL,NULL,NULL,NULL,0,0,'',NULL,0,'',NULL);
CREATE TABLE app_state (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT INTO app_state VALUES('node:id','86ec794c-c22a-4ef1-9bac-2aa290a92afa');
INSERT INTO app_state VALUES('home_workspace_id','1b95ccc9-87d6-47d6-9e44-726880ecd66f');
CREATE TABLE IF NOT EXISTS "routines" (
               id          TEXT PRIMARY KEY,
               session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
               name        TEXT NOT NULL DEFAULT '',
               enabled     INTEGER NOT NULL DEFAULT 1,
               prompt      TEXT NOT NULL,
               schedule    TEXT NOT NULL,
               last_run_at INTEGER,
               next_run_at INTEGER,
               runs_json   TEXT NOT NULL DEFAULT '[]',
               created_at  INTEGER NOT NULL,
               updated_at  INTEGER NOT NULL
             , created_by TEXT, notes TEXT NOT NULL DEFAULT '');
CREATE TABLE messages (
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  pos        INTEGER NOT NULL,
  id         TEXT NOT NULL,
  role       TEXT NOT NULL,
  text       TEXT NOT NULL,
  at         INTEGER NOT NULL,
  extra_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (session_id, pos)
);
PRAGMA writable_schema=ON;
INSERT INTO sqlite_schema(type,name,tbl_name,rootpage,sql)VALUES('table','messages_fts','messages_fts',0,'CREATE VIRTUAL TABLE messages_fts
  USING fts5(text, content=''messages'', content_rowid=''rowid'')');
CREATE TABLE IF NOT EXISTS 'messages_fts_data'(id INTEGER PRIMARY KEY, block BLOB);
INSERT INTO messages_fts_data VALUES(1,X'');
INSERT INTO messages_fts_data VALUES(10,X'00000000000000');
CREATE TABLE IF NOT EXISTS 'messages_fts_idx'(segid, term, pgno, PRIMARY KEY(segid, term)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS 'messages_fts_docsize'(id INTEGER PRIMARY KEY, sz BLOB);
CREATE TABLE IF NOT EXISTS 'messages_fts_config'(k PRIMARY KEY, v) WITHOUT ROWID;
INSERT INTO messages_fts_config VALUES('version',4);
CREATE TABLE send_nonces (
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  nonce      TEXT NOT NULL,
  at         INTEGER NOT NULL,
  PRIMARY KEY (session_id, nonce)
);
CREATE TABLE mailbox (
  id           TEXT PRIMARY KEY,
  to_session   TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  from_session TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  from_name    TEXT NOT NULL,
  text         TEXT NOT NULL,
  at           INTEGER NOT NULL,
  delivered_at INTEGER
, from_kind TEXT, kind TEXT NOT NULL DEFAULT 'message', event_cursor INTEGER, claimed_at INTEGER, disposed_at INTEGER, files_json TEXT, queue_order INTEGER, dispatch_json TEXT);
CREATE TABLE browser_history (
  url_key         TEXT PRIMARY KEY,
  url             TEXT NOT NULL,
  host            TEXT NOT NULL,
  title           TEXT NOT NULL DEFAULT '',
  visit_count     INTEGER NOT NULL DEFAULT 1,
  last_visited_at INTEGER NOT NULL,
  -- No foreign key: history outlives a removed workspace.
  workspace_id    TEXT
);
CREATE TABLE browser_pages (
  page_id      TEXT PRIMARY KEY,
  entries_json TEXT NOT NULL,
  active_index INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
CREATE TABLE remotes (
   id         TEXT PRIMARY KEY,
   name       TEXT NOT NULL,
   host       TEXT NOT NULL,
   port       INTEGER NOT NULL,
   user       TEXT NOT NULL,
   created_at INTEGER NOT NULL
 , ssh TEXT NOT NULL DEFAULT '');
CREATE TABLE processes (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  command       TEXT NOT NULL,
  cwd           TEXT NOT NULL DEFAULT '',
  env_json      TEXT NOT NULL DEFAULT '{}',
  auto_start    INTEGER NOT NULL DEFAULT 0,
  auto_restart  INTEGER NOT NULL DEFAULT 0,
  created_by    TEXT,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  approved      INTEGER NOT NULL DEFAULT 1,
  proposed_json TEXT,
  requested_by  TEXT,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
, revision INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS "bots" (
               id            TEXT PRIMARY KEY,
               workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
               name          TEXT NOT NULL,
               description   TEXT NOT NULL DEFAULT '',
               notifications INTEGER NOT NULL DEFAULT 1,
               autonomy      TEXT NOT NULL DEFAULT 'ask',
               created_at    INTEGER NOT NULL,
               updated_at    INTEGER NOT NULL
             , rules_made INTEGER NOT NULL DEFAULT 0, folder TEXT);
INSERT INTO bots VALUES('bff88b37-28f9-4070-9b44-2605682d398f','91a35a45-60c4-46ae-a932-d1d8b727b230','Ceci','',1,'auto',1796827218590,1796827218590,0,'{{ROOT}}/old/workspaces/tienda/bots/ceci');
CREATE TABLE session_events (
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  cursor     INTEGER NOT NULL,
  -- turn | needs-input | error | exited
  kind       TEXT NOT NULL,
  -- completed | stopped for a turn; the error for an error; why, for an exit
  outcome    TEXT NOT NULL DEFAULT '',
  -- The turn's last assistant message: its report.
  report     TEXT NOT NULL DEFAULT '',
  -- What a session that needs input is asking, as JSON.
  request    TEXT,
  at         INTEGER NOT NULL,
  PRIMARY KEY (session_id, cursor)
);
CREATE TABLE background_entries (
  session_id       TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  position         INTEGER NOT NULL,
  id               TEXT NOT NULL,
  entry_json       TEXT NOT NULL,
  output           TEXT,
  output_truncated INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, id)
);
CREATE TABLE background_hidden (
  session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  keys_json  TEXT NOT NULL
);
CREATE TABLE start_requests (
   caller     TEXT NOT NULL,
   request_id TEXT NOT NULL,
   tool       TEXT NOT NULL,
   result     TEXT NOT NULL,
   created_at INTEGER NOT NULL,
   PRIMARY KEY (caller, request_id)
 );
CREATE TABLE usage_readings (
   provider   TEXT NOT NULL,
   account    TEXT NOT NULL DEFAULT '',
   reading    TEXT NOT NULL,
   updated_at INTEGER NOT NULL,
   PRIMARY KEY (provider, account)
 );
CREATE TABLE usage_history (
   provider TEXT NOT NULL,
   account  TEXT NOT NULL DEFAULT '',
   day      TEXT NOT NULL,
   percent  REAL NOT NULL,
   PRIMARY KEY (provider, account, day)
 );
CREATE TABLE bot_rules (
  id          INTEGER PRIMARY KEY,
  bot_id      TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  number      INTEGER NOT NULL,
  body        TEXT NOT NULL,
  message_id  TEXT,
  source      TEXT NOT NULL DEFAULT 'bot',
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  UNIQUE (bot_id, number)
);
CREATE TABLE settings (
  key      TEXT PRIMARY KEY,
  value    TEXT,
  scope    TEXT NOT NULL,
  revision INTEGER NOT NULL,
  origin   TEXT NOT NULL
);
CREATE TABLE registry_servers (
  name        TEXT PRIMARY KEY,
  title       TEXT,
  description TEXT NOT NULL DEFAULT '',
  publisher   TEXT NOT NULL,
  remote_url  TEXT NOT NULL,
  icon_url    TEXT,
  first_party INTEGER NOT NULL,
  updated_at  TEXT NOT NULL
);
INSERT INTO sqlite_schema(type,name,tbl_name,rootpage,sql)VALUES('table','registry_fts','registry_fts',0,'CREATE VIRTUAL TABLE registry_fts
  USING fts5(name, title, description, publisher, content=''registry_servers'', content_rowid=''rowid'')');
CREATE TABLE IF NOT EXISTS 'registry_fts_data'(id INTEGER PRIMARY KEY, block BLOB);
INSERT INTO registry_fts_data VALUES(1,X'');
INSERT INTO registry_fts_data VALUES(10,X'00000000000000');
CREATE TABLE IF NOT EXISTS 'registry_fts_idx'(segid, term, pgno, PRIMARY KEY(segid, term)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS 'registry_fts_docsize'(id INTEGER PRIMARY KEY, sz BLOB);
CREATE TABLE IF NOT EXISTS 'registry_fts_config'(k PRIMARY KEY, v) WITHOUT ROWID;
INSERT INTO registry_fts_config VALUES('version',4);
CREATE TABLE connectors (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  registry_name TEXT,
  url           TEXT NOT NULL,
  icon_url      TEXT,
  description   TEXT NOT NULL DEFAULT '',
  publisher     TEXT NOT NULL DEFAULT '',
  refused       TEXT,
  created_at    INTEGER NOT NULL
);
CREATE TABLE connector_accounts (
  id             TEXT PRIMARY KEY,
  connector_id   TEXT NOT NULL REFERENCES connectors(id) ON DELETE CASCADE,
  label          TEXT NOT NULL,
  identity       TEXT,
  state          TEXT NOT NULL,
  error          TEXT,
  tools_json     TEXT NOT NULL DEFAULT '[]',
  tools_at       INTEGER,
  tools_off_json TEXT NOT NULL DEFAULT '[]',
  created_at     INTEGER NOT NULL
);
CREATE TABLE connector_bindings (
  account_id TEXT NOT NULL REFERENCES connector_accounts(id) ON DELETE CASCADE,
  scope_kind TEXT NOT NULL,
  scope_id   TEXT NOT NULL DEFAULT '',
  is_on      INTEGER NOT NULL,
  PRIMARY KEY (account_id, scope_kind, scope_id)
);
CREATE TABLE connector_tools_raw (
  account_id TEXT PRIMARY KEY REFERENCES connector_accounts(id) ON DELETE CASCADE,
  tools_raw  TEXT NOT NULL
);
CREATE TABLE oauth_clients (
  issuer        TEXT NOT NULL,
  redirect_uri  TEXT NOT NULL,
  client_id     TEXT NOT NULL,
  registered_at INTEGER NOT NULL,
  PRIMARY KEY (issuer, redirect_uri)
);
CREATE TABLE vault_machines (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_call INTEGER
);
CREATE TABLE usage_tokens (
   provider    TEXT NOT NULL,
   day         TEXT NOT NULL,
   model       TEXT NOT NULL,
   input       INTEGER NOT NULL,
   output      INTEGER NOT NULL,
   cache_write INTEGER NOT NULL,
   cache_read  INTEGER NOT NULL,
   PRIMARY KEY (provider, day, model)
 );
CREATE TABLE usage_tokens_read (
   provider TEXT PRIMARY KEY,
   next_day TEXT NOT NULL
 );
CREATE TABLE workspace_rules (
           id           INTEGER PRIMARY KEY,
           workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
           number       INTEGER NOT NULL,
           body         TEXT NOT NULL,
           created_at   INTEGER NOT NULL,
           updated_at   INTEGER NOT NULL,
           UNIQUE (workspace_id, number)
         );
CREATE TABLE bot_episodes (
  session_id      TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  provider        TEXT NOT NULL,
  model           TEXT NOT NULL,
  effort          TEXT NOT NULL,
  cwd             TEXT NOT NULL,
  persona         TEXT NOT NULL,
  started_at      INTEGER NOT NULL,
  last_request_at INTEGER NOT NULL,
  context_used    INTEGER,
  context_window  INTEGER,
  base_read       INTEGER,
  cache_ttl_ms    INTEGER,
  turns           INTEGER NOT NULL,
  failed          INTEGER NOT NULL DEFAULT 0
, after_cut INTEGER);
CREATE TABLE cache_windows (
  provider   TEXT NOT NULL,
  model      TEXT NOT NULL,
  window_ms  INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (provider, model)
);
CREATE TABLE session_contexts (
  session_id      TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  used            INTEGER NOT NULL,
  context_window  INTEGER,
  auto_compact_at INTEGER,
  stale           INTEGER NOT NULL DEFAULT 0,
  updated_at      INTEGER NOT NULL
);
CREATE TABLE agent_accounts (
  id         TEXT PRIMARY KEY,
  provider   TEXT NOT NULL,
  name       TEXT NOT NULL,
  dir        TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
CREATE TABLE workspace_accounts (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider     TEXT NOT NULL,
  -- `own`, or one of agent_accounts; removing an account removes its rows.
  account_id   TEXT NOT NULL,
  PRIMARY KEY (workspace_id, provider)
);
CREATE TABLE confirmations (
  id         TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  action     TEXT NOT NULL,
  target     TEXT,
  body       TEXT,
  before     TEXT,
  state      TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  told_at    INTEGER
);
CREATE TABLE session_prompts (
  session_id   TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  conversation TEXT,
  text         TEXT NOT NULL,
  seen         TEXT NOT NULL,
  base         TEXT NOT NULL,
  updated_at   INTEGER NOT NULL
);
CREATE TABLE dream_passes (
           id          INTEGER PRIMARY KEY,
           bot_id      TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
           started_at  INTEGER NOT NULL,
           finished_at INTEGER,
           status      TEXT NOT NULL,
           error       TEXT,
           to_block    INTEGER NOT NULL,
           changes     TEXT NOT NULL DEFAULT '[]',
           dropped     INTEGER NOT NULL DEFAULT 0,
           usage       TEXT
         );
CREATE TABLE routine_reports (
           id           TEXT PRIMARY KEY,
           routine_id   TEXT NOT NULL REFERENCES routines(id) ON DELETE CASCADE,
           run_id       TEXT NOT NULL,
           routine_name TEXT NOT NULL,
           at           INTEGER NOT NULL,
           text         TEXT NOT NULL,
           told         INTEGER NOT NULL DEFAULT 0
         );
CREATE INDEX sessions_workspace_updated_idx
  ON sessions (workspace_id, updated_at DESC);
CREATE UNIQUE INDEX workspaces_path_idx ON workspaces (path);
CREATE INDEX routines_session_idx ON routines (session_id);
CREATE TRIGGER messages_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts (rowid, text) VALUES (new.rowid, new.text);
END;
CREATE TRIGGER messages_ad AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts (messages_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
END;
CREATE TRIGGER messages_au AFTER UPDATE ON messages BEGIN
  INSERT INTO messages_fts (messages_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
  INSERT INTO messages_fts (rowid, text) VALUES (new.rowid, new.text);
END;
CREATE INDEX browser_history_recent_idx ON browser_history (last_visited_at DESC);
CREATE INDEX browser_history_host_idx   ON browser_history (host);
CREATE UNIQUE INDEX remotes_endpoint ON remotes (host, port);
CREATE INDEX processes_workspace_idx ON processes (workspace_id, sort_order);
CREATE UNIQUE INDEX processes_name_idx ON processes (workspace_id, name);
CREATE INDEX sessions_parent_idx ON sessions (parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX bots_workspace_idx ON bots (workspace_id);
CREATE INDEX mailbox_pending_idx ON mailbox (to_session, at)
          WHERE claimed_at IS NULL AND delivered_at IS NULL AND disposed_at IS NULL;
CREATE INDEX mailbox_to_idx ON mailbox (to_session, at);
CREATE INDEX mailbox_from_idx ON mailbox (from_session, at);
CREATE TRIGGER registry_ai AFTER INSERT ON registry_servers BEGIN
  INSERT INTO registry_fts (rowid, name, title, description, publisher)
  VALUES (new.rowid, new.name, new.title, new.description, new.publisher);
END;
CREATE TRIGGER registry_ad AFTER DELETE ON registry_servers BEGIN
  INSERT INTO registry_fts (registry_fts, rowid, name, title, description, publisher)
  VALUES ('delete', old.rowid, old.name, old.title, old.description, old.publisher);
END;
CREATE TRIGGER registry_au AFTER UPDATE ON registry_servers BEGIN
  INSERT INTO registry_fts (registry_fts, rowid, name, title, description, publisher)
  VALUES ('delete', old.rowid, old.name, old.title, old.description, old.publisher);
  INSERT INTO registry_fts (rowid, name, title, description, publisher)
  VALUES (new.rowid, new.name, new.title, new.description, new.publisher);
END;
CREATE INDEX confirmations_session_idx ON confirmations (session_id, state);
CREATE INDEX dream_passes_bot_idx ON dream_passes (bot_id, id);
CREATE INDEX routine_reports_routine_idx ON routine_reports (routine_id, at DESC);
CREATE TRIGGER sessions_draft_ad AFTER DELETE ON sessions BEGIN
      DELETE FROM app_state WHERE key = 'draft:session:' || old.id;
    END;
PRAGMA writable_schema=OFF;
COMMIT;
