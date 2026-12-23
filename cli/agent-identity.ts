import { QuickMailClient } from './client.ts';

export async function verifyAgentMailbox(url?: string, token?: string, email?: string) {
	if (!url || !token || !email) throw new Error('Set QUICKMAIL_URL, QUICKMAIL_TOKEN and QUICKMAIL_AGENT_EMAIL.');
	const client = new QuickMailClient(url, token, 'error');
	const user = await client.whoami({ signal: AbortSignal.timeout(10_000) });
	if (!user?.email || user.is_admin !== false || user.email.toLowerCase() !== email.trim().toLowerCase()) {
		throw new Error('Expected a matching non-admin agent mailbox.');
	}
	return client;
}
