import { test, expect } from 'bun:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { agentClient } from './agent.ts';
import { agentOpenApi } from './agent-openapi.ts';
import { actions } from './agent-actions.ts';
import { authorizeApiRequest } from '../src/lib/server/api-access.ts';

test('GPT Actions stay within non-admin bearer routes and flag every mutation', () => {
	const spec = agentOpenApi('https://mail.example.com');
	expect(() => agentOpenApi('http://mail.example.com')).toThrow();
	expect(() => agentOpenApi('https://mail.example.com/?token=secret')).toThrow();
	expect(new Set(actions.map(a => a.name)).size).toBe(actions.length);
	for (const { method, path, name } of actions) {
		expect(spec.paths[path][method.toLowerCase()]).toMatchObject({
			operationId: name, 'x-openai-isConsequential': method !== 'GET'
		});
		expect(authorizeApiRequest({
			method, pathname: path.replace('{id}', 'abc'), authMethod: 'api_token',
			scopes: ['mail:read', 'mail:send', 'mail:draft', 'calendar:write']
		}).ok).toBe(true);
	}
});

test('dedicated server checks identity and dispatches scoped tools over stdio', async () => {
	const requests: unknown[] = [];
	let admin = true;
	const server = Bun.serve({
		hostname: '127.0.0.1', port: 0,
		async fetch(req) {
			if (req.headers.get('authorization') !== 'Bearer test-key') return Response.json({}, { status: 401 });
			const { pathname, search } = new URL(req.url);
			if (pathname === '/api/auth/me') return Response.json({ user: { email: 'bot@example.org', is_admin: admin } });
			requests.push([req.method, pathname + search, req.body ? await req.json() : null]);
			if (pathname === '/api/mail') return Response.json({ error: 'Missing mail:send' }, { status: 403 });
			return Response.json({ ok: true });
		}
	});
	const env = { QUICKMAIL_URL: server.url.origin, QUICKMAIL_TOKEN: 'test-key', QUICKMAIL_AGENT_EMAIL: 'bot@example.org' };
	const client = new Client({ name: 'test', version: '1' });
	try {
		await expect(agentClient({})).rejects.toThrow('QUICKMAIL_TOKEN');
		await expect(agentClient(env)).rejects.toThrow('non-admin');
		admin = false;
		await expect(agentClient({ ...env, QUICKMAIL_AGENT_EMAIL: 'other@example.org' })).rejects.toThrow('non-admin');
		await client.connect(new StdioClientTransport({
			command: process.execPath, args: [process.env.TEST_AGENT_ENTRY ?? import.meta.dir + '/agent.ts'], env
		}));
		const names = (await client.listTools()).tools.map(t => t.name);
		expect(names.sort()).toEqual([...actions.map(a => a.name), 'search_mail', 'list_attachments'].sort());
		const call = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args });
		expect((await call('whoami', {})).isError).toBeFalsy();
		expect((await call('delete_draft', { id: '..' })).isError).toBe(true);
		expect((await call('delete_event', { id: 'e', scope: 'this' })).isError).toBe(true);
		const draft = { id: 'draft1', text: 'Review' };
		const flags = { ids: ['msg'], action: 'star' };
		const message = { to: 'me@example.org', subject: 'Test', text: 'Hello' };
		expect((await call('save_draft', draft)).isError).toBeFalsy();
		expect((await call('mail_action', flags)).isError).toBeFalsy();
		expect((await call('delete_event', { id: 'e', scope: 'this', occurrence: '2026-04-02' })).isError).toBeFalsy();
		expect((await call('send_message', message)).isError).toBe(true);
		expect(requests).toEqual([
			['POST', '/api/drafts', draft], ['POST', '/api/mail/actions', flags],
			['DELETE', '/api/calendar/events/e?scope=this&occurrence=2026-04-02', null],
			['POST', '/api/mail', message]
		]);
	} finally {
		await client.close();
		server.stop(true);
	}
}, 15000);
