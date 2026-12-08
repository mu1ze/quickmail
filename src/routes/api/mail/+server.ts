import { json, type RequestHandler } from '@sveltejs/kit';
import {
	describeFailure,
	getEmailProvider
} from '$lib/server/context';
import { deleteDraft, listMailbox } from '$lib/server/mail-store';
import { sendAndStore } from '$lib/server/outbox';
import { resolvePublicOrigin } from '$lib/server/public-origin';
import type { MailboxView, OutboundAttachmentInput } from '$lib/types';
import { claimSend, completeSend, releaseSend } from '$lib/server/send-idempotency';
import { log } from '$lib/server/log';

type SendMailBody = {
	/** Set when the composer was editing a draft — it is removed once sent. */
	draftId?: string;
	fromAddressId?: string;
	to?: string;
	cc?: string;
	bcc?: string;
	subject?: string;
	text?: string;
	html?: string;
	attachments?: OutboundAttachmentInput[];
	signatureId?: string | null;
	sendId?: string;
};

function mailboxView(url: URL): MailboxView {
	const view = url.searchParams.get('view');
	switch (view) {
		case 'inbox':
		case 'starred':
		case 'drafts':
		case 'sent':
		case 'later':
		case 'trash':
		case 'all':
		case 'spam':
			return view;
		default:
			break;
	}

	// PR #9 documented `?direction=` on the flat list; keep that working.
	const direction = url.searchParams.get('direction');
	switch (direction) {
		case 'outbound':
			return 'sent';
		case 'inbound':
			return 'inbox';
		default:
			return 'inbox';
	}
}

export const GET: RequestHandler = async ({ locals, platform, url }) => {
	const db = platform?.env.DB;
	if (!db || !locals.user) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const mailbox = await listMailbox(db, locals.user.id, {
		labelId: url.searchParams.get('label') ?? undefined,
		view: mailboxView(url),
		domainId: locals.activeDomainId,
		category: url.searchParams.get('category') ?? '',
		needs: url.searchParams.get('needs') ?? '',
		q: url.searchParams.get('q'),
		unreadOnly: url.searchParams.get('unread') === '1',
		starredOnly: url.searchParams.get('starred') === '1',
		attachmentsOnly: url.searchParams.get('attachments') === '1',
		page: Number(url.searchParams.get('page')) || 1
	});

	return json(mailbox);
};

export const POST: RequestHandler = async ({ request, locals, platform, url }) => {
	const db = platform?.env.DB;
	const bucket = platform?.env.ATTACHMENTS;
	if (!db || !bucket || !locals.user) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const body = (await request.json()) as SendMailBody;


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
				to: body.to ?? '',
				cc: body.cc,
				bcc: body.bcc,
				subject: body.subject ?? '',
				text: body.text,
				html: body.html,
				attachments: body.attachments,
				origin: resolvePublicOrigin(platform?.env, url.origin),
				signatureId: body.signatureId
			}
		);

		// The mail is already delivered: failing to tidy the draft must not read as a failed send.
		if (body.draftId) {
			try { await deleteDraft(db, locals.user.id, body.draftId, bucket); }
			catch (cleanupError) { log.warn('draft_cleanup_failed', { draftId: body.draftId }, cleanupError); }
		}

		if (tracked) await completeSend(db, locals.user.id, tracked, emailId);
		return json({ ok: true, id: emailId, ...(warnings.length ? { warning: warnings.join(' ') } : {}) });
	} catch (error) {
		if (tracked) await releaseSend(db, locals.user.id, tracked);
		const failure = describeFailure(error, { action: 'send', userId: locals.user.id, requestId: locals.requestId }, 'Your message could not be sent. Please try again in a moment.');
		return json({ error: failure.message }, { status: failure.status });
	}
};
