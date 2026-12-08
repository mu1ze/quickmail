import { authorizeMailAction, type MailAction } from '$lib/server/api-access';
import { json, type RequestHandler } from '@sveltejs/kit';
import {
	describeFailure,
	getEmailProvider
} from '$lib/server/context';
import {
	deleteDraft,
	deleteEmailsPermanently,
	expandToThreads,
	getEmailForUser,
	listThreadMessages,
	markThreadRead,
	setEmailFlags
} from '$lib/server/mail-store';
import { resolveReplyFromAddress, sendAndStore } from '$lib/server/outbox';
import { resolvePublicOrigin } from '$lib/server/public-origin';
import { buildReferences, displaySubject } from '$lib/server/threads';
import type { OutboundAttachmentInput } from '$lib/types';
import { UserInputError } from '$lib/errors';
import { claimSend, completeSend, releaseSend } from '$lib/server/send-idempotency';
import { log } from '$lib/server/log';

type ReplyBody = {
	fromAddressId?: string;
	to?: string;
	cc?: string;
	bcc?: string;
	text?: string;
	html?: string;
	attachments?: OutboundAttachmentInput[];
	includeSignature?: boolean;
	signatureId?: string | null;
	draftId?: string;
	sendId?: string;
};

export const GET: RequestHandler = async ({ params, locals, platform, url }) => {
	const db = platform?.env.DB;
	if (!db || !locals.user) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const email = await getEmailForUser(db, locals.user.id, params.id!);
	if (!email) {
		return json({ error: 'Not found' }, { status: 404 });
	}

	const paged = url.searchParams.has('before');
	// Reading through an API key (mail:read) must not change read state, and
	// loading older pages isn't opening the conversation.
	if (locals.authMethod === 'session' && !paged) await markThreadRead(db, locals.user.id, email);
	// Same page size as the reader: 20 messages, plus one to know if more exist.
	const loaded = await listThreadMessages(
		db,
		locals.user.id,
		email,
		paged ? { limit: 21, before: url.searchParams.get('before')! } : { limit: 21 }
	);
	const hasOlder = loaded.length > 20;
	const messages = hasOlder ? loaded.slice(1) : loaded;

	return json({
		hasOlder,
		threadId: email.thread_id ?? email.id,
		subject: displaySubject(messages[0]?.subject ?? email.subject),
		messages
	});
};

/** Flag toggles from the list and the reader — applied to the whole thread. */
export const PATCH: RequestHandler = async ({ params, request, locals, platform }) => {
	const db = platform?.env.DB;
	if (!db || !locals.user) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const body = (await request.json()) as {
		isRead?: boolean;
		isStarred?: boolean;
		isPinned?: boolean;
		isArchived?: boolean;
		isSpam?: boolean;
		trashed?: boolean;
		snoozedUntil?: string | null;
		/** Set to limit the change to this one message instead of the thread. */
		messageOnly?: boolean;
	};

	if (locals.authMethod === 'api_token') {
		const actions: MailAction[] = [];
		for (const [field, action] of [
			['isRead', 'read'],
			['isStarred', 'star'],
			['isPinned', 'pin'],
			['isArchived', 'archive'],
			['isSpam', 'spam'],
			['snoozedUntil', 'snooze'],
			['trashed', 'trash']
		] as const) {
			if (body[field] !== undefined) actions.push(action);
		}
		for (const action of actions) {
			const access = authorizeMailAction({
				action,
				authMethod: 'api_token',
				scopes: locals.apiScopes
			});
			if (!access.ok) return json({ error: access.error }, { status: access.status });
		}
	}

	const ids = body.messageOnly
		? [params.id!]
		: await expandToThreads(db, locals.user.id, [params.id!]);

	let changed: number;
	try {
		changed = await setEmailFlags(db, locals.user.id, ids, {
			isRead: body.isRead,
			isStarred: body.isStarred,
			isPinned: body.isPinned,
			isArchived: body.isArchived,
			isSpam: body.isSpam,
			trashed: body.trashed,
			snoozedUntil: body.snoozedUntil
		});
	} catch (error) {
		if (error instanceof UserInputError) return json({ error: error.message }, { status: 400 });
		throw error;
	}

	if (changed === 0) {
		return json({ error: 'Not found' }, { status: 404 });
	}

	return json({ ok: true });
};

