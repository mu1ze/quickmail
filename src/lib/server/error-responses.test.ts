import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ForbiddenError, UserInputError } from '$lib/errors';
import { ConfigError } from './errors';
import { ProviderError } from './email-provider';
import { describeFailure } from './context';

const quiet = <T>(run: () => T): T => {
	const original = console.error;
	console.error = () => {};
	try { return run(); } finally { console.error = original; }
};
const ctx = { action: 'send', userId: 'u1', requestId: 'r1' };

describe('send failures shown to people', () => {
	test('mistakes they can fix keep their message and status', () => {
		assert.deepEqual(describeFailure(new UserInputError('Add at least one recipient.'), ctx), { message: 'Add at least one recipient.', status: 400 });
		assert.deepEqual(describeFailure(new ForbiddenError('Not allowed.'), ctx), { message: 'Not allowed.', status: 403 });
	});

	test('database and unknown errors never leak their text', () => {
		const result = quiet(() => describeFailure(new Error('D1_ERROR: no such column: foo'), ctx, 'Your message could not be sent.'));
		assert.deepEqual(result, { message: 'Your message could not be sent.', status: 500 });
	});

	test('server setup and provider outages read as plain sentences', () => {
		assert.match(quiet(() => describeFailure(new ConfigError('RESEND_API_KEY is not set'), ctx)).message, /Ask your administrator/);
		assert.match(quiet(() => describeFailure(new ProviderError(503, 'missing_email_binding', 'binding EMAIL missing in wrangler.jsonc'), ctx)).message, /isn't set up/);
		assert.deepEqual(quiet(() => describeFailure(new ProviderError(429, 'rate', 'x'), ctx)).status, 503);
		assert.equal(quiet(() => describeFailure(new ProviderError(500, 'E_INTERNAL_SERVER_ERROR', 'boom'), ctx)).status, 502);
		assert.deepEqual(quiet(() => describeFailure(new ProviderError(422, 'invalid_to', 'The recipient address is invalid.'), ctx)), { message: 'The recipient address is invalid.', status: 400 });
	});

	test('failures are logged as one JSON line with the request id', () => {
		const lines: string[] = [];
		const original = console.error;
		console.error = (line: string) => lines.push(line);
		try { describeFailure(new Error('boom'), ctx); } finally { console.error = original; }
		const entry = JSON.parse(lines[0]);
		assert.equal(entry.event, 'unexpected_failure');
		assert.equal(entry.requestId, 'r1');
		assert.equal(entry.errorMessage, 'boom');
	});
});

describe('API error responses', () => {
	const event = (locals: Record<string, unknown> = {}) => ({ url: new URL('https://mail.test/api/x'), locals: { requestId: 'req-1', ...locals } }) as never;

	test('SvelteKit { message } errors become { error } with the request id', async () => {
		const { finishApiResponse } = await import('../../hooks.server');
		const res = await finishApiResponse(event(), new Response(JSON.stringify({ message: 'Not found' }), { status: 404, headers: { 'content-type': 'application/json' } }));
		assert.equal(res.status, 404);
		assert.deepEqual(await res.json(), { error: 'Not found', requestId: 'req-1' });
		assert.equal(res.headers.get('X-Request-Id'), 'req-1');
	});

	test('crashes say something generic; a missing JSON body is a 400', async () => {
		const { finishApiResponse } = await import('../../hooks.server');
		const crash = await finishApiResponse(event(), new Response(JSON.stringify({ message: 'D1_ERROR x' }), { status: 500, headers: { 'content-type': 'application/json' } }));
		assert.match((await crash.json()).error, /Something went wrong/);
		const bad = await finishApiResponse(event({ badJsonBody: true }), new Response(JSON.stringify({ message: 'x' }), { status: 500, headers: { 'content-type': 'application/json' } }));
		assert.equal(bad.status, 400);
		assert.match((await bad.json()).error, /JSON body/);
	});

	test('endpoint { error } responses pass through untouched', async () => {
		const { finishApiResponse } = await import('../../hooks.server');
		const res = await finishApiResponse(event(), new Response(JSON.stringify({ error: 'Pick one.' }), { status: 400, headers: { 'content-type': 'application/json' } }));
		assert.deepEqual(await res.json(), { error: 'Pick one.' });
	});
});

describe('fallbacks only cover a missing migration', () => {
	const failingDb = (message: string) => ({ prepare: () => ({ bind: () => ({ first: async () => { throw new Error(message); } }) }) }) as never;

	test('notification preferences use defaults before migration 0029, but an outage is an error', async () => {
		const { loadNotificationPrefs } = await import('./notification-preferences');
		assert.ok(await loadNotificationPrefs(failingDb('D1_ERROR: no such table: notification_preferences'), 'u1'));
		await assert.rejects(loadNotificationPrefs(failingDb('D1_ERROR: network connection lost'), 'u1'), /network/);
	});
});

describe('long message bodies', () => {
	test('are kept whole when they fit and cut cleanly when they do not', async () => {
		const { truncateBody } = await import('./mail-store');
		const { MAX_BODY_BYTES } = await import('./constants');
		assert.equal(truncateBody('<p>short</p>', 'html'), '<p>short</p>');
		const original = console.warn; console.warn = () => {};
		try {
			const html = '<p>' + 'x'.repeat(MAX_BODY_BYTES - 5) + '<a href="https://example.com/very-long">link</a></p>';
			const cut = truncateBody(html, 'html')!;
			assert.ok(!/<a href="[^>]*$/.test(cut.replace(/<p><em>.*$/, '')), 'never ends inside a tag');
			assert.match(cut, /too long to keep in full/);
			const multibyte = truncateBody('é'.repeat(MAX_BODY_BYTES), 'text')!;
			assert.ok(new TextEncoder().encode(multibyte).byteLength <= MAX_BODY_BYTES + 100);
			assert.ok(!multibyte.includes('�'));
		} finally { console.warn = original; }
	});
});
