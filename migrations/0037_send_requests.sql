-- One row per send attempt id, so a retried request can't send the same message twice.
CREATE TABLE send_requests (
	user_id TEXT NOT NULL,
	send_id TEXT NOT NULL,
	email_id TEXT,
	created_at TEXT NOT NULL DEFAULT (datetime('now')),
	PRIMARY KEY (user_id, send_id),
	FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
