import type { D1Database } from '@cloudflare/workers-types';
import { isMissingSchemaError } from './errors';
import { log } from './log';

export type SendClaim =
	| { kind: 'new' }
	| { kind: 'done'; emailId: string | null }
	| { kind: 'in_progress' }
	| { kind: 'untracked' };

const VALID_ID = /^[A-Za-z0-9-]{8,64}$/;

/**
 * Claims a send attempt id. A browser that retries after a lost response
 * gets the first attempt's result instead of sending the message again.
 */
export async function claimSend(db: D1Database, userId: string, sendId: string | undefined): Promise<SendClaim> {
	if (!sendId || !VALID_ID.test(sendId)) return { kind: 'untracked' };
	try {
		const claim = await db
			.prepare('INSERT OR IGNORE INTO send_requests (user_id, send_id) VALUES (?, ?)')
			.bind(userId, sendId)
			.run();
		if (claim.meta.changes) {
			// Ids only need to outlive a retry; keep the table small.
			await db.prepare("DELETE FROM send_requests WHERE created_at < datetime('now', '-1 day')").run();
			return { kind: 'new' };
		}
		const row = await db
			.prepare('SELECT email_id, created_at FROM send_requests WHERE user_id = ? AND send_id = ?')
			.bind(userId, sendId)
			.first<{ email_id: string | null; created_at: string }>();
		return row?.email_id ? { kind: 'done', emailId: row.email_id } : { kind: 'in_progress' };
	} catch (error) {
		if (isMissingSchemaError(error)) return { kind: 'untracked' };
		throw error;
	}
}

export async function completeSend(db: D1Database, userId: string, sendId: string, emailId: string | null): Promise<void> {
	await db
		.prepare('UPDATE send_requests SET email_id = ? WHERE user_id = ? AND send_id = ?')
		.bind(emailId ?? 'sent', userId, sendId)
		.run()
		.catch((error) => log.warn('send_request_complete_failed', { userId }, error));
}

/** The send failed before the provider took it: let a retry try again. */
export async function releaseSend(db: D1Database, userId: string, sendId: string): Promise<void> {
	await db
		.prepare('DELETE FROM send_requests WHERE user_id = ? AND send_id = ?')
		.bind(userId, sendId)
		.run()
		.catch((error) => log.warn('send_request_release_failed', { userId }, error));
}
