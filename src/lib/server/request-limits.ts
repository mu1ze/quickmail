export const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024;

export function webhookBodyTooLarge(contentLength: string | null): boolean {
	if (!contentLength) return false;
	const bytes = Number(contentLength);
	return !Number.isSafeInteger(bytes) || bytes < 0 || bytes > MAX_WEBHOOK_BODY_BYTES;
}

export function utf8ByteLength(value: string): number {
	return new TextEncoder().encode(value).byteLength;
}

/** Count bytes as they arrive, including chunked bodies without Content-Length. */
export async function readBoundedBody(
	stream: ReadableStream<Uint8Array> | null,
	limit: number
): Promise<Uint8Array<ArrayBuffer>> {
	if (!stream) return new Uint8Array();
	const reader = stream.getReader(),
		chunks: Uint8Array[] = [];
	let size = 0;
	try {
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > limit) {
				await reader.cancel();
				throw new Error('Request body too large');
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}
	const bytes = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.length;
	}
	return bytes;
}

export type RequestBudget = {
	/** Largest accepted body in bytes. */
	limit: number;
	/** Hourly allowance this request counts against, if any. */
	quota: 'mail' | 'draft' | 'mutation' | 'upload' | null;
	/** Whether to check message fields (to/subject/html…) and flags before the endpoint runs. */
	checkMessageFields: boolean;
	upload: boolean;
};

/** Size limit and hourly allowance for a mutating API request. */
export function requestBudget(pathname: string, method: string): RequestBudget {
	const upload = pathname === '/api/signature-assets';
	// Bulk archive/read/snooze is a mutation, not a send: it has its own
	// allowance and size limit so tidying the inbox can't block sending.
	const bulkActions = pathname === '/api/mail/actions';
	const large =
		!bulkActions &&
		(pathname === '/api/mail' || pathname === '/api/drafts' || /^\/api\/mail\/[^/]+$/.test(pathname));
	// Calendar files are imported as JSON text and can be larger than an ordinary request.
	const calendarImport = pathname === '/api/calendar/import';
	const limit = upload ? 1100000 : large ? 12000000 : calendarImport ? 3300000 : bulkActions ? 262144 : 65536;
	const quota = upload
		? 'upload'
		: pathname === '/api/drafts'
			? 'draft'
			: bulkActions
				? 'mutation'
				: large
					? method.toUpperCase() === 'POST' ? 'mail' : 'mutation'
					: null;
	return { limit, quota, checkMessageFields: large || bulkActions, upload };
}
