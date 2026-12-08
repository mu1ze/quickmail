/// <reference path="../../../node_modules/bun-types/sqlite.d.ts" />
import { Database } from 'bun:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import type { User } from '$lib/types';
import type { EmailProvider } from './email-provider';
import { sendAndStore } from './outbox';
import { handleCloudflareInbound } from './cloudflare-inbound';

let sqlite: Database;
let db: D1Database;
/** How many INSERT INTO emails statements to fail before letting writes through. */
let failEmailInserts = 0;
let sends: number;

const user: User = { id: 'owner', email: 'owner@example.com', name: 'Owner', is_admin: true, created_at: '2026-01-01T00:00:00.000Z' };
const bucket = (fail = false) => ({ put: async () => { if (fail) throw new Error('r2 down'); } }) as unknown as R2Bucket;
const provider: EmailProvider = {
	kind: 'cloudflare',
	async send() { sends++; return { providerId: `prov-${sends}` }; },
	async listDomains() { return []; }, async getDomain() { throw new Error('unused'); }, async resolveDomain() { throw new Error('unused'); }
};
const compose = { to: 'friend@example.org', subject: 'Hello', text: 'Hi there', includeSignature: false };
const sentRows = () => sqlite.query<{ provider_id: string }, []>("SELECT provider_id FROM emails WHERE direction='outbound'").all();

beforeEach(() => {
	sqlite = new Database(':memory:');
	sqlite.exec('PRAGMA foreign_keys = ON');
	for (const file of readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort()) sqlite.exec(readFileSync(`migrations/${file}`, 'utf8'));
	failEmailInserts = 0; sends = 0;
	db = {
		async batch(items: { run: () => Promise<unknown> }[]) {
			sqlite.exec('BEGIN');
			try { const out = []; for (const item of items) out.push(await item.run()); sqlite.exec('COMMIT'); return out; }
			catch (cause) { sqlite.exec('ROLLBACK'); throw cause; }
		},
		prepare(sql: string) {
			let values: any[] = [];
			return {
				bind(...args: any[]) { values = args; return this; },
				async all() { return { results: sqlite.query(sql).all(...values) }; },
				async first() { return sqlite.query(sql).get(...values); },
				async run() {
					if (failEmailInserts > 0 && /^\s*INSERT INTO emails/i.test(sql)) { failEmailInserts--; throw new Error('d1 unavailable'); }
					return { meta: { changes: sqlite.query(sql).run(...values).changes } };
				}
			};
		}
	} as unknown as D1Database;
	sqlite.exec(`INSERT INTO users(id,email,name,password_hash,is_admin) VALUES('owner','owner@example.com','Owner','x',1);
		INSERT INTO domains(id,name,sending_enabled,receiving_enabled) VALUES('domain','example.com',1,1);
		INSERT INTO addresses(id,user_id,domain_id,address,is_default) VALUES('address','owner','domain','owner@example.com',1)`);
});
afterEach(() => sqlite.close());

test('a transient database failure after the provider accepted the mail is retried, not reported as a failed send', async () => {
	failEmailInserts = 2;
	const result = await sendAndStore({ DB: db, ATTACHMENTS: bucket() }, provider, user, compose);
	assert.equal(sends, 1, 'the message is sent exactly once');
	assert.ok(result.emailId);
	assert.deepEqual(result.warnings, []);
	assert.deepEqual(sentRows(), [{ provider_id: 'prov-1' }]);
});

test('if recording keeps failing the mail is still reported as sent, with a warning instead of an error', async () => {
	failEmailInserts = 99;
	const result = await sendAndStore({ DB: db, ATTACHMENTS: bucket() }, provider, user, compose);
	assert.equal(sends, 1);
	assert.equal(result.emailId, null);
	assert.equal(result.providerId, 'prov-1');
	assert.match(result.warnings[0], /was sent, but it could not be saved/i);
	assert.equal(sentRows().length, 0);
});

