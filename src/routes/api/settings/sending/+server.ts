import { json, type RequestHandler } from '@sveltejs/kit';
import { loadUndoSendSeconds, saveUndoSendSeconds } from '$lib/server/mail-preferences';

export const GET: RequestHandler = async ({ locals, platform }) => {
	const db = platform?.env.DB;
	if (!db || !locals.user) return json({ error: 'Unauthorized' }, { status: 401 });
	return json({ undoSendSeconds: await loadUndoSendSeconds(db, locals.user.id) });
};

export const PUT: RequestHandler = async ({ request, locals, platform }) => {
	const db = platform?.env.DB;
	if (!db || !locals.user) return json({ error: 'Unauthorized' }, { status: 401 });
	if (locals.authMethod !== 'session') {
		return json({ error: 'Sign in with a browser session to change sending settings.' }, { status: 403 });
	}
	let body: { undoSendSeconds?: unknown };
	try {
		body = await request.json();
	} catch {
		return json({ error: 'Invalid JSON' }, { status: 400 });
	}
	try {
		return json({ undoSendSeconds: await saveUndoSendSeconds(db, locals.user.id, body?.undoSendSeconds) });
	} catch (error) {
		if (error instanceof RangeError) return json({ error: error.message }, { status: 400 });
		return json({ error: 'Could not save. The database may need migration 0035.' }, { status: 500 });
	}
};
