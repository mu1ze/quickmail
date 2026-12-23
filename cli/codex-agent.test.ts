import { expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('Codex connects through the private browser form and remembers the verified mailbox', async () => {
	const configHome = await mkdtemp(join(tmpdir(), 'quickmail-codex-test-'));
	const identity = { email: 'agent@example.test', is_admin: false };
	const api = Bun.serve({
		hostname: '127.0.0.1', port: 0,
		fetch(request) {
			if (request.headers.get('authorization') !== 'Bearer test-secret') {
				return Response.json({}, { status: 401 });
			}
			return Response.json({ user: identity });
		}
	});
	const connect = async () => {
		const client = new Client({ name: 'test-codex', version: '1' });
		await client.connect(new StdioClientTransport({
			command: process.execPath,
			args: [process.env.TEST_CODEX_ENTRY ?? join(import.meta.dir, 'agent.ts'), '--codex'],
			env: { XDG_CONFIG_HOME: configHome }
		}));
		return client;
	};
	let client: Client | undefined;
	try {
		client = await connect();
		const call = (name: string) => client!.callTool({ name, arguments: {} });
		expect((await call('whoami')).isError).toBe(true);
		const setup = await call('setup_mailbox');
		const link = JSON.stringify(setup).match(/http:\/\/127\.0\.0\.1:\d+\/[a-f0-9-]+/)?.[0];
		expect(link).toBeDefined();
		const form = await fetch(link!);
		expect(form.headers.get('cache-control')).toBe('no-store');
		expect(await form.text()).toContain('type="password"');
		const post = (email: string, origin: string) => fetch(link!, {
			method: 'POST', headers: { origin },
			body: new URLSearchParams({ url: api.url.origin, email, token: 'test-secret' })
		});
		expect((await post(identity.email, 'https://another.example')).status).toBe(403);
		const rejected = await post('other@example.test', new URL(link!).origin);
		expect(rejected.status).toBe(400);
		expect(await rejected.text()).not.toContain('test-secret');
		const file = join(configHome, 'quickmail', 'codex-mailbox.json');
		expect(await Bun.file(file).exists()).toBe(false);
		const connected = await post(identity.email, new URL(link!).origin);
		expect(connected.status).toBe(200);
		expect(await connected.text()).not.toContain('test-secret');
		expect((await stat(file)).mode & 0o777).toBe(0o600);
		expect(JSON.parse(await readFile(file, 'utf8')).email).toBe(identity.email);
		expect(JSON.stringify(await call('whoami'))).toContain(identity.email);
		await client.close();
		client = await connect();
		expect(JSON.stringify(await call('whoami'))).toContain(identity.email);
	} finally {
		await client?.close();
		await api.stop(true);
		await rm(configHome, { recursive: true, force: true });
	}
}, 15000);
