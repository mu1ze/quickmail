import type { Queue, D1Database, ExecutionContext, R2Bucket } from '@cloudflare/workers-types';
import type { ApiScope, AuthMethod } from '$lib/server/api-access';
import type { CloudflareSendEmailBinding } from '$lib/server/providers/cloudflare-provider';
import type { Domain, DomainPermissionFlags, MailAddress, User } from '$lib/types';

declare global {
	namespace App {
		interface Error {
			message: string;
			requestId?: string;
		}
		interface Platform {
			ctx: ExecutionContext;
			env: {
				DB: D1Database;
				ATTACHMENTS: R2Bucket;
				ASSETS: Fetcher;
				EMAIL: CloudflareSendEmailBinding;
				/** `resend` (default) or `cloudflare`. */
				EMAIL_PROVIDER?: string;
				/** Comma-separated domains when EMAIL_PROVIDER=cloudflare. */
				CLOUDFLARE_MAIL_DOMAINS?: string;
				/** Resend API key — `wrangler secret put RESEND_API_KEY`. */
				RESEND_API_KEY: string;
				/** Signing secret from the Resend webhook (whsec_…). */
				RESEND_WEBHOOK_SECRET: string;
				/** Web Push application server public key. */
				VAPID_PUBLIC_KEY?: string;
				/** Web Push application server private key. */
				VAPID_PRIVATE_KEY?: string;
				/** A mailto: or https: contact URI for Web Push. */
				VAPID_SUBJECT?: string;
				/** Public origin used for Brrr notification open links. */
				PUBLIC_APP_URL?: string;
				/** Shared secret required by /recover. Set with wrangler secret put. */
				PASSWORD_RESET_KEY?: string;
				SUBQ_API_KEY?: string;
				/** OpenRouter key for long-thread summaries (Claude Haiku 5.5). Set with wrangler secret put. */
				OPENROUTER_API_KEY?: string;
				MAIL_ANALYSIS_QUEUE?: Queue<import('$lib/server/mail-analysis-jobs').AnalysisQueueMessage>;
				/** Workers AI. Missing locally unless the AI binding is available. */
				AI?: {
					run(model: string, input: Record<string, unknown>): Promise<unknown>;
				};
			};
		}
		interface Locals {
			user: User | null;
			/** How this request authenticated — sessions are unrestricted. */
			authMethod: AuthMethod | null;
			/** Scopes on the bearer token; empty for a browser session. */
			apiScopes: ApiScope[];
			apiTokenId: string | null;
			/** Connected domains, loaded once per request for the switcher. */
			domains: Domain[];
			/** Effective send/receive/address flags for each connected domain. */
			domainPermissions: Record<string, DomainPermissionFlags>;
			/** The signed-in user's sending identities. */
			addresses: MailAddress[];
			/** Active domain filter, or null for the combined inbox. */
			activeDomainId: string | null;
			/** Cloudflare's ray id (or a random id locally) for matching logs to a request. */
			requestId: string;
			/** Set when an endpoint failed to parse the request body as JSON. */
			badJsonBody?: boolean;
		}
	}
}

export {};
