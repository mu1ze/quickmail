# API reference

Create a key under **Settings → API keys**. Pass it as `Authorization: Bearer qm_live_…`. Keys are shown once, stored as hashes, and can be revoked. JSON mutations use `Content-Type: application/json`. Endpoints operate on the authenticated user's data. Errors generally return JSON with an `error` field; missing credentials return 401 and insufficient scope returns 403.

Scopes are independent: `mail:read`, `mail:send`, `mail:draft`, `calendar:read`, `calendar:write`, and `admin`. The bearer API is allowlisted; browser-session endpoints such as API key management, calendar settings, invitation responses and mail invitation actions are not available to bearer keys. `admin` grants access to admin and domain endpoints and address management, subject to the user's own privileges; it does not automatically grant mail or calendar scopes.

## Mail

| Method and path | Scope | Operation |
| --- | --- | --- |
| GET `/api/mail` | `mail:read` | List conversations. `view` is `inbox` (default), `starred`, `drafts`, `sent`, `later`, `all`, `spam`, or `trash`. Supports `q`, `page`, `unread=1`, `starred=1`, `attachments=1`, `label`, `category`, and `needs`. |
| GET `/api/mail/:id` | `mail:read` | Read up to 20 messages using a message ID (latest_id from the list). If hasOlder is true, pass the earliest returned message ID as before. |
| GET `/api/mail/:id/attachments/:attachmentId` | `mail:read` | Download an attachment. |
| POST `/api/mail` | `mail:send` | Send a new message. |
| POST `/api/mail/:id` | `mail:send` | Reply to a message. |
| PATCH `/api/mail/:id` | Depends on fields | Change conversation flags; `messageOnly` limits the change to one message. |
| DELETE `/api/mail/:id` | `mail:read` and `mail:send` | Permanently delete a conversation. |
| POST `/api/mail/actions` | Depends on action | Apply a bulk mailbox action. |
| POST `/api/drafts` | `mail:draft` | Create or update a draft. |
| DELETE `/api/drafts/:id` | `mail:draft` | Delete a draft. |
| GET `/api/contacts` | `mail:read` | List contacts. |
| GET `/api/addresses` | Any mail scope or `admin` | List sending addresses. |

For example, send `{"to":"you@example.com","subject":"Hello","text":"Hi"}` to `/api/mail`. Optional fields include `cc`, `bcc`, `html`, `fromAddressId`, `attachments`, `signatureId`, `draftId`, and `sendId`. A successful send returns `{ "ok": true, "id": "…" }`, potentially with a warning. `sendId` supports deduplication; a completed duplicate returns `duplicate: true`. Sending a draft attempts to remove it after delivery. Replies accept body content and optional recipient overrides; otherwise the recipient and subject come from the original message.

Save a draft with `POST /api/drafts`, for example `{"to":"you@example.com","subject":"Review","text":"Draft text"}`. The response contains its `id`; supply that `id` in a subsequent POST to update it. Other fields include `cc`, `bcc`, `html`, `fromAddressId`, `replyToEmailId`, and `attachments`. A draft key cannot read drafts: reading the drafts view requires `mail:read`. Saving a draft does not send it.

For bulk actions, POST `{"action":"star","ids":["message-or-thread-id"]}`. Actions `read`, `unread`, `star`, `unstar`, `pin`, `unpin`, `snooze`, `unsnooze`, `archive`, `unarchive`, `spam`, `not-spam`, and `inbox` require `mail:read`. `trash`, `restore`, `delete`, `read-all`, and `empty-trash` require both `mail:read` and `mail:send`. `snooze` also takes `until`; `read-all` and `empty-trash` do not require IDs. The same per-action permissions apply to PATCH flags, including `isRead`, `isStarred`, `isPinned`, `isArchived`, `isSpam`, `trashed`, and `snoozedUntil`.

## Calendar

`calendar:read` can list calendars and occurrences. `calendar:write` also permits those reads, as well as all mutations below. Calendar write operations involving attendees can send invitations, updates, or cancellations by email. Check the returned `warnings` for delivery problems.

| Method and path | Operation |
| --- | --- |
| GET `/api/calendar/calendars` | List calendars; returns `calendars`. |
| POST `/api/calendar/calendars` | Create a calendar with `name`, optional `color`, and optional `url` for a read-only subscription. |
| PATCH `/api/calendar/calendars/:id` | Change `name` or `color`, or send `{"refresh":true}` to refresh a subscription. |
| DELETE `/api/calendar/calendars/:id` | Delete a calendar; the main calendar cannot be deleted. |
| GET `/api/calendar/events?from=2026-11-01&to=2026-12-01&tz=America%2FToronto` | List occurrences, including recurring instances. Dates are in `tz` (default UTC); `to` is exclusive and the window is at most 400 days. |
| POST `/api/calendar/events` | Create an event; returns `id` and `warnings`. |
| PATCH `/api/calendar/events/:id` | Update an event; include the event fields and optional `scope` and `occurrenceKey`. |
| DELETE `/api/calendar/events/:id?scope=this&occurrence=2026-11-14` | Delete an event or part of a series; returns `ok` and `warnings`. |
| POST `/api/calendar/import` | Import iCalendar text using `{"calendarId":"…","ics":"…"}`. Re-importing replaces matching imported events. |

Example event body:

```json
{
  "calendarId": "calendar-id",
  "title": "Planning",
  "start": "2026-11-20T19:00:00Z",
  "end": "2026-11-20T20:00:00Z",
  "allDay": false,
  "timeZone": "America/Toronto",
  "location": "Office",
  "description": "Weekly planning",
  "rrule": "FREQ=WEEKLY;BYDAY=FR",
  "attendees": [{ "email": "guest@example.com" }],
  "reminders": [15]
}
```

Timed events use ISO instants; all-day events use `YYYY-MM-DD` dates with an exclusive end. `timeZone` is an IANA zone. Recurrence rules must be supported by the server. Reminders are minutes before the event, up to five, each no more than four weeks. For a repeating event, edit `scope` is `this`, `following`, or `all` (default); `occurrenceKey` identifies the occurrence date. Delete uses the same scope values and the query parameter `occurrence`. Subscribed calendars are read-only. For invitations organized by someone else, event updates can change the calendar and reminders, while the organizer controls event details.
