import type { LayoutServerLoad } from './$types';
import { getMailboxCounts } from '$lib/server/mail-store';
import type { MailboxCounts } from '$lib/types';
import { listMailLabels } from '$lib/server/mail-labels';
import { readVapidConfiguration } from '$lib/server/push-notifications';
import { browserSessions } from '$lib/server/browser-accounts';
import { loadUndoSendSeconds } from '$lib/server/mail-preferences';
import { analysisEnabled } from '$lib/server/mail-analysis-store';
import { DEFAULT_UNDO_SEND_SECONDS } from '$lib/undo-send';

const EMPTY_COUNTS: MailboxCounts = {
	inbox: 0,
	inbox_unread: 0,
	starred: 0,
	drafts: 0,
	sent: 0,
	later: 0,
	trash: 0
};

export const load: LayoutServerLoad = async ({ locals, platform, depends, cookies }) => {
	const db = platform?.env.DB;
	// Refreshed on its own when a page changes read state outside a load.
	depends('app:mailbox-counts');

	// The sidebar shows these on every page, so they load with the shell —
	// in parallel, since each is its own database round trip.
	const signedIn = Boolean(db && locals.user);
	const [counts, accounts, labels, undoSendSeconds, analysisOn] = await Promise.all([
		signedIn ? getMailboxCounts(db!, locals.user!.id, locals.activeDomainId) : EMPTY_COUNTS,
		db && locals.authMethod !== 'api_token'
			? browserSessions(db, cookies).then((sessions) => sessions.map(({ user }) => ({ id: user.id, name: user.name, email: user.email })))
			: [],
		signedIn ? listMailLabels(db!, locals.user!.id) : [],
		signedIn ? loadUndoSendSeconds(db!, locals.user!.id) : DEFAULT_UNDO_SEND_SECONDS,
		// Smart sorting powers categories and "needs attention"; hide those when it's off.
		signedIn && platform?.env.SUBQ_API_KEY ? analysisEnabled(db!, locals.user!.id).catch(() => false) : false
	]);

	return {
		accounts,
		labels,
		user: locals.user,
		domains: locals.domains,
		addresses: locals.addresses,
		activeDomainId: locals.activeDomainId,
		counts,
		undoSendSeconds,
		analysisOn,
		// Lets the inbox offer to turn on notifications without a trip to Settings.
		pushPublicKey: platform?.env ? (readVapidConfiguration(platform.env)?.publicKey ?? null) : null
	};
};
