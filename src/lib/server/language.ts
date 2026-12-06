import type { Language } from '../ui/i18n.ts';
import { loadServerEnvironment } from './environment.ts';

export class InvalidLanguageError extends Error {
	constructor() {
		super('APP_LANG doit être FR, EN, ES ou DE / APP_LANG must be FR, EN, ES or DE.');
		this.name = 'InvalidLanguageError';
	}
}

export function getAppLanguage(): Language {
	loadServerEnvironment();
	const language = process.env.APP_LANG?.trim().toUpperCase() ?? 'FR';
	switch (language) {
		case 'FR': return 'fr';
		case 'EN': return 'en';
		case 'ES': return 'es';
		case 'DE': return 'de';
		default: throw new InvalidLanguageError();
	}
}
