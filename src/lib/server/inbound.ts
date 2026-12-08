import { inboundAnalysisMetadata } from './subq';
import { dispatchAnalysis, type AnalysisEnv } from './mail-analysis-jobs';
import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import type { DeliveryStatus } from '$lib/types';
import { findStoredInbound, setIngestState, storeAttachmentsResumable } from './inbound-ingest';
import { log } from './log';
import { collectInboundRecipients, parseEmailAddress, senderDisplayName } from './email-address';
import { recordUnroutedEmail, resolveInboundRoute } from './domains';
import { insertEmail, updateEmailStatusByProviderId } from './mail-store';
import { scheduleNewMailNotification, type PushNotificationEnv } from './push-notifications';
import type { ResendClient } from './resend';
import { applyCalendarMail } from './calendar-invites';

export type ResendWebhookEvent = {
	type: string;
	created_at?: string;
	data?: Record<string, unknown>;
};

export type WebhookOutcome = {
	handled: boolean;
	note: string;
};

type InboundEnv = PushNotificationEnv & AnalysisEnv & { ATTACHMENTS: R2Bucket };

/** Resend delivery events → the status we display on a sent message. */
const STATUS_BY_EVENT: Record<string, DeliveryStatus> = {
	'email.sent': 'sent',
	'email.delivered': 'delivered',
	'email.delivery_delayed': 'delayed',
	'email.bounced': 'bounced',
	'email.complained': 'complained',
	'email.failed': 'failed'
};

export async function handleResendWebhook(
	event: ResendWebhookEvent,
	env: InboundEnv,
	client: ResendClient
): Promise<WebhookOutcome> {
	if (event.type === 'email.received') {
		return handleInboundEmail(event, env, client);
	}

	const status = STATUS_BY_EVENT[event.type];
	if (status) {
		return handleDeliveryStatus(event, env.DB, status);
	}

	return { handled: false, note: `Ignored event type ${event.type}` };
}

async function handleDeliveryStatus(
	event: ResendWebhookEvent,
	db: D1Database,
	status: DeliveryStatus
): Promise<WebhookOutcome> {
	const providerId = readString(event.data?.email_id);
	if (!providerId) {
		return { handled: false, note: 'Delivery event without email_id' };
	}

	const detail =
		readString((event.data?.bounce as Record<string, unknown> | undefined)?.message) ??
		readString((event.data?.bounce as Record<string, unknown> | undefined)?.subType) ??
		readString(event.data?.reason) ??
		null;

	await updateEmailStatusByProviderId(db, providerId, status, detail);
	return { handled: true, note: `Marked ${providerId} as ${status}` };
}

async function handleInboundEmail(
	event: ResendWebhookEvent,
	env: InboundEnv,
	client: ResendClient
): Promise<WebhookOutcome> {
	const providerId = readString(event.data?.email_id);
	if (!providerId) {
		return { handled: false, note: 'email.received without email_id' };
	}

	const existing = await findStoredInbound(env.DB, providerId);
	if (existing && !existing.ingestState) {
		return { handled: true, note: `Already stored ${providerId}` };
	}
	if (existing) {
		// A previous attempt stopped part-way: finish its attachments.
		await finishResendAttachments(env, client, providerId, existing.id);
		return { handled: true, note: `Resumed ${providerId}` };
	}

	// Webhooks carry metadata only — the body and attachments come from the API.
	const received = await client.getReceivedEmail(providerId, 'cid');

	const recipients = collectInboundRecipients({
		received_for: (event.data?.received_for as string[] | undefined) ?? received.received_for,
		to: received.to,
		cc: received.cc,
		bcc: received.bcc
	});

	const fromHeader = Object.entries(received.headers ?? {}).find(([key]) => key.toLowerCase() === 'from')?.[1];
	const from = parseEmailAddress(received.from || fromHeader || '');
	const subject = received.subject?.trim() || '(no subject)';
	const route = await resolveInboundRoute(env.DB, recipients);

	if (!route) {
		await recordUnroutedEmail(env.DB, {
			providerId,
			from,
			to: recipients.join(', ') || '(unknown)',
			subject,
			reason: 'No matching address and no catch-all for this domain'
		});
		return { handled: true, note: `Stored ${providerId} as unrouted` };
	}

	const emailId = await insertEmail(env.DB, {
		userId: route.userId,
		direction: 'inbound',
		from,
		fromName: senderDisplayName(received.from, from) ?? senderDisplayName(fromHeader, from),
		to: route.address,
		cc: received.cc?.join(', ') || null,
		subject,
		bodyText: received.text,
		bodyHtml: received.html,
		messageId: received.message_id ?? null,
		inReplyTo: received.headers?.['in-reply-to'] ?? null,
		// The whole chain, not just the direct parent: a reply to something we
		// sent references a Message-ID Resend never handed back to us, but the
		// chain still carries the message that started the conversation.
		references: received.headers?.['references'] ?? null,
		domainId: route.domainId,
		providerId,
		analysisMetadata: inboundAnalysisMetadata(received.headers ?? {}, 'resend', { visibleTo: received.to, visibleCc: received.cc })
	});

	await setIngestState(env.DB, emailId, 'storing');
	await finishResendAttachments(env, client, providerId, emailId);
	await applyCalendarMail(env, route.userId, emailId);
	const analysis = dispatchAnalysis(env, route.userId, emailId).catch((error) => log.warn('analysis_dispatch_failed', { emailId }, error));
	if (env.waitUntil) env.waitUntil(analysis); else await analysis;
	await scheduleNewMailNotification(env, {
		emailId,
		userId: route.userId,
		from,
		subject
	});

	return {
		handled: true,
		note: `Delivered ${providerId} to ${route.address}${route.viaCatchall ? ' (catch-all)' : ''}`
	};
}

/**
 * Listing failures throw, so the webhook answers non-2xx and Resend retries;
 * the retry resumes here instead of skipping the message as a duplicate.
 */
async function finishResendAttachments(
	env: InboundEnv,
	client: ResendClient,
	providerId: string,
	emailId: string
): Promise<void> {
	const attachments = await client.listReceivedAttachments(providerId);
	const missing = await storeAttachmentsResumable(
		env,
		emailId,
		attachments
			.filter((attachment) => attachment.download_url)
			.map((attachment) => ({
				filename: attachment.filename || 'attachment',
				type: attachment.content_type || 'application/octet-stream',
				contentId: attachment.content_id,
				disposition: attachment.content_disposition,
				size: attachment.size,
				load: () => client.downloadAttachment(attachment.download_url!)
			})),
		{ provider: 'resend', providerId }
	);
	await setIngestState(env.DB, emailId, missing ? 'attachments_missing' : null);
}

/** Resend retries on non-2xx, so record ids we've already processed. */
export async function claimWebhookEvent(
	db: D1Database,
	eventId: string,
	type: string
): Promise<boolean> {
	const result = await db
		.prepare('INSERT OR IGNORE INTO webhook_events (id, type) VALUES (?, ?)')
		.bind(eventId, type)
		.run();

	return (result.meta?.changes ?? 0) > 0;
}

function readString(value: unknown): string | null {
	return typeof value === 'string' && value.trim() ? value.trim() : null;
}
