CREATE TABLE IF NOT EXISTS sarang_card_projects (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  revision INTEGER NOT NULL,
  updated INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sarang_card_sessions (
  token TEXT PRIMARY KEY,
  expires INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sarang_card_login_attempts (
  client TEXT PRIMARY KEY,
  failures INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
