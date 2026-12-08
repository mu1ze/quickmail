export class ConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ConfigError';
	}
}

/**
 * A table or column that a not-yet-applied migration adds. Only this case may
 * fall back to defaults; any other database error is a real outage.
 */
export function isMissingSchemaError(error: unknown): boolean {
	return error instanceof Error && /no such (column|table)/i.test(error.message);
}
