/**
 * One JSON line per event so Workers Logs can filter and group them.
 * Log ids and codes, never message bodies, passwords or tokens.
 */
type Fields = Record<string, unknown>;

function serializeError(error: unknown): Fields {
	if (error instanceof Error) {
		const extra = error as Error & { code?: unknown; status?: unknown };
		return {
			errorName: error.name,
			errorMessage: error.message,
			...(extra.code !== undefined ? { errorCode: extra.code } : {}),
			...(extra.status !== undefined ? { errorStatus: extra.status } : {}),
			stack: error.stack?.split('\n').slice(0, 6).join('\n')
		};
	}
	return { errorMessage: String(error) };
}

function write(level: 'info' | 'warn' | 'error', event: string, fields: Fields = {}, error?: unknown): void {
	const line = JSON.stringify({ level, event, ...fields, ...(error !== undefined ? serializeError(error) : {}) });
	if (level === 'error') console.error(line);
	else if (level === 'warn') console.warn(line);
	else console.log(line);
}

export const log = {
	info: (event: string, fields?: Fields) => write('info', event, fields),
	warn: (event: string, fields?: Fields, error?: unknown) => write('warn', event, fields, error),
	error: (event: string, fields?: Fields, error?: unknown) => write('error', event, fields, error)
};
