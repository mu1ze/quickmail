export {
	MAX_ATTACHMENT_BYTES,
	MAX_ATTACHMENTS_PER_EMAIL,
	MAX_TOTAL_ATTACHMENT_BYTES
} from '$lib/constants';
export const SESSION_COOKIE = 'mail_session';
export const SESSION_DAYS = 7;
/**
 * Per body field (text and HTML), in UTF-8 bytes. D1 rows top out around
 * 2 MB, so two bodies of this size still fit alongside the other columns.
 */
export const MAX_BODY_BYTES = 700_000;
/** Cookie remembering which connected domain the dashboard is filtered to. */
export const DOMAIN_COOKIE = 'mail_domain';
