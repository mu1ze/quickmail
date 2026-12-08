import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { buildReplyRecipients, parseRecipientList } from './recipients';
import { invalidRecipients, recipientProblem } from './recipients';

describe('recipient lists', () => {
	test('splits comma-separated addresses and drops duplicates', () => {
		assert.deepEqual(parseRecipientList('ada@example.com, bob@example.com, ada@example.com'), [
			'ada@example.com',
			'bob@example.com'
		]);
		assert.deepEqual(parseRecipientList('not-an-address,  , c@d.co'), ['c@d.co']);
	});

	test('reply goes only to the other party', () => {
		assert.deepEqual(
			buildReplyRecipients({
				direction: 'inbound',
				from: 'alice@work.com',
				to: 'me@mail.com',
				cc: 'bob@work.com',
				self: 'me@mail.com',
				mode: 'reply'
			}),
			{ to: 'alice@work.com', cc: '' }
		);
	});

	test('reply-all copies other recipients except ourselves', () => {
		assert.deepEqual(
			buildReplyRecipients({
				direction: 'inbound',
				from: 'alice@work.com',
				to: 'me@mail.com, team@work.com',
				cc: 'bob@work.com, me@mail.com',
				self: 'me@mail.com',
				mode: 'replyAll'
			}),
			{ to: 'alice@work.com', cc: 'team@work.com, bob@work.com' }
		);
	});

	test('replying to sent mail keeps the original To', () => {
		assert.deepEqual(
			buildReplyRecipients({
				direction: 'outbound',
				from: 'me@mail.com',
				to: 'alice@work.com',
				cc: 'bob@work.com',
				self: 'me@mail.com',
				mode: 'replyAll'
			}),
			{ to: 'alice@work.com', cc: 'bob@work.com' }
		);
	});
});

describe('recipient problems are named in plain words', () => {
	test('names the entry that is not an address instead of dropping it', () => {
		assert.deepEqual(invalidRecipients('bob, alice@example.com'), ['bob']);
		assert.match(recipientProblem({ to: 'bob, alice@example.com' })!, /"bob" isn't a complete email address/);
	});
	test('accepts display-name form and semicolons', () => {
		assert.deepEqual(invalidRecipients('Ada <ada@example.com>; bo@example.co.uk'), []);
		assert.equal(recipientProblem({ to: 'Ada <ada@example.com>' }), null);
	});
	test('lists several bad entries and asks for at least one recipient', () => {
		assert.match(recipientProblem({ to: 'a@b', cc: 'carol' })!, /"a@b", "carol"/);
		assert.equal(recipientProblem({ to: '  ' }), 'Add at least one recipient.');
		assert.equal(recipientProblem({ bcc: 'x@example.com' }), null);
	});
});