test('an attachment storage failure after sending is a warning, and the Sent record survives', async () => {
	const result = await sendAndStore({ DB: db, ATTACHMENTS: bucket(true) }, provider, user, {
		...compose, attachments: [{ filename: 'a.txt', type: 'text/plain', content: btoa('hello') }]
	});
	assert.ok(result.emailId);
	assert.match(result.warnings[0], /attachments could not be saved/i);
	assert.equal(sentRows().length, 1);
});

test('failures before the provider accepts the mail still throw and send nothing', async () => {
	await assert.rejects(() => sendAndStore({ DB: db, ATTACHMENTS: bucket() }, provider, user, { ...compose, to: '   ' }));
	assert.equal(sends, 0);
});

test('inbound mail the MIME parser rejects is stored as a plain-text fallback instead of being lost', async () => {
	const raw = 'From: Alex <alex@example.test>\r\nTo: owner@example.com\r\nSubject: Too much\r\nX-Big: ' + 'x'.repeat(2_300_000) + '\r\n\r\nThe actual message words.\r\n';
	await handleCloudflareInbound(
		{ from: 'alex@example.test', to: 'owner@example.com', headers: new Headers({ subject: 'Too much', from: 'Alex <alex@example.test>' }), raw: new Response(raw).body!, setReject() { throw new Error('must not reject'); } },
		{ DB: db, ATTACHMENTS: bucket() } as any
	);
	const row = sqlite.query<{ subject: string; body_text: string; from_addr: string }, []>("SELECT subject,body_text,from_addr FROM emails WHERE direction='inbound'").get()!;
	assert.equal(row.subject, 'Too much');
	assert.equal(row.from_addr, 'alex@example.test');
	assert.match(row.body_text, /could not be fully parsed/);
	assert.match(row.body_text, /The actual message words\./);
});

const mimeWithAttachment = [
	'From: Alex <alex@example.test>', 'To: owner@example.com', 'Subject: Report', 'Message-ID: <report-1@example.test>',
	'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b"', '', '--b', 'Content-Type: text/plain', '', 'See attached.',
	'--b', 'Content-Type: application/pdf; name="report.pdf"', 'Content-Disposition: attachment; filename="report.pdf"',
	'Content-Transfer-Encoding: base64', '', btoa('%PDF-1.4 fake report'), '--b--', ''
].join('\r\n');
const deliver = (attachments: R2Bucket) => handleCloudflareInbound(
	{ from: 'alex@example.test', to: 'owner@example.com', headers: new Headers({ subject: 'Report' }), raw: new Response(mimeWithAttachment).body!, setReject() { throw new Error('must not reject'); } },
	{ DB: db, ATTACHMENTS: attachments } as any
);
const quietly = async (run: () => Promise<unknown>) => {
	const [error, warn] = [console.error, console.warn];
	console.error = console.warn = () => {};
	try { await run(); } finally { console.error = error; console.warn = warn; }
};

test('an attachment that cannot be stored is marked, and a redelivery finishes it without duplicates', async () => {
	await quietly(() => deliver(bucket(true)));
	const first = sqlite.query<{ id: string; ingest_state: string | null }, []>("SELECT id, ingest_state FROM emails WHERE direction='inbound'").all();
	assert.equal(first.length, 1);
	assert.equal(first[0].ingest_state, 'attachments_missing');
	assert.equal(sqlite.query<{ n: number }, []>("SELECT COUNT(*) n FROM email_attachments").get()!.n, 0);

	await deliver(bucket());
	const second = sqlite.query<{ ingest_state: string | null }, []>("SELECT ingest_state FROM emails WHERE direction='inbound'").all();
	assert.equal(second.length, 1, 'redelivery must not create a second message');
	assert.equal(second[0].ingest_state, null);
	assert.equal(sqlite.query<{ n: number }, []>("SELECT COUNT(*) n FROM email_attachments").get()!.n, 1);

	await deliver(bucket());
	assert.equal(sqlite.query<{ n: number }, []>("SELECT COUNT(*) n FROM email_attachments").get()!.n, 1, 'a finished message is left alone');
});

