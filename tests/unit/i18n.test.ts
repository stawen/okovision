import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import Layout from '../../src/routes/+layout.svelte';
import { handle, handleError } from '../../src/hooks.server';
import { numberLocale, uiMessages } from '../../src/lib/ui/i18n';
import { setupMessages } from '../../src/lib/ui/setup';
import { boilerConfigurationText } from '../../src/lib/ui/boiler-configurations';

vi.mock('../../src/lib/server/setup', () => ({ getSetupStatus: async () => 'ready' }));
vi.mock('../../src/lib/server/scheduler', () => ({ initializeJobs: vi.fn() }));

describe('langue de l’interface', () => {
	afterEach(() => vi.unstubAllEnvs());

	it.each([
		['FR', 'fr'],
		['en', 'en'],
		['es', 'es'],
		['DE', 'de']
	] as const)('transmet %s au layout et au HTML initial', async (configured, expected) => {
		vi.stubEnv('APP_LANG', configured);
		const partialEvent: Pick<RequestEvent, 'locals' | 'cookies' | 'setHeaders' | 'url' | 'route'> = {
			locals: { language: 'fr', member: null },
			cookies: { get: () => undefined, getAll: () => [], set: vi.fn(), delete: vi.fn(), serialize: vi.fn(), parse: vi.fn() },
			setHeaders: vi.fn(), url: new URL('http://localhost/'), route: { id: '/' }
		};
		const event = partialEvent as RequestEvent;
		const response = await handle({
			event,
			resolve: async (_event, options) => {
				const html = await options?.transformPageChunk?.({ html: '<html lang="%app.language%">', done: true });
				return new Response(html);
			}
		});
		expect(event.locals.language).toBe(expected);
		expect(await response.text()).toContain(`<html lang="${expected}">`);
	});

	it('refuse une langue invalide sans utiliser une autre langue', async () => {
		vi.stubEnv('APP_LANG', 'IT');
		const event = { locals: {} } as RequestEvent;
		await expect(handle({ event, resolve: async () => new Response() })).rejects.toThrow('APP_LANG');
	});

	it.each([
		['fr', 'Aller au contenu', 'Navigation principale'],
		['en', 'Skip to content', 'Main navigation'],
		['es', 'Saltar al contenido', 'Navegación principal'],
		['de', 'Zum Inhalt springen', 'Hauptnavigation']
	] as const)('traduit le layout en %s', (language, skip, navigation) => {
		const children = createRawSnippet(() => ({ render: () => '<div></div>' }));
		const { body } = render(Layout, { props: { params: {}, data: { language, member: null, pathname: '/' }, children } });
		expect(body).toContain(skip);
		expect(body).toContain(`aria-label="${navigation}"`);
	});

	it('fournit les dictionnaires espagnol et allemand ainsi que leurs formats régionaux', () => {
		expect(uiMessages('es').pageTitle).toBe('OkoVision — Supervisión de la caldera');
		expect(uiMessages('de').pageTitle).toBe('OkoVision — Kesselüberwachung');
		expect(numberLocale('es')).toBe('es-ES');
		expect(numberLocale('de')).toBe('de-DE');
		expect(setupMessages('es').title).toBe('Configuración posterior a la instalación');
		expect(setupMessages('de').title).toBe('Nachinstallation');
		expect(boilerConfigurationText('es').save).toBe('Guardar y aplicar');
		expect(boilerConfigurationText('de').save).toBe('Speichern und anwenden');
	});

	it('traduit les erreurs de framework sans exposer de détails internes', () => {
		const event = { locals: { language: 'es' } } as RequestEvent;
		expect(handleError({ kind: 'framework', error: { status: 404, message: 'Not Found' }, event }))
			.toEqual({ message: 'Página no encontrada.' });
		const output = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			expect(handleError({ kind: 'unknown', error: new Error('détail privé'), event }))
				.toEqual({ message: 'Se ha producido un error interno.' });
			expect(output).toHaveBeenCalledOnce();
		} finally {
			output.mockRestore();
		}
	});
});
