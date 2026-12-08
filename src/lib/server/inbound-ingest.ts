import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import { insertAttachmentBytes } from './attachments';
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS_PER_EMAIL } from './constants';
import { log } from './log';

export type IngestState = 'storing' | 'attachments_missing' | null;

/** Code here must keep receiving mail even before migration 0036 is applied. */
function missingSchema(error: unknown): boolean {
	return error instanceof Error && /no such (column|table)/i.test(error.message);
}

/** An inbound message already stored under this provider id, and whether it finished. */
export async function findStoredInbound(
	db: D1Database,
	providerId: string
): Promise<{ id: string; userId: string; ingestState: IngestState } | null> {
	try {
		const row = await db
			.prepare('SELECT id, user_id, ingest_state FROM emails WHERE provider_id = ? LIMIT 1')
			.bind(providerId)
			.first<{ id: string; user_id: string; ingest_state: IngestState }>();
		return row ? { id: row.id, userId: row.user_id, ingestState: row.ingest_state } : null;
	} catch (error) {
		if (!missingSchema(error)) throw error;
		const row = await db
			.prepare('SELECT id, user_id FROM emails WHERE provider_id = ? LIMIT 1')
			.bind(providerId)
			.first<{ id: string; user_id: string }>();
		return row ? { id: row.id, userId: row.user_id, ingestState: null } : null;
	}
}

export async function setIngestState(db: D1Database, emailId: string, state: IngestState): Promise<void> {
	try {
		await db.prepare('UPDATE emails SET ingest_state = ? WHERE id = ?').bind(state, emailId).run();
	} catch (error) {
		if (!missingSchema(error)) throw error;
		log.warn('ingest_state_unavailable', { emailId, hint: 'apply migration 0036' });
	}
}

/** Ids among these whose attachments couldn't all be stored, for a note in the reader. */
export async function listMissingAttachmentIds(db: D1Database, emailIds: string[]): Promise<string[]> {
	if (!emailIds.length) return [];
	try {
		const { results } = await db
			.prepare(
				`SELECT id FROM emails WHERE ingest_state = 'attachments_missing' AND id IN (${emailIds.map(() => '?').join(',')})`
			)
			.bind(...emailIds)
			.all<{ id: string }>();
		return results.map((row) => row.id);
	} catch (error) {
		if (missingSchema(error)) return [];
		throw error;
	}
}

export type InboundAttachment = {
	filename: string;
	type: string;
	contentId?: string | null;
	disposition?: string | null;
	/** Declared size when known up front (skips oversized downloads). */
	size?: number | null;
	load: () => Promise<Uint8Array | null>;
};

const ATTEMPTS = 3;

/**
 * Stores each attachment not already stored for this message, retrying
 * briefly. Safe to run again on a redelivery: finished files are skipped.
 * Returns how many could not be stored.
 */
export async function storeAttachmentsResumable(
	env: { DB: D1Database; ATTACHMENTS: R2Bucket },
	emailId: string,
	attachments: InboundAttachment[],
	context: Record<string, unknown> = {}
): Promise<number> {
	const { results } = await env.DB
		.prepare('SELECT filename, size_bytes FROM email_attachments WHERE email_id = ?')
		.bind(emailId)
		.all<{ filename: string; size_bytes: number }>();
	const stored = new Map<string, number>();
	for (const row of results) {
		const key = `${row.filename}:${row.size_bytes}`;
		stored.set(key, (stored.get(key) ?? 0) + 1);
	}

	let missing = 0;
	for (const attachment of attachments.slice(0, MAX_ATTACHMENTS_PER_EMAIL)) {
		if (attachment.size && attachment.size > MAX_ATTACHMENT_BYTES) {
			log.warn('inbound_attachment_too_large', { ...context, emailId, size: attachment.size });
			continue;
		}
		let done = false;
		for (let attempt = 1; attempt <= ATTEMPTS && !done; attempt++) {
			try {
				const bytes = await attachment.load();
				if (!bytes || bytes.byteLength === 0 || bytes.byteLength > MAX_ATTACHMENT_BYTES) {
					done = true;
					break;
				}
				const key = `${attachment.filename}:${bytes.byteLength}`;
				const already = stored.get(key) ?? 0;
				if (already > 0) {
					stored.set(key, already - 1);
					done = true;
					break;
				}
				await insertAttachmentBytes(env.DB, env.ATTACHMENTS, emailId, { ...attachment, bytes });
				done = true;
			} catch (error) {
				if (attempt === ATTEMPTS) log.error('inbound_attachment_failed', { ...context, emailId, attempt }, error);
			}
		}
		if (!done) missing++;
	}
	return missing;
}
