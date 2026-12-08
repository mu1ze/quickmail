import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { DEFAULT_UNDO_SEND_SECONDS, isUndoSendChoice, sanitizeUndoSendSeconds, undoSendLabel } from './undo-send';

describe('undo send window', () => {
	test('accepts only the offered choices', () => {
		for (const seconds of [0, 5, 10, 20, 30]) assert.equal(isUndoSendChoice(seconds), true);
		for (const value of [-1, 7, 31, 600, '10', null, undefined, Number.NaN]) assert.equal(isUndoSendChoice(value), false);
	});

	test('falls back to the default for anything else', () => {
		assert.equal(DEFAULT_UNDO_SEND_SECONDS, 10);
		assert.equal(sanitizeUndoSendSeconds(20), 20);
		assert.equal(sanitizeUndoSendSeconds(0), 0);
		assert.equal(sanitizeUndoSendSeconds(999), 10);
		assert.equal(sanitizeUndoSendSeconds(null), 10);
	});

	test('labels say what happens', () => {
		assert.match(undoSendLabel(0), /right away/);
		assert.equal(undoSendLabel(30), '30 seconds');
	});
});
