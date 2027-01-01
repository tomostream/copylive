-- CopyLive D1 Schema (SQLite at the edge)
CREATE TABLE IF NOT EXISTS streamers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  x_handle TEXT,
  platform TEXT NOT NULL,
  channel_url TEXT,
  channels_json TEXT NOT NULL DEFAULT '[]',
  chains_json TEXT NOT NULL DEFAULT '[]',
  avatar_url TEXT,
  followers INTEGER,
  is_live INTEGER NOT NULL DEFAULT 0,
  viewers INTEGER,
  stream_title TEXT,
  live_started_at INTEGER,
  last_live_at INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS wallets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  streamer_id TEXT NOT NULL,
  chain TEXT NOT NULL,
  address TEXT NOT NULL,
  last_cursor TEXT,
  last_polled_at INTEGER NOT NULL DEFAULT 0,
  backfilled_to INTEGER NOT NULL DEFAULT 0,
  UNIQUE(chain, address)
);

CREATE TABLE IF NOT EXISTS trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chain TEXT NOT NULL,
  tx_sig TEXT NOT NULL,
  streamer_id TEXT NOT NULL,
  wallet TEXT NOT NULL,
  side TEXT NOT NULL,
  token_address TEXT NOT NULL,
  token_symbol TEXT,
  token_amount REAL NOT NULL DEFAULT 0,
  quote_symbol TEXT,
  quote_amount REAL NOT NULL DEFAULT 0,
  usd_value REAL NOT NULL DEFAULT 0,
  ts INTEGER NOT NULL,
  during_live INTEGER NOT NULL DEFAULT 0,
  UNIQUE(chain, tx_sig)
);

CREATE TABLE IF NOT EXISTS stream_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  streamer_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  channel TEXT,
  title TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  peak_viewers INTEGER NOT NULL DEFAULT 0,
  last_seen_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS pnl_daily (
  streamer_id TEXT NOT NULL,
  day TEXT NOT NULL,
  chain TEXT NOT NULL,
  buy_usd REAL NOT NULL DEFAULT 0,
  sell_usd REAL NOT NULL DEFAULT 0,
  realized_pnl_usd REAL NOT NULL DEFAULT 0,
  volume_usd REAL NOT NULL DEFAULT 0,
  trades_count INTEGER NOT NULL DEFAULT 0,
  buys_count INTEGER NOT NULL DEFAULT 0,
  sells_count INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (streamer_id, day, chain)
);

CREATE TABLE IF NOT EXISTS submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  platform TEXT NOT NULL,
  channel_url TEXT NOT NULL,
  x_handle TEXT,
  wallets_json TEXT NOT NULL,
  evidence_url TEXT,
  notes TEXT,
  ip_hash TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS kv_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_wallets_streamer ON wallets(streamer_id);
CREATE INDEX IF NOT EXISTS idx_wallets_polled ON wallets(last_polled_at);
CREATE INDEX IF NOT EXISTS idx_trades_streamer_ts ON trades(streamer_id, ts DESC);
CREATE INDEX IF NOT EXISTS idx_trades_ts ON trades(ts DESC);
CREATE INDEX IF NOT EXISTS idx_trades_chain_ts ON trades(chain, ts DESC);
CREATE INDEX IF NOT EXISTS idx_trades_streamer_token ON trades(streamer_id, token_address, ts ASC);
CREATE INDEX IF NOT EXISTS idx_sessions_streamer_started ON stream_sessions(streamer_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_open ON stream_sessions(streamer_id, ended_at);
CREATE INDEX IF NOT EXISTS idx_pnl_daily_day ON pnl_daily(day);
CREATE INDEX IF NOT EXISTS idx_submissions_status ON submissions(status, created_at DESC);