export const DELETE: RequestHandler = async ({ params, locals, platform }) => {
	const db = platform?.env.DB;
	if (!db || !locals.user) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	if (locals.authMethod === 'api_token') {
		const access = authorizeMailAction({
			action: 'delete',
			authMethod: 'api_token',
			scopes: locals.apiScopes
		});
		if (!access.ok) return json({ error: access.error }, { status: access.status });
	}
	const ids = await expandToThreads(db, locals.user.id, [params.id!]);
	const removed = await deleteEmailsPermanently(db, platform?.env.ATTACHMENTS, locals.user.id, ids);

	if (removed === 0) {
		return json({ error: 'Not found' }, { status: 404 });
	}

	return json({ ok: true });
};

export const POST: RequestHandler = async ({ params, request, locals, platform, url }) => {
	const db = platform?.env.DB;
	const bucket = platform?.env.ATTACHMENTS;
	if (!db || !bucket || !locals.user) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const original = await getEmailForUser(db, locals.user.id, params.id!);
	if (!original) {
		return json({ error: 'Not found' }, { status: 404 });
	}

	const body = (await request.json()) as ReplyBody;
	if (!body.text?.trim() && !body.html?.trim() && !body.attachments?.length) {
		return json({ error: 'Write a message or attach a file before sending.' }, { status: 400 });
	}

	const subject = /^re:/i.test(original.subject) ? original.subject : `Re: ${original.subject}`;
	// Default reply goes to the other party; the composer can add Cc/Bcc or switch to reply-all.
	const to =
		body.to?.trim() || (original.direction === 'inbound' ? original.from_addr : original.to_addr);

	// Reply from the mailbox that received the original. Catch-all mail uses
	// that exact recipient when the user can send on the domain.
	const fromAddress = body.fromAddressId
		? undefined
		: await resolveReplyFromAddress(db, locals.user, original);

	const claim = await claimSend(db, locals.user.id, body.sendId);
	if (claim.kind === 'done') return json({ ok: true, id: claim.emailId === 'sent' ? null : claim.emailId, duplicate: true });
	if (claim.kind === 'in_progress') return json({ error: 'This message is already being sent.' }, { status: 409 });
	const tracked = claim.kind === 'new' ? body.sendId! : null;

	try {
		const provider = getEmailProvider(platform);
		const { emailId, warnings } = await sendAndStore(
			{ DB: db, ATTACHMENTS: bucket },
			provider,
			locals.user,
			{
				fromAddressId: body.fromAddressId,
				fromAddress,
				to,
				cc: body.cc,
				bcc: body.bcc,
				subject,
				text: body.text,
				html: body.html,
				inReplyTo: original.message_id,
				// Carry the chain forward so the recipient's client — and ours,
				// when they answer — keeps the conversation together.
				references: buildReferences(original.references_header, original.message_id),
				replyToEmailId: original.id,
				attachments: body.attachments,
				includeSignature: body.includeSignature,
				signatureId: 'signatureId' in body ? body.signatureId : undefined,
				origin: resolvePublicOrigin(platform?.env, url.origin)
			}
		);

		// The reply is delivered: failing to tidy its draft must not read as a failed send.
		if (body.draftId) {
			try { await deleteDraft(db, locals.user.id, body.draftId, bucket); }
			catch (cleanupError) { log.warn('draft_cleanup_failed', { draftId: body.draftId }, cleanupError); }
		}

		if (tracked) await completeSend(db, locals.user.id, tracked, emailId);
		return json({
			ok: true,
			id: emailId,
			...(warnings.length ? { warning: warnings.join(' ') } : {})
		});
	} catch (error) {
		if (tracked) await releaseSend(db, locals.user.id, tracked);
		const failure = describeFailure(error, { action: 'reply', userId: locals.user.id, requestId: locals.requestId }, 'Your reply could not be sent. Please try again in a moment.');
		return json({ error: failure.message }, { status: failure.status });
	}
};
