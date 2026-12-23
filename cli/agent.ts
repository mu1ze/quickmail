// Dedicated agent entry point. Never fall back to a human's saved CLI login.
import { QuickMailClient } from './client.ts';
import { createMcpServer } from './mcp.ts';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

export async function agentClient(env: NodeJS.ProcessEnv) {
	const { QUICKMAIL_URL: url, QUICKMAIL_TOKEN: token, QUICKMAIL_AGENT_EMAIL: email } = env;
	if (!url || !token || !email) throw new Error('Set QUICKMAIL_URL, QUICKMAIL_TOKEN and QUICKMAIL_AGENT_EMAIL.');
	const client = new QuickMailClient(url, token);
	const user = await client.whoami();
	if (!user?.email || user.is_admin !== false || user.email.toLowerCase() !== email.trim().toLowerCase()) {
		throw new Error('Expected a matching non-admin agent mailbox.');
	}
	return client;
}

if (import.meta.main) {
	const client = await agentClient(process.env);
	await createMcpServer(client).connect(new StdioServerTransport());
}
