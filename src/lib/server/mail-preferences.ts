import type { D1Database } from '@cloudflare/workers-types';
import { DEFAULT_UNDO_SEND_SECONDS, isUndoSendChoice, sanitizeUndoSendSeconds } from '$lib/undo-send';
import { isMissingSchemaError } from './errors';
import { log } from './log';

/** The default when nothing is saved yet, or before migration 0035 has run. */
export async function loadUndoSendSeconds(db: D1Database, userId: string): Promise<number> {
	try {
		const row = await db
			.prepare('SELECT undo_send_seconds FROM mail_preferences WHERE user_id = ?')
			.bind(userId)
			.first<{ undo_send_seconds: number }>();
		return row ? sanitizeUndoSendSeconds(row.undo_send_seconds) : DEFAULT_UNDO_SEND_SECONDS;
	} catch (error) {
		if (isMissingSchemaError(error)) return DEFAULT_UNDO_SEND_SECONDS;
		// The undo time is a convenience: log the outage but don't block the page.
		log.error('undo_send_setting_unavailable', { userId }, error);
		return DEFAULT_UNDO_SEND_SECONDS;
	}
}

export async function saveUndoSendSeconds(db: D1Database, userId: string, seconds: unknown): Promise<number> {
	if (!isUndoSendChoice(seconds)) throw new RangeError('Pick one of the undo choices.');
	await db
		.prepare(
			`INSERT INTO mail_preferences (user_id, undo_send_seconds) VALUES (?, ?)
			 ON CONFLICT(user_id) DO UPDATE SET undo_send_seconds = excluded.undo_send_seconds, updated_at = datetime('now')`
		)
		.bind(userId, seconds)
		.run();
	return seconds;
}
