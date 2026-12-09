-- TALLY D1 schema. Amounts are base-unit / minor-unit decimal strings; times are UTC ISO-8601 strings.
-- The blockchain stays authoritative: rows here are plans, intents and reconciliation records, never custody.
PRAGMA foreign_keys = ON;

CREATE TABLE users (
  id TEXT PRIMARY KEY,                       -- 'privy:<did>' or 'wallet:<address>'
  kind TEXT NOT NULL CHECK (kind IN ('privy','wallet')),
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE TABLE wallet_links (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  network TEXT NOT NULL DEFAULT 'mainnet-beta' CHECK (network = 'mainnet-beta'),
  source TEXT NOT NULL CHECK (source IN ('privy_embedded','privy_linked','external_signed')),
  verified_at TEXT NOT NULL,
  PRIMARY KEY (user_id, address)
);
CREATE INDEX idx_wallet_links_address ON wallet_links(address);

CREATE TABLE preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  currency TEXT NOT NULL DEFAULT 'usd',
  updated_at TEXT NOT NULL
);

-- single-use signed-challenge auth for external Wallet Standard wallets
CREATE TABLE auth_challenges (
  nonce TEXT PRIMARY KEY,
  address TEXT NOT NULL,
  origin TEXT NOT NULL,
  message TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,               -- sha256 of an opaque random token
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  origin TEXT NOT NULL,
  address TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE bills (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  amount_minor TEXT NOT NULL,                -- fiat minor units (x100)
  currency TEXT NOT NULL,
  due_date TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 3 CHECK (priority BETWEEN 1 AND 5),
  recurrence TEXT NOT NULL DEFAULT 'none' CHECK (recurrence IN ('none','weekly','monthly','yearly')),
  pay_to TEXT,
  paid_at TEXT,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_bills_user ON bills(user_id, due_date);

-- earmarks are editable planning records, never locks
CREATE TABLE bill_allocations (
  bill_id TEXT NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  mint TEXT NOT NULL,
  amount_base TEXT NOT NULL,
  note TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (bill_id, mint)
);

CREATE TABLE invoices (
  id TEXT PRIMARY KEY,                       -- unguessable public id (>=128 bits)
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  memo TEXT,
  recipient TEXT NOT NULL,
  mint TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('usdc_fixed','fiat_reference')),
  usdc_base TEXT,                            -- for usdc_fixed
  fiat_amount_minor TEXT,                    -- for fiat_reference
  fiat_currency TEXT,
  reference TEXT NOT NULL UNIQUE,            -- unique on-chain reference key (Solana Pay style)
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','quoted','submitted','confirmed','expired','cancelled','exception')),
  settled_signature TEXT UNIQUE,
  expires_at TEXT NOT NULL,
  cancelled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((mode = 'usdc_fixed' AND usdc_base IS NOT NULL) OR (mode = 'fiat_reference' AND fiat_amount_minor IS NOT NULL AND fiat_currency IS NOT NULL))
);
CREATE INDEX idx_invoices_user ON invoices(user_id, created_at);

CREATE TABLE quote_snapshots (
  id TEXT PRIMARY KEY,
  invoice_id TEXT REFERENCES invoices(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('payment','earn')),
  payer TEXT NOT NULL,
  input_mint TEXT,
  required_usdc_base TEXT,
  max_input_base TEXT,
  min_out_base TEXT,
  fx_rate TEXT,                              -- CoinGecko reference fx used (fiat per USD, decimal string)
  fx_updated_at TEXT,
  slippage_bps INTEGER,
  route TEXT,
  disclosure_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- an attempt/intent binds ONE reviewed message to ONE payer; every state change is an atomic, idempotent transition
CREATE TABLE payment_attempts (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('payment','earn_deposit','earn_withdraw')),
  invoice_id TEXT REFERENCES invoices(id) ON DELETE SET NULL,
  quote_id TEXT REFERENCES quote_snapshots(id) ON DELETE SET NULL,
  payer TEXT NOT NULL,
  spec_json TEXT NOT NULL,                   -- validated intent spec (payer, recipient, mint, amounts, reference)
  message_b64 TEXT NOT NULL,                 -- the reviewed unsigned message
  message_digest TEXT NOT NULL,              -- sha256 of reviewed message bytes
  blockhash TEXT NOT NULL,
  last_valid_block_height INTEGER NOT NULL,
  lookup_tables_json TEXT NOT NULL DEFAULT '[]',
  state TEXT NOT NULL DEFAULT 'simulated' CHECK (state IN ('draft','simulated','submitted','confirmed','finalized','failed','expired','exception')),
  signature TEXT UNIQUE,
  signed_digest TEXT,
  exception_reason TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  submitted_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_attempts_invoice ON payment_attempts(invoice_id);
CREATE INDEX idx_attempts_state ON payment_attempts(state, updated_at);

CREATE TABLE transaction_receipts (
  signature TEXT PRIMARY KEY,
  attempt_id TEXT REFERENCES payment_attempts(id) ON DELETE SET NULL,
  invoice_id TEXT REFERENCES invoices(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  network TEXT NOT NULL DEFAULT 'mainnet-beta' CHECK (network = 'mainnet-beta'),
  commitment TEXT NOT NULL CHECK (commitment IN ('confirmed','finalized')),
  slot INTEGER NOT NULL,
  block_time INTEGER,
  fee_lamports TEXT NOT NULL,
  recipient_delta_base TEXT,
  payer_sol_delta_lamports TEXT,
  asset_delta_base TEXT,                     -- earn: underlying USDC delta for the owner
  share_delta_base TEXT,                     -- earn: raw fToken share delta
  verified_at TEXT NOT NULL
);

-- incoming transfers that do not settle an invoice (duplicates, partials, wrong mint, expired) are kept separately
CREATE TABLE invoice_exceptions (
  signature TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  recipient_delta_base TEXT,
  observed_at TEXT NOT NULL
);

CREATE TABLE market_observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  currency TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  reference_total_micro_usd TEXT NOT NULL,
  accessible_micro_usd TEXT NOT NULL,
  fiat_per_usd TEXT,
  summary_json TEXT NOT NULL                 -- derived metrics only; no bulk raw CoinGecko data is retained
);
CREATE INDEX idx_obs_user ON market_observations(user_id, observed_at);

CREATE TABLE notification_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX idx_notifications_user ON notification_events(user_id, created_at);

CREATE TABLE audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor TEXT,
  action TEXT NOT NULL,
  subject TEXT,
  detail TEXT                                -- redacted: never secrets, tokens or full signed transactions
);

CREATE TABLE rate_limits (
  bucket TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (bucket, window_start)
);
