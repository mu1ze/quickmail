/**
 * Errors whose message is safe and useful to show the person who caused them.
 * Anything else is treated as our fault: logged in full, shown generically.
 */
export class UserInputError extends Error {
	readonly status: number = 400;
	constructor(message: string) {
		super(message);
		this.name = 'UserInputError';
	}
}

/** The person is signed in but not allowed to do this. */
export class ForbiddenError extends UserInputError {
	override readonly status = 403;
	constructor(message: string) {
		super(message);
		this.name = 'ForbiddenError';
	}
}
