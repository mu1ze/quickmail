# QuickMail

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/DivinPrince/quickmail)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE.md)

Self-hosted email for your own domain, running on Cloudflare Workers.
Get `you@yourdomain.com` with a full web client — no third-party mailbox,
no servers to maintain.

## Features

- **Real mail in and out** — the provider delivers straight into the Worker, nothing is polled
- **Threads** — replies group into conversations, quoted history collapses
- **Attachments** — inbound files land in R2, outbound files upload from the composer
- **Safe HTML** — received HTML renders in a sandboxed iframe
- **Multiple domains and users** — per-user addresses, admin catch-all, unrouted-mail view
- **Delivery status** — delivered / bounced / complained tracking
- **REST API, CLI, and MCP server** — send and read mail from scripts, the terminal, or AI agents
- **Keyboard-first** — shortcuts, a command palette, snooze-to-later, and undo send, without extra chrome
- Light and dark themes

## Quick start

Click **Deploy to Cloudflare** above, or run the setup wizard locally:

```bash
bun run setup
# if bun isn't installed yet:
bash scripts/setup.sh
```

The wizard creates the D1 database and R2 bucket, writes config, and onboards
your domain. Budget about 30 minutes — most of that is waiting on DNS.

You need:

1. A domain you control
2. A [Cloudflare](https://dash.cloudflare.com) account
3. Either a [Resend](https://resend.com) account, **or** the domain on Cloudflare DNS plus a Workers paid plan

## Choosing a mail provider

One provider is active per deploy, selected by `EMAIL_PROVIDER` (`resend` is
the default, `cloudflare` is the alternative). Do not point the same domain's
apex MX at both.

|                 | [Resend](https://resend.com)             | [Cloudflare Email Service](https://developers.cloudflare.com/email-service/) |
| --------------- | ---------------------------------------- | ---------------------------------------------------------------------------- |
| Outbound        | Resend API                               | Workers `env.EMAIL.send()`                                                    |
| Inbound         | Webhook → `/api/webhooks/resend`         | Worker `email()` handler                                                      |
| DNS             | Any DNS host                             | **Cloudflare DNS required**                                                   |
| Cost            | Resend free tier + Cloudflare            | Requires a **Workers paid** plan                                              |
| Delivery events | `delivered`, `bounced`, `complained`, …  | Accepted send is stored as `sent`                                             |

Pick Resend if your DNS lives elsewhere or you already use it. Pick Cloudflare
Email if the zone is already on Cloudflare and you want everything on one account.

## Manual setup

Only needed if you cannot run the wizard.

### 1. Install

```bash
bun install          # or: npm install
bunx wrangler login
```

Cloudflare Email Sending needs **Wrangler 4.123+** (older versions hit a
removed API path and 404).

### 2. Create D1 and R2

```bash
bunx wrangler d1 create quickmail
bunx wrangler r2 bucket create quickmail-attachments
```

Copy the printed `database_id` into `wrangler.jsonc` (replacing
`REPLACE_WITH_YOUR_D1_DATABASE_ID`), then run migrations:

```bash
bun run db:migrate:remote
```

To serve from your own hostname, uncomment the `routes` block in
`wrangler.jsonc` — the zone must be on the same Cloudflare account.

Then follow **exactly one** provider track below.

### Track A — Resend

1. **Verify the domain** in Resend (**Domains → Add Domain**) and add every
   record they show, including the apex `MX` — without it, mail never arrives.
   Enable **sending and receiving** on the domain.

2. **Set the API key** (create it with full access — send + domains + receiving):

   ```bash
   bunx wrangler secret put RESEND_API_KEY
   ```

3. **Deploy, then create the webhook** (the URL must be public):

   ```bash
   bun run deploy
   ```

   In [Resend → Webhooks](https://resend.com/webhooks) add a webhook pointing to
   `https://<your-worker-url>/api/webhooks/resend` with the events
   `email.received`, `email.sent`, `email.delivered`, `email.bounced`,
   `email.complained`, `email.delivery_delayed`, `email.failed`.

4. **Save the signing secret** (shown once) and redeploy:

   ```bash
   bunx wrangler secret put RESEND_WEBHOOK_SECRET
   bun run deploy
   ```

While testing, a DMARC record on `_dmarc` is recommended:
`v=DMARC1; p=none; rua=mailto:you@yourdomain.com; pct=100; adkim=s; aspf=s`
(tighten to `p=quarantine` later).

### Track B — Cloudflare Email Service

The zone must use **Cloudflare DNS**.

1. **Onboard the domain** for both
   [Email Sending](https://dash.cloudflare.com/?to=/:account/email-service/sending)
   and [Email Routing](https://dash.cloudflare.com/?to=/:account/email-service/routing)
   in the dashboard, or with Wrangler 4.123+:

   ```bash
   bunx wrangler email sending enable yourdomain.com
   bunx wrangler email routing enable yourdomain.com
   ```

2. **Route inbound mail to the Worker.** In the Email Routing dashboard, enable
   **Catch-all** with the action **Send to a Worker** → this app. The catch-all
   is what lets users create arbitrary addresses in Settings. (This step is
   dashboard-only — the CLI can't set a Worker as the catch-all action.)

3. **Configure the Worker** in `wrangler.jsonc` and deploy:

   ```jsonc
   "vars": {
     "EMAIL_PROVIDER": "cloudflare",
     "CLOUDFLARE_MAIL_DOMAINS": "yourdomain.com" // comma-separate multiple domains
   }
   ```

   ```bash
   bun run deploy
   ```

Inbound mail only works on a **deployed** Worker (or `bun run preview`) —
`vite dev` never runs the `email()` handler.

## First run

1. Open the deployed URL.
2. Visit `/setup` — pick a domain and create the admin account (name,
   address, password). That address is both the inbox and the login.
3. Later users claim addresses through `/onboarding`.

Send yourself a message from another account — it should land within seconds.

### Adding another domain

In **Admin → Domains**, type the hostname and click **Add**. That is the
in-app step — the provider still has to accept mail for that name.

- **Resend:** QuickMail creates the domain in your Resend account if it is
  not there yet. Add every DNS record Resend shows (including apex MX), then
  **Re-sync**.
- **Cloudflare Email:** Onboard the domain in Email Sending and Email Routing,
  point the catch-all at this Worker, then add the hostname here. You can
  also append it to `CLOUDFLARE_MAIL_DOMAINS` and redeploy so it appears under
  **Available**.

```bash
quickmail domains connect yourdomain.com
```

### Desktop notifications (optional)

QuickMail can push-notify users about new mail even with no tab open:

```bash
bunx web-push generate-vapid-keys
bunx wrangler secret put VAPID_PUBLIC_KEY
bunx wrangler secret put VAPID_PRIVATE_KEY
bunx wrangler secret put VAPID_SUBJECT   # e.g. mailto:admin@example.com
bun run db:migrate:remote
bun run deploy
```

Users opt in under **Settings → Desktop notifications**. Don't rotate the key
pair after users subscribe, or they'll have to re-enable.

### Phone notifications (optional)

Users can also paste a [Brrr](https://brrr.now) webhook in **Settings → Phone
notifications**. New mail then POSTs a JSON alert to the user's own destination
(default sound, plus optional per-sender sounds). No Brrr server secret is
required.

If you set `PUBLIC_APP_URL` to the public origin (for example
`https://mail.example.com`), notification taps open the stored message. Without
it, the alert still arrives but has no open link — Cloudflare's `email()`
handler has no request URL to guess from.

```bash
bun run db:migrate:remote
```

### Thread reading and one-time code cleanup

The reader opens the newest message first, with older messages below it.
Recognized code emails have a **Trash this email** action that affects only that
message, with Undo. Other messages in the conversation stay in place.

In **Settings → Automations → One-time codes**, enable **Auto-trash after 5 minutes**
to schedule newly received code emails for Trash five minutes after arrival,
including unread mail. The server checks deadlines every minute, even with the
app closed. It does not scan existing mail when enabled. Starred, pinned,
archived, snoozed mail and Never auto-trash rules are protected. Turning it off
cancels pending deadlines; restoring a message keeps it from being auto-trashed
again. Detection is conservative and runs locally without AI.

Existing deployments must apply `0030_verification_code_cleanup.sql` before
deploying this revision and deploy the updated one-minute cron trigger in
`wrangler.jsonc`. No production database or cron configuration is changed by
local validation.

### Long-thread summaries (optional)

AI summaries (**Settings → Automations**) use Workers AI. Threads too long for
its prompt go to Claude Haiku 5.5 through [OpenRouter](https://openrouter.ai/keys)
when a key is set; without one, or if OpenRouter fails, they fall back to Workers AI.

```bash
bunx wrangler secret put OPENROUTER_API_KEY
```

## Development

Optional incoming email categorization and triage use SubQ Snap. See
[the analysis guide](docs/subq-analysis.md) for data handling, account opt-in,
queue setup, migration order, and synthetic API evaluation.

```bash
cp .dev.vars.example .dev.vars    # fill in the provider you're using
bun install
bun run db:migrate:local
bun run dev
```

| Command           | Purpose                                                  |
| ----------------- | -------------------------------------------------------- |
| `bun run dev`     | Vite dev server (D1/R2 via platformProxy)                |
| `bun run preview` | Production build + `wrangler dev` (Cloudflare inbound)   |
| `bun run check`   | svelte-check                                             |
| `bun run test`    | Unit tests                                               |
| `bun run deploy`  | Build, wrap the Worker with `email()`, deploy            |

**Testing inbound with Resend:** webhooks can't reach `localhost`, so tunnel it
(`cloudflared tunnel --url http://localhost:5173`) and point a **throwaway**
webhook at the tunnel — never repoint production.

**Testing inbound with Cloudflare Email:** use `bun run preview` or a deploy.

**Forgot the admin password:**

Set a recovery secret, deploy, then open `/recover` (also linked from the sign-in page). Existing mail is kept.

```bash
bunx wrangler secret put PASSWORD_RESET_KEY
bun run deploy
```

Or reset one account from the CLI:

```bash
bun scripts/reset-admin-password.mjs you@example.com newpassword --local
```

## API access

Any user can mint a long-lived API key under **Settings → API keys** and use it
as a bearer token:

```sh
curl https://your-worker/api/mail \
  -H "Authorization: Bearer qm_live_..." \
  -H "Content-Type: application/json" \
  -d '{"to": "you@example.com", "subject": "hello", "text": "hi"}'
```

`GET /api/mail?view=inbox` lists conversations. Keys are scoped (`mail:read`,
`mail:send`, `mail:draft`, `calendar:read`, `calendar:write`, `admin`) and only the SHA-256 hash is stored — the raw value is
shown once. Revoking a key takes effect immediately.

`mail:draft` is for agents that prepare mail for a human to review: it can
create, update and delete drafts (`POST /api/drafts`, `DELETE /api/drafts/:id`)
and list sending addresses; it cannot send, read the mailbox or manage keys.

Calendar read keys can list calendars and events. Calendar write keys can also
create, change, delete and import events and calendars, and event changes can
email guests. See the [API reference](docs/api.md) for endpoints, permissions,
and examples. For agent setup, see the [agent mailbox guide](docs/agent-mailbox.md).

## Multiple signed-in accounts

Open your account name/avatar near the top of the sidebar or mobile navigation menu, then choose **Add another account**. Sign in once with that QuickMail account's credentials. You can keep up to eight accounts signed in on this browser and select any of them from **Your accounts** without signing out first.

**Sign out of this account** removes only its session on this browser and returns to another saved account when available. **Sign out of all accounts** removes every saved session on this browser. Other devices stay signed in. Sessions retain the existing seven-day expiry, and revoked or expired accounts need to sign in again. Saved sessions use secure HttpOnly cookies; passwords and session tokens are never stored in browser local storage.

Switching applies to the browser's shared session. Other open tabs ask you to reload and block requests from their old account view. The composer saves its draft before a switch; unfinished replies and pending sends must be finished or cleared first. Browser notifications remain tied to the account that enabled them and are shown only while that account is active; enable notifications in the other account's settings if needed.

## CLI and MCP

```bash
curl -fsSL https://raw.githubusercontent.com/DivinPrince/quickmail/main/scripts/install.sh | sh
quickmail login --url https://<your-instance> --token <key from Settings>
quickmail inbox
quickmail send --to someone@example.com --subject "Hi" --body "Hello"
```

For **Hermes, Codex Plugins, or a custom GPT**, follow the [dedicated agent mailbox guide](docs/agent-mailbox.md). For other MCP clients, use the CLI server with a separate scoped key:

```json
{
  "mcpServers": {
    "quickmail": {
      "command": "bun",
      "args": ["/absolute/path/to/quickmail/cli/main.ts", "mcp"],
      "env": {
        "QUICKMAIL_URL": "https://mail.example.com",
        "QUICKMAIL_TOKEN": "qm_live_…"
      }
    }
  }
}
```

Tools cover mailbox identity, conversations, contacts, sender addresses, draft editing, sending, replies, attachment listing, mailbox actions, calendars and events.

## How inbound routing works

Both providers accept every address on a connected domain. The app then routes:

1. Exact match in `addresses` → that user
2. Else the domain's catch-all owner (admin) → that user
3. Else stored as unrouted and listed in the admin view

## Project structure

```
src/
  worker.ts          SvelteKit fetch + Cloudflare email() inbound
  routes/            inbox, compose, drafts, settings, admin, setup
  lib/
    components/      sidebar, mailbox, composer, thread view
    server/          providers, inbound, D1, auth
scripts/
  setup.sh / setup.mjs         first-run wizard
  wrap-cloudflare-worker.mjs   attach email() after the SvelteKit build
cli/                 quickmail CLI + MCP server
migrations/          D1 schema, applied in order
```

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `wrangler email sending enable` → 404 | Wrangler too old — upgrade to 4.123+ |
| Mail never arrives (Resend) | `dig MX yourdomain.com` must point at Resend; enable receiving on the domain |
| Mail never arrives (Cloudflare) | Apex MX must be Cloudflare Routing, catch-all must target this Worker, `EMAIL_PROVIDER=cloudflare`, Worker must be deployed |
| Webhook 401 | `RESEND_WEBHOOK_SECRET` mismatch — secrets are shown once; recreate the webhook |
| Webhook 500 | `bunx wrangler tail` |
| Attachments missing | R2 bucket must exist and match `bucket_name` in `wrangler.jsonc` |
| `database_id` errors on deploy | Paste the id from `wrangler d1 create` into `wrangler.jsonc` |
| Setup shows no Cloudflare domains | Set `CLOUDFLARE_MAIL_DOMAINS` and `EMAIL_PROVIDER=cloudflare`, restart the dev server |

## License

[MIT](LICENSE.md) — use it, modify it, ship it, commercially or not.
Copyright © 2026 Irasubiza Divin Prince.
