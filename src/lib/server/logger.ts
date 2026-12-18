import { getMessages, type LogMessageKey } from './messages.ts';
import { InvalidLanguageError } from './language.ts';

type LogContext = Readonly<{ component: string }>;
type LogFields = Readonly<Record<string, unknown>>;

function serializeCause(cause: unknown): Record<string, string> {
	if (!(cause instanceof Error)) return { errorType: typeof cause };

	const result: Record<string, string> = {
		errorType: cause.name,
		errorMessage: cause.message,
		...(cause.stack ? { errorStack: cause.stack } : {})
	};
	const seen = new Set<Error>();
	let current: unknown = cause;
	for (let depth = 0; current instanceof Error && depth < 5 && !seen.has(current); depth++) {
		seen.add(current);
		const prefix = depth === 0 ? 'error' : `cause${depth}`;
		if (depth > 0) result[`${prefix}Type`] = current.name;
		if ('code' in current && typeof current.code === 'string'
			&& /^[a-zA-Z0-9_-]{1,64}$/.test(current.code)) {
			result[`${prefix}Code`] = current.code;
		}
		current = current.cause;
	}
	return result;
}

function write(
	level: 'info' | 'error',
	context: LogContext,
	event: LogMessageKey,
	fields: LogFields,
	cause?: unknown
): void {
	let message: string;
	try {
		message = getMessages()[event];
	} catch (error) {
		// Logging must still work when the configured UI language is invalid.
		if (!(error instanceof InvalidLanguageError)) throw error;
		console.error(JSON.stringify({
			...fields,
			timestamp: new Date().toISOString(),
			level: 'error',
			component: context.component,
			event,
			message: error.message,
			...(level === 'error' ? serializeCause(cause) : {})
		}));
		return;
	}
	const entry = {
		...fields,
		timestamp: new Date().toISOString(),
		level,
		component: context.component,
		event,
		message,
		...(level === 'error' ? serializeCause(cause) : {})
	};
	console[level](JSON.stringify(entry));
}

export const logger = {
	child(context: LogContext) {
		return {
			info(event: LogMessageKey, fields: LogFields = {}): void {
				write('info', context, event, fields);
			},
			error(event: LogMessageKey, cause: unknown, fields: LogFields = {}): void {
				write('error', context, event, fields, cause);
			}
		};
	}
};
