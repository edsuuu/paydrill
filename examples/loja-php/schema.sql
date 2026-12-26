CREATE TABLE IF NOT EXISTS orders (
    reference TEXT PRIMARY KEY,
    amount INTEGER NOT NULL,
    charge_id TEXT,
    credited INTEGER NOT NULL DEFAULT 0,
    refunded INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS processed_events (
    id TEXT PRIMARY KEY
);
