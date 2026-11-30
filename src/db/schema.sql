-- MDG website schema. Applied idempotently on start-up.

CREATE TABLE IF NOT EXISTS admin_users (
  id            INTEGER PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  sid     TEXT PRIMARY KEY,
  data    TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires);

-- Quote requests and general enquiries from /contact
CREATE TABLE IF NOT EXISTS enquiries (
  id            INTEGER PRIMARY KEY,
  reference     TEXT NOT NULL UNIQUE,
  type          TEXT NOT NULL CHECK (type IN ('quote','opportunity','supplier','general')),
  name          TEXT NOT NULL,
  company       TEXT NOT NULL DEFAULT '',
  email         TEXT NOT NULL,
  phone         TEXT NOT NULL DEFAULT '',
  location      TEXT NOT NULL DEFAULT '',
  opportunity_ref TEXT NOT NULL DEFAULT '',
  message       TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','in_progress','closed')),
  notes         TEXT NOT NULL DEFAULT '',
  ip_hash       TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS enquiries_status ON enquiries(status, created_at);

-- Supplier pool applications from /suppliers/register
CREATE TABLE IF NOT EXISTS suppliers (
  id                  INTEGER PRIMARY KEY,
  reference           TEXT NOT NULL UNIQUE,
  company_name        TEXT NOT NULL,
  trading_name        TEXT NOT NULL DEFAULT '',
  registration_number TEXT NOT NULL,
  csd_number          TEXT NOT NULL DEFAULT '',
  vat_number          TEXT NOT NULL DEFAULT '',
  bbbee_level         TEXT NOT NULL DEFAULT '',
  cidb_grading        TEXT NOT NULL DEFAULT '',
  categories          TEXT NOT NULL DEFAULT '[]',   -- JSON array of category keys
  areas               TEXT NOT NULL DEFAULT '',
  contact_name        TEXT NOT NULL,
  contact_role        TEXT NOT NULL DEFAULT '',
  email               TEXT NOT NULL,
  phone               TEXT NOT NULL,
  notes_from_supplier TEXT NOT NULL DEFAULT '',
  status              TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','under_review','approved','declined')),
  admin_notes         TEXT NOT NULL DEFAULT '',
  ip_hash             TEXT NOT NULL DEFAULT '',
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS suppliers_status ON suppliers(status, created_at);

-- Private uploads (supplier documents). Never served from /public.
CREATE TABLE IF NOT EXISTS supplier_documents (
  id            INTEGER PRIMARY KEY,
  supplier_id   INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL,
  original_name TEXT NOT NULL,
  stored_name   TEXT NOT NULL UNIQUE,
  mime          TEXT NOT NULL,
  size          INTEGER NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS projects (
  id           INTEGER PRIMARY KEY,
  slug         TEXT NOT NULL UNIQUE,
  title        TEXT NOT NULL,
  category     TEXT NOT NULL CHECK (category IN ('municipal','private','procurement')),
  location     TEXT NOT NULL DEFAULT '',
  client       TEXT NOT NULL DEFAULT '',
  year         TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','in_progress')),
  summary      TEXT NOT NULL,
  scope        TEXT NOT NULL DEFAULT '',     -- one item per line
  body         TEXT NOT NULL DEFAULT '',     -- paragraphs separated by blank lines
  plan_variant INTEGER NOT NULL DEFAULT 1,
  image        TEXT NOT NULL DEFAULT '',     -- stored file name under uploads/public
  image_alt    TEXT NOT NULL DEFAULT '',
  featured     INTEGER NOT NULL DEFAULT 0,
  published    INTEGER NOT NULL DEFAULT 1,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Requests for quotation / tender notices published to the supplier pool
CREATE TABLE IF NOT EXISTS opportunities (
  id            INTEGER PRIMARY KEY,
  reference     TEXT NOT NULL UNIQUE,
  title         TEXT NOT NULL,
  category      TEXT NOT NULL DEFAULT '',
  summary       TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  requirements  TEXT NOT NULL DEFAULT '',   -- one item per line
  briefing      TEXT NOT NULL DEFAULT '',
  submit_to     TEXT NOT NULL DEFAULT '',
  closes_at     TEXT NOT NULL,              -- ISO local date-time, Africa/Johannesburg
  document      TEXT NOT NULL DEFAULT '',   -- stored file name under uploads/public
  document_name TEXT NOT NULL DEFAULT '',
  published     INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS opportunities_closes ON opportunities(published, closes_at);

-- Quotes submitted online against an opportunity. Sealed until the closing time.
CREATE TABLE IF NOT EXISTS quotes (
  id                  INTEGER PRIMARY KEY,
  reference           TEXT NOT NULL UNIQUE,
  opportunity_id      INTEGER NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  company_name        TEXT NOT NULL,
  registration_number TEXT NOT NULL,
  csd_number          TEXT NOT NULL DEFAULT '',
  contact_name        TEXT NOT NULL,
  email               TEXT NOT NULL,
  phone               TEXT NOT NULL,
  price               REAL NOT NULL,               -- total incl. VAT, as entered by the supplier
  notes               TEXT NOT NULL DEFAULT '',
  stored_name         TEXT NOT NULL UNIQUE,        -- private upload
  original_name       TEXT NOT NULL,
  size                INTEGER NOT NULL,
  status              TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','superseded')),
  outcome             TEXT NOT NULL DEFAULT '' CHECK (outcome IN ('','awarded','unsuccessful')),
  strivora_bid_id     TEXT NOT NULL DEFAULT '',
  strivora_error      TEXT NOT NULL DEFAULT '',
  ip_hash             TEXT NOT NULL DEFAULT '',
  created_at          TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS quotes_opportunity ON quotes(opportunity_id, status);

-- Sequential reference numbers per kind and year (MDG-Q-2026-0001)
CREATE TABLE IF NOT EXISTS counters (
  key   TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);

/* ------------------------------------------------------------------ */
/* Portals (version 4)                                                 */
/* ------------------------------------------------------------------ */

-- One-time links for setting a password: client invitations and password resets for both portals.
CREATE TABLE IF NOT EXISTS portal_tokens (
  id            INTEGER PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('invite','reset')),
  account_type  TEXT NOT NULL CHECK (account_type IN ('client','supplier')),
  account_id    INTEGER NOT NULL,
  token_hash    TEXT NOT NULL UNIQUE,              -- SHA-256 of the token in the link
  expires_at    TEXT NOT NULL,
  used_at       TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Client portal: organisations MDG builds for, their people, projects and progress updates.
CREATE TABLE IF NOT EXISTS clients (
  id            INTEGER PRIMARY KEY,
  name          TEXT NOT NULL,
  notes         TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS client_users (
  id            INTEGER PRIMARY KEY,
  client_id     INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL DEFAULT '',          -- empty until the invitation is accepted
  last_login_at TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS client_projects (
  id            INTEGER PRIMARY KEY,
  client_id     INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  reference     TEXT NOT NULL DEFAULT '',          -- the client's contract or order number
  name          TEXT NOT NULL,
  location      TEXT NOT NULL DEFAULT '',
  summary       TEXT NOT NULL DEFAULT '',
  stage         INTEGER NOT NULL DEFAULT 0,        -- index into projectStages
  progress      INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  health        TEXT NOT NULL DEFAULT 'on_track' CHECK (health IN ('on_track','at_risk','delayed','complete')),
  starts_on     TEXT NOT NULL DEFAULT '',
  ends_on       TEXT NOT NULL DEFAULT '',          -- planned completion
  site_contact  TEXT NOT NULL DEFAULT '',          -- MDG person the client can call
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS project_updates (
  id            INTEGER PRIMARY KEY,
  project_id    INTEGER NOT NULL REFERENCES client_projects(id) ON DELETE CASCADE,
  title         TEXT NOT NULL,
  body          TEXT NOT NULL DEFAULT '',
  stage         INTEGER NOT NULL DEFAULT 0,
  progress      INTEGER NOT NULL DEFAULT 0,
  author        TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS update_photos (
  id            INTEGER PRIMARY KEY,
  update_id     INTEGER NOT NULL REFERENCES project_updates(id) ON DELETE CASCADE,
  stored_name   TEXT NOT NULL UNIQUE,              -- private upload
  mime          TEXT NOT NULL,
  size          INTEGER NOT NULL,
  width         INTEGER NOT NULL DEFAULT 0,
  height        INTEGER NOT NULL DEFAULT 0,
  caption       TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_client_projects_client ON client_projects(client_id);
CREATE INDEX IF NOT EXISTS idx_updates_project ON project_updates(project_id, created_at);
CREATE INDEX IF NOT EXISTS idx_photos_update ON update_photos(update_id);
CREATE INDEX IF NOT EXISTS idx_tokens_account ON portal_tokens(account_type, account_id);
