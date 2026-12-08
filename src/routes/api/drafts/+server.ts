import { json, type RequestHandler } from '@sveltejs/kit';
import { resolveFromAddress } from '$lib/server/outbox';
import { saveDraft } from '$lib/server/mail-store';
import { replaceDraftAttachments } from '$lib/server/attachments';
import { validateAttachmentInputs } from '$lib/utils/attachment-input';
import type { OutboundAttachmentInput } from '$lib/types';
import { describeFailure } from '$lib/server/context';

type DraftBody = {
	id?: string;
	fromAddressId?: string;
	to?: string;
	cc?: string;
	bcc?: string;
	subject?: string;
	text?: string;
	html?: string;
	attachments?: OutboundAttachmentInput[];
	replyToEmailId?: string;
};

/** Create or update a draft. Drafts never touch Resend. */
export const POST: RequestHandler = async ({ request, locals, platform }) => {
	const db = platform?.env.DB;
	if (!db || !locals.user) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}
	let savedId: string | null = null;

	try {
		const body = (await request.json()) as DraftBody;
		if (body.attachments !== undefined) {
			validateAttachmentInputs(body.attachments);
			if (!platform?.env.ATTACHMENTS) throw new Error('Attachment storage unavailable');
		}
		const from = await resolveFromAddress(db, locals.user, body.fromAddressId);

		const id = await saveDraft(db, locals.user.id, {
			id: body.id,
			from: from.address,
			to: body.to?.trim() ?? '',
			cc: body.cc?.trim() || null,
			bcc: body.bcc?.trim() || null,
			subject: body.subject?.trim() ?? '',
			bodyText: body.text ?? null,
			bodyHtml: body.html ?? null,
			domainId: from.domain_id,
			replyToEmailId: body.replyToEmailId ?? null
		});
		savedId = id;
		if (body.attachments !== undefined) {
			await replaceDraftAttachments(db, platform!.env.ATTACHMENTS, id, body.attachments);
		}

		return json({ ok: true, id });
	} catch (error) {
		const failure = describeFailure(error, { action: 'save_draft', userId: locals.user.id, requestId: locals.requestId }, 'Your draft could not be saved. Please try again in a moment.');
		return json({ error: failure.message, ...(savedId ? { id: savedId } : {}) }, { status: failure.status });
	}
};
