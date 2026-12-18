import { error, fail } from '@sveltejs/kit';
import { configurationParameters } from '#lib/configuration.js';
import { estimatedEnergyPreferenceCookie, showEstimatedEnergyFromCookie } from '#lib/history-chart-preference.js';
import { readConfiguration, saveConfiguration } from '#lib/server/config.js';
import { withWriteLock } from '#lib/server/collection.js';
import { createEnergyRepository } from '#lib/server/repositories/energy.js';
import { logger } from '#lib/server/logger.js';
import { parseSetupValues } from '#lib/server/setup.js';
import { setupMessages } from '#lib/ui/setup.js';
import type { Actions, PageServerLoad } from './$types';

const log = logger.child({ component: 'administration-settings' });

function requireAdmin(member: App.Locals['member'], message: string): void {
	if (member?.type !== 'admin') error(403, message);
}

function submittedValues(form: FormData): Record<string, string> {
	return Object.fromEntries(configurationParameters.map((param) => [
		param, String(form.get(param) ?? '').slice(0, 255)
	]));
}

export const load: PageServerLoad = async ({ locals, cookies }) => {
	const text = setupMessages(locals.language);
	requireAdmin(locals.member, text.settingsForbidden);
	try {
		return {
			language: locals.language,
			values: await readConfiguration(),
			showEstimatedEnergy: showEstimatedEnergyFromCookie(cookies.get(estimatedEnergyPreferenceCookie))
		};
	} catch (cause) {
		log.error('settingsLoadFailed', cause);
		error(503, text.settingsUnavailable);
	}
};

export const actions: Actions = {
	default: async ({ request, locals, cookies }) => {
		const text = setupMessages(locals.language);
		requireAdmin(locals.member, text.settingsForbidden);
		const form = await request.formData();
		const showEstimatedEnergy = form.get('showEstimatedEnergy') === '1';
		let values;
		try {
			values = parseSetupValues(form);
		} catch (cause) {
			log.info('settingsInvalid', { error: cause instanceof Error ? cause.message : 'invalid' });
			return fail(400, { message: text.settingsInvalid, values: submittedValues(form), showEstimatedEnergy });
		}

		try {
			await withWriteLock(request.signal, async (db, signal) =>
				createEnergyRepository(db).mutate(signal, () => saveConfiguration(db, values))
			);
			cookies.set(estimatedEnergyPreferenceCookie, showEstimatedEnergy ? '1' : '0', {
				path: '/',
				httpOnly: true,
				sameSite: 'lax',
				maxAge: 60 * 60 * 24 * 365
			});
			return { success: true, values, showEstimatedEnergy };
		} catch (cause) {
			log.error('settingsSaveFailed', cause);
			return fail(503, { message: text.settingsSaveFailed, values, showEstimatedEnergy });
		}
	}
};
