import { z } from 'zod/v4';
import type { QuickMailClient } from './client.ts';

const id = z.string().min(1).regex(/^[a-zA-Z0-9_-]+$/);
const optional = z.string().optional();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const compose = {
	fromAddressId: id.optional(), cc: optional, bcc: optional, text: optional, html: optional,
	attachments: z.array(z.object({
		filename: z.string(), type: z.string(), content: z.string().describe('Base64 file bytes')
	})).optional()
};
const delivery = {
	...compose,
	sendId: z.string().regex(/^[a-zA-Z0-9-]{8,64}$/).optional().describe('Unique per delivery. Reuse only for retries.'),
	draftId: id.optional().describe('Remove this draft after sending. Supply the complete message separately.')
};
const calendar = { name: z.string().min(1).max(60), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional() };
const event = {
	calendarId: id, title: z.string(), location: optional, description: optional,
	start: z.string().describe('ISO instant or all-day date'), end: z.string().describe('Exclusive ISO instant or date'),
	allDay: z.boolean(), timeZone: z.string().describe('IANA time zone'),
	rrule: z.string().nullable().optional(), attendees: z.array(z.object({ email: z.string(), name: optional })).optional(),
	reminders: z.array(z.number().int().nonnegative()).max(5).optional().describe('Minutes before start')
};
const scope = z.enum(['this', 'following', 'all']);
const calendars = '/api/calendar/calendars';
const events = '/api/calendar/events';

type Fields = Record<string, z.ZodType>;
export interface Action {
	name: string;
	description: string;
	method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
	path: string;
	body?: Fields;
	query?: Fields;
}

export const actions: Action[] = [
	{ name: 'whoami', description: 'Check the connected mailbox identity.', method: 'GET', path: '/api/auth/me' },
	{ name: 'list_addresses', description: 'List sender addresses for this mailbox.', method: 'GET', path: '/api/addresses' },
	{ name: 'list_contacts', description: 'Find recent contacts.', method: 'GET', path: '/api/contacts', query: { q: optional } },
	{ name: 'list_threads', description: 'List or search conversations. Defaults to inbox.', method: 'GET', path: '/api/mail',
		query: { view: z.enum(['inbox','starred','drafts','sent','later','all','spam','trash']).optional(),
			q: optional, page: z.number().int().positive().optional(), domain: optional, unread: z.literal('1').optional() } },
	{ name: 'get_thread', description: 'Use latest_id or a message ID to read up to 20 messages. For older pages pass the earliest returned message ID as before.',
		method: 'GET', path: '/api/mail/{id}', query: { before: optional } },
	{ name: 'send_message', description: 'Send email now. Include text or HTML.', method: 'POST', path: '/api/mail',
		body: { ...delivery, to: z.string().min(1), subject: z.string() } },
	{ name: 'reply', description: 'Send a reply to the original correspondent now. Use a message ID.',
		method: 'POST', path: '/api/mail/{id}', body: delivery },
	{ name: 'mail_action', description: 'Apply an action to entire conversations by message IDs. Delete permanently removes them.',
		method: 'POST', path: '/api/mail/actions', body: {
			action: z.enum(['read','unread','star','unstar','trash','restore','delete','snooze','unsnooze','pin','unpin','archive','unarchive','spam','not-spam','inbox']),
			ids: z.array(id).min(1), until: optional.describe('Future ISO instant for snooze')
		} },
	{ name: 'save_draft', description: 'Save without sending. Supply id to replace a draft and include all fields to keep.',
		method: 'POST', path: '/api/drafts', body: { ...compose, id: id.optional(), to: optional, subject: optional, replyToEmailId: id.optional() } },
	{ name: 'delete_draft', description: 'Discard one draft.', method: 'DELETE', path: '/api/drafts/{id}' },
	{ name: 'list_calendars', description: 'List calendars and subscriptions.', method: 'GET', path: calendars },
	{ name: 'create_calendar', description: 'Create a calendar. Supply url only to subscribe to a public calendar feed.',
		method: 'POST', path: calendars, body: { ...calendar, url: optional } },
	{ name: 'update_calendar', description: 'Rename or recolor a calendar, or pass refresh alone to sync a subscription.',
		method: 'PATCH', path: calendars + '/{id}', body: { ...calendar, name: calendar.name.optional(), refresh: z.boolean().optional() } },
	{ name: 'delete_calendar', description: 'Delete a non-default calendar and its events.', method: 'DELETE', path: calendars + '/{id}' },
	{ name: 'import_calendar', description: 'Import iCalendar file contents into a writable calendar.', method: 'POST',
		path: '/api/calendar/import', body: { calendarId: id, ics: z.string().min(1) } },
	{ name: 'list_events', description: 'List occurrences from first day to exclusive end day, up to 400 days.',
		method: 'GET', path: events, query: { from: day, to: day, tz: optional } },
	{ name: 'create_event', description: 'Create an event. Attendees receive invitations.', method: 'POST', path: events, body: event },
	{ name: 'update_event', description: 'Replace an event by eventId. Preserve all desired fields. May email guests. Supply occurrenceKey for this or following.',
		method: 'PATCH', path: events + '/{id}', body: { ...event, scope, occurrenceKey: day.optional() } },
	{ name: 'delete_event', description: 'Delete by eventId. May email guests. Supply occurrence date for this or following.',
		method: 'DELETE', path: events + '/{id}', query: { scope, occurrence: day.optional() } }
];

export function pathFields(action: Action): Fields {
	return action.path.includes('{id}') ? { id } : {};
}

export async function invoke(client: QuickMailClient, action: Action, args: Record<string, unknown>) {
	const { method, body, query } = action;
	const path = action.path.replace('{id}', () => id.parse(args.id));
	const params = new URLSearchParams();
	for (const key of Object.keys(query ?? {})) {
		if (args[key] !== undefined) params.set(key, String(args[key]));
	}
	if (args.scope === 'this' || args.scope === 'following') {
		if (!args.occurrence && !args.occurrenceKey) throw new Error('An occurrence date is required.');
	}
	if (action.name === 'reply' || action.name === 'send_message') {
		if (!String(args.text ?? '').trim() && !String(args.html ?? '').trim() && !(args.attachments as unknown[])?.length) {
			throw new Error('Include text, HTML or an attachment.');
		}
	}
	return client.request(path + (params.size ? '?' + params : ''), {
		method, body: body ? JSON.stringify(z.object(body).parse(args)) : undefined
	});
}
