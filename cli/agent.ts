// Dedicated agent entry point. Never fall back to a human's saved CLI login.
import { verifyAgentMailbox } from './agent-identity.ts';
import { createMcpServer } from './mcp.ts';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

export async function agentClient(env: NodeJS.ProcessEnv) {
	return verifyAgentMailbox(env.QUICKMAIL_URL, env.QUICKMAIL_TOKEN, env.QUICKMAIL_AGENT_EMAIL);
}

if (import.meta.main) {
	if (process.argv[2] === '--codex') {
		const { startCodexServer } = await import('./codex-agent.ts');
		await startCodexServer();
	} else {
		const client = await agentClient(process.env);
		await createMcpServer(() => client).connect(new StdioServerTransport());
	}
}