test('a database failure after the file reached storage removes the orphaned file', async () => {
	const deleted: string[] = [];
	const store = { put: async () => {}, delete: async (key: string) => { deleted.push(key); } } as unknown as R2Bucket;
	const { insertAttachmentBytes } = await import('./attachments');
	const failingDb = { prepare: () => ({ bind: () => ({ run: async () => { throw new Error('d1 unavailable'); } }) }) } as unknown as D1Database;
	await assert.rejects(insertAttachmentBytes(failingDb, store, 'email-1', { filename: 'a.txt', type: 'text/plain', bytes: new Uint8Array([1]) }), /d1 unavailable/);
	assert.equal(deleted.length, 1);
});

test('a retried send with the same id returns the first result instead of sending twice', async () => {
	const { claimSend, completeSend, releaseSend } = await import('./send-idempotency');
	assert.deepEqual(await claimSend(db, 'owner', 'send-abc-123'), { kind: 'new' });
	assert.deepEqual(await claimSend(db, 'owner', 'send-abc-123'), { kind: 'in_progress' });
	await completeSend(db, 'owner', 'send-abc-123', 'email-9');
	assert.deepEqual(await claimSend(db, 'owner', 'send-abc-123'), { kind: 'done', emailId: 'email-9' });
	assert.deepEqual(await claimSend(db, 'owner', 'send-def-456'), { kind: 'new' });
	await releaseSend(db, 'owner', 'send-def-456');
	assert.deepEqual(await claimSend(db, 'owner', 'send-def-456'), { kind: 'new' }, 'a failed send can be tried again');
	assert.deepEqual(await claimSend(db, 'owner', undefined), { kind: 'untracked' });
});

test('contact suggestions search all your mail and leave out your own addresses', async () => {
	const { listRecentContacts, insertEmail } = await import('./mail-store');
	await insertEmail(db, { userId: 'owner', direction: 'inbound', from: 'dana@client.example', to: 'owner@example.com', subject: 'Hi', bodyText: 'x', domainId: 'domain' } as any);
	await insertEmail(db, { userId: 'owner', direction: 'outbound', from: 'owner@example.com', to: 'sam@partner.example', cc: 'owner@example.com, lee@partner.example', subject: 'Re', bodyText: 'x', domainId: 'domain' } as any);
	const own = new Set(['owner@example.com']);
	assert.deepEqual((await listRecentContacts(db, 'owner', 'dana', own)).map((c) => c.address), ['dana@client.example']);
	assert.deepEqual((await listRecentContacts(db, 'owner', 'lee', own)).map((c) => c.address), ['lee@partner.example'], "Cc'd people are found too");
	assert.deepEqual(await listRecentContacts(db, 'owner', 'owner', own), [], 'your own address is never suggested');
	assert.deepEqual(await listRecentContacts(db, 'owner', '%', own), [], 'a literal % is not a wildcard');
});

test('domain sync only turns a domain off when the provider says it is gone', async () => {
	const { syncDomains } = await import('./domains');
	const { ProviderError } = await import('./email-provider');
	const failingWith = (status: number) => ({ ...provider, async getDomain() { throw new ProviderError(status, 'x', 'x'); } }) as EmailProvider;
	const state = () => sqlite.query<{ status: string | null; sending_enabled: number }, []>("SELECT status, sending_enabled FROM domains WHERE id='domain'").get()!;
	const warn = console.warn; console.warn = () => {};
	try {
		await syncDomains(db, failingWith(503));
		assert.equal(state().sending_enabled, 1, 'an outage leaves sending on');
		await syncDomains(db, failingWith(404));
		assert.deepEqual(state(), { status: 'missing', sending_enabled: 0 });
	} finally { console.warn = warn; }
});
