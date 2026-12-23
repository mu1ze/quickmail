export type MailboxCredentials = { url: string; email: string; token: string };

const fields = `<form method="post">
	<label>QuickMail URL <input name="url" type="url" placeholder="https://mail.example.com" required></label>
	<label>Mailbox email <input name="email" type="email" placeholder="agent@example.com" required></label>
	<label>API key <input name="token" type="password" autocomplete="off" required></label>
	<p>Create a scoped key in QuickMail under Settings → API keys.</p>
	<button>Connect mailbox</button>
</form>`;

function page(content: string, status = 200) {
	return new Response(`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connect QuickMail</title><style>
body{font:1rem system-ui,sans-serif;background:#f5f6fa;color:#1c2030;margin:0;padding:3rem 1rem}
main{max-width:27rem;margin:auto;background:#fff;border:1px solid #d9dce6;border-radius:1rem;padding:2rem}
h1{margin-top:0}label{display:block;margin:1.25rem 0;font-weight:600}
input,button{font:inherit;box-sizing:border-box;border-radius:.4rem;padding:.65rem}
input{display:block;width:100%;margin-top:.4rem;border:1px solid #83899a}
button{background:#303eaa;color:#fff;border:0;font-weight:600;cursor:pointer}
p{line-height:1.5} [role=alert]{color:#961e27}
</style><main><h1>Connect QuickMail</h1>${content}</main></html>`, {
		status,
		headers: {
			'Content-Type': 'text/html; charset=utf-8',
			'Cache-Control': 'no-store',
			'Referrer-Policy': 'no-referrer',
			'X-Content-Type-Options': 'nosniff',
			'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
		}
	});
}

export function openMailboxForm(save: (credentials: MailboxCredentials) => Promise<void>) {
	const path = '/' + crypto.randomUUID();
	let saving = false;
	let saved = false;
	const listener = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		maxRequestBodySize: 8192,
		async fetch(request, server) {
			if (request.headers.get('host') !== server.url.host || new URL(request.url).pathname !== path) {
				return new Response(null, { status: 404 });
			}
			if (saved) return page('<p>Mailbox connected. You can close this tab and return to Codex.</p>');
			if (request.method === 'GET') return page(fields);
			if (request.method !== 'POST' || request.headers.get('origin') !== server.url.origin ||
				request.headers.get('content-type')?.split(';')[0] !== 'application/x-www-form-urlencoded') {
				return new Response(null, { status: 403 });
			}
			if (saving) return page('<p>A connection is already being verified.</p>', 409);
			saving = true;
			try {
				const form = new URLSearchParams(await request.text());
				const url = form.get('url')?.trim();
				const email = form.get('email')?.trim();
				const token = form.get('token')?.trim();
				if (!url || !email || !token) throw new Error('Missing field');
				const origin = new URL(url);
				if (origin.href !== origin.origin + '/') throw new Error('Expected an origin');
				await save({ url: origin.origin, email, token });
				saved = true;
				return page('<p>Mailbox connected. You can close this tab and return to Codex.</p>');
			} catch {
				return page('<p role="alert">Connection failed. Check the URL, mailbox email and scoped API key.</p>' + fields, 400);
			} finally {
				saving = false;
			}
		}
	});
	function close() {
		clearTimeout(expiration);
		void listener.stop();
	}
	const expiration = setTimeout(close, 5 * 60_000);
	listener.unref();
	expiration.unref();
	return { url: new URL(path, listener.url).href, close };
}
