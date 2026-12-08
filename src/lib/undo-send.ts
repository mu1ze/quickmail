/** How long Send waits before the message actually goes out, so it can be undone. */
export const UNDO_SEND_CHOICES = [0, 5, 10, 20, 30] as const;
export const DEFAULT_UNDO_SEND_SECONDS = 10;

export function isUndoSendChoice(value: unknown): value is (typeof UNDO_SEND_CHOICES)[number] {
	return typeof value === 'number' && (UNDO_SEND_CHOICES as readonly number[]).includes(value);
}

/** Anything unexpected (missing row, old data) falls back to the default. */
export function sanitizeUndoSendSeconds(value: unknown): number {
	return isUndoSendChoice(value) ? value : DEFAULT_UNDO_SEND_SECONDS;
}

export function undoSendLabel(seconds: number): string {
	return seconds === 0 ? 'Off — send right away' : `${seconds} seconds`;
}
