-- Per-user sending preferences: how long "Undo" stays available after Send.
CREATE TABLE mail_preferences (
	user_id TEXT PRIMARY KEY,
	undo_send_seconds INTEGER NOT NULL DEFAULT 10,
	updated_at TEXT NOT NULL DEFAULT (datetime('now')),
	FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
