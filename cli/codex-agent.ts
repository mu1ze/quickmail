import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { verifyAgentMailbox } from './agent-identity.ts';
import { createMcpServer } from './mcp.ts';
import { openMailboxForm, type MailboxCredentials } from './mailbox-form.ts';

function configPath() {
	return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'quickmail', 'codex-mailbox.json');
}

async function saveMailbox(path: string, credentials: MailboxCredentials) {
	await mkdir(dirname(path), { recursive: true, mode: 0o700 });
	const temporary = path + '.' + crypto.randomUUID();
	try {
		await writeFile(temporary, JSON.stringify(credentials), { mode: 0o600, flag: 'wx' });
		await rename(temporary, path);
	} finally {
		await unlink(temporary).catch(() => {});
	}
}

export async function startCodexServer() {
	const path = configPath();
	const server = createMcpServer(async () => {
		let credentials: MailboxCredentials;
		try {
			credentials = JSON.parse(await readFile(path, 'utf8'));
		} catch {
			throw new Error('Open QuickMail Plugins setup with setup_mailbox to connect a mailbox.');
		}
		// Recheck the saved identity before using data or performing a mutation.
		const { url, token, email } = credentials;
		try {
			return await verifyAgentMailbox(url, token, email);
		} catch {
			throw new Error('QuickMail could not verify the saved mailbox. Run setup_mailbox to reconnect.');
		}
	});
	let form: ReturnType<typeof openMailboxForm> | undefined;
	server.registerTool('setup_mailbox', {
		description: 'Open the QuickMail connection form when the user explicitly asks to connect or change their mailbox. API keys belong in the browser form only.'
	}, async () => {
		form?.close();
		form = openMailboxForm(async (credentials) => {
			await verifyAgentMailbox(credentials.url, credentials.token, credentials.email);
			await saveMailbox(path, credentials);
		});
		const current = form;
		if (server.server.getClientCapabilities()?.elicitation?.url) {
			try {
				const result = await server.server.elicitInput({
					mode: 'url',
					message: 'Open the local QuickMail setup form to connect your dedicated mailbox.',
					url: current.url,
					elicitationId: crypto.randomUUID()
				});
				if (result.action !== 'accept') {
					current.close();
					return { content: [{ type: 'text', text: 'QuickMail setup canceled.' }] };
				}
			} catch {
				// Clients may advertise elicitation but reject loopback URLs.
			}
		}
		return {
			content: [{ type: 'text', text: 'Open ' + current.url + ' to connect QuickMail. The form expires in five minutes. Enter the API key in the form only.' }]
		};
	});
	await server.connect(new StdioServerTransport());
}
