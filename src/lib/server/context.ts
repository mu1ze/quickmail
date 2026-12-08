import type { AvailableDomain } from '$lib/types';
import {
	ProviderError,
	toAvailableDomain,
	type EmailProvider,
	type EmailProviderKind
} from './email-provider';
import { ConfigError } from './errors';
import {
	createCloudflareProvider,
	type CloudflareSendEmailBinding
} from './providers/cloudflare-provider';
import { createResendProvider, getResendReceivingClient } from './providers/resend-provider';
import type { ResendClient } from './resend';
import { UserInputError } from '$lib/errors';
import { log } from './log';

export { ConfigError } from './errors';
export { ProviderError } from './email-provider';

type PlatformLike = App.Platform | undefined | null;

export function getEmailProviderKind(platform: PlatformLike): EmailProviderKind {
	const raw = platform?.env.EMAIL_PROVIDER?.trim().toLowerCase();
	if (!raw || raw === 'resend') return 'resend';
	if (raw === 'cloudflare') return 'cloudflare';
	throw new ConfigError(`Unknown EMAIL_PROVIDER "${platform?.env.EMAIL_PROVIDER}". Use "resend" or "cloudflare".`);
}

export function safeEmailProviderKind(platform: PlatformLike): EmailProviderKind {
	try {
		return getEmailProviderKind(platform);
	} catch {
		return 'resend';
	}
}

export function getEmailProvider(platform: PlatformLike): EmailProvider {
	const kind = getEmailProviderKind(platform);

	switch (kind) {
		case 'resend': {
			const apiKey = platform?.env.RESEND_API_KEY;
			if (!apiKey) {
				throw new ConfigError(
					'RESEND_API_KEY is not set. Add it with `wrangler secret put RESEND_API_KEY` (or to .dev.vars locally).'
				);
			}
			return createResendProvider(apiKey);
		}
		case 'cloudflare': {
			return createCloudflareProvider(
				platform?.env.EMAIL ?? missingEmailBinding(),
				platform?.env.CLOUDFLARE_MAIL_DOMAINS ?? ''
			);
		}
		default: {
			const _never: never = kind;
			return _never;
		}
	}
}

export function hasProviderConfigured(platform: PlatformLike): boolean {
	try {
		const kind = getEmailProviderKind(platform);
		switch (kind) {
			case 'resend':
				return Boolean(platform?.env.RESEND_API_KEY);
			case 'cloudflare':
				return true;
			default: {
				const _never: never = kind;
				return _never;
			}
		}
	} catch {
		return false;
	}
}

export async function listAvailableDomains(
	platform: PlatformLike,
	connectedIds: Iterable<string> = []
): Promise<AvailableDomain[]> {
	const connected = new Set(connectedIds);
	const remote = await getEmailProvider(platform).listDomains();
	return remote.map((domain) => toAvailableDomain(domain, connected.has(domain.id)));
}

/** Resend receiving API — used only by the Resend webhook handler. */
export function getResendClient(platform: PlatformLike): ResendClient {
	const apiKey = platform?.env.RESEND_API_KEY;
	if (!apiKey) {
		throw new ConfigError(
			'RESEND_API_KEY is not set. Add it with `wrangler secret put RESEND_API_KEY` (or to .dev.vars locally).'
		);
	}
	return getResendReceivingClient(apiKey);
}

export function getWebhookSecret(platform: PlatformLike): string | null {
	return platform?.env.RESEND_WEBHOOK_SECRET ?? null;
}

export function providerLoadError(kind: EmailProviderKind, error: unknown): string {
	if (error instanceof ConfigError || error instanceof ProviderError) return error.message;
	switch (kind) {
		case 'resend':
			return 'Could not reach Resend. Check the API key and try again.';
		case 'cloudflare':
			return 'Could not load Cloudflare Email domains. Check EMAIL_PROVIDER and CLOUDFLARE_MAIL_DOMAINS.';
		default: {
			const _never: never = kind;
			return _never;
		}
	}
}

const NOT_SET_UP = "Sending isn't set up on this server yet. Ask your administrator.";

/**
 * What to tell the person when sending (or saving) fails, and with which
 * status. Mistakes they can fix keep their message; everything else is logged
 * in full and shown as a plain sentence, so SQL or provider internals never
 * reach the screen.
 */
export function describeFailure(
	error: unknown,
	context: { action: string; userId?: string | null; requestId?: string | null },
	fallback = 'Something went wrong on our side. Please try again in a moment.'
): { message: string; status: number } {
	if (error instanceof UserInputError) return { message: error.message, status: error.status };
	const fields = { action: context.action, userId: context.userId ?? null, requestId: context.requestId ?? null };
	if (error instanceof ConfigError) {
		log.error('config_missing', fields, error);
		return { message: NOT_SET_UP, status: 503 };
	}
	if (error instanceof ProviderError) {
		log.error('provider_failed', fields, error);
		if (error.code === 'missing_email_binding') return { message: NOT_SET_UP, status: 503 };
		if (error.status === 429 || error.code === 'E_RATE_LIMIT_EXCEEDED')
			return { message: 'The mail service is busy right now. Wait a minute and try again.', status: 503 };
		if (error.status >= 500)
			return { message: "The mail service didn't respond. Please try again in a moment.", status: 502 };
		// 4xx from the provider describes the message itself (bad address, blocked domain).
		return { message: error.message, status: 400 };
	}
	log.error('unexpected_failure', fields, error);
	return { message: fallback, status: 500 };
}

function missingEmailBinding(): CloudflareSendEmailBinding {
	return {
		async send() {
			throw new ProviderError(
				503,
				'missing_email_binding',
				'Cloudflare Email binding EMAIL is missing. Add a send_email binding named EMAIL in wrangler.jsonc.'
			);
		}
	};
}
