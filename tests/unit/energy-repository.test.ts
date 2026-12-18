import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'mysql2/promise';
import { createEnergyRepository } from '../../src/lib/server/repositories/energy';

function database(initial: 'unavailable' | 'dirty' | 'ready' = 'ready') {
	const rows = [
		{ day: '2026-01-01', consumption: '2', cycles: 1, partial: initial === 'ready' ? 0 : null },
		{ day: '2026-01-02', consumption: '3', cycles: 2, partial: initial === 'ready' ? 0 : null }
	];
	const written: unknown[][] = [];
	let failWrite = false;
	let failAfter = Number.POSITIVE_INFINITY;
	const execute = vi.fn(async (sql: string, values: unknown[] = []) => {
		if (sql.includes('information_schema.COLUMNS')) return [[{ count: initial === 'unavailable' ? 0 : 1, legacy: 0, migrations: 1 }]];
		if (sql.includes('FROM knex_migrations')) return [[{ count: 1 }]];
		if (sql.startsWith('SELECT COUNT(*) AS count FROM oko_resume_day')) {
			return [[{ count: rows.filter((row) => row.partial === null).length }]];
		}
		if (sql === 'UPDATE oko_resume_day SET cumul_partiel = NULL') {
			for (const row of rows) row.partial = null;
			return [{ affectedRows: rows.length }];
		}
		if (sql.includes('FROM oko_configuration')) return [[
			{ param: 'pciPellet', value: '5' }, { param: 'rendementChaudiere', value: '90' }
		]];
		if (sql.includes('FROM oko_resume_day ORDER BY')) return [rows];
		if (sql.includes('FROM oko_silo_events')) return [[
			{ id: 1, day: '2026-01-01', quantity: 10, price: 4 }
		]];
		if (sql.startsWith('UPDATE oko_resume_day')) {
			if (failWrite || written.length >= failAfter) throw new Error('interrupted');
			written.push(values);
			const row = rows.find((item) => item.day === values.at(-1));
			if (!row) throw new Error('Missing row');
			row.partial = Number(values[6]);
			return [{ affectedRows: 1 }];
		}
		throw new Error(`Unexpected SQL: ${sql}`);
	});
	const repository = createEnergyRepository({ execute } as unknown as Pick<Pool, 'execute'>);
	return {
		repository, execute, written, rows,
		fail: () => { failWrite = true; },
		failAfterOne: () => { failAfter = 1; },
		recover: () => { failWrite = false; failAfter = Number.POSITIVE_INFINITY; }
	};
}

describe('recalcul énergétique automatique', () => {
	it('recalcule les synthèses dans l’ordre après une modification', async () => {
		const db = database();
		await db.repository.mutate(new AbortController().signal, async () => { db.rows[0].consumption = '4'; });
		expect(db.written.map((row) => row.at(-1))).toEqual(['2026-01-01', '2026-01-02']);
		expect(db.written[1][2]).toBe(31.5);
		await expect(db.repository.status()).resolves.toBe('ready');
	});

	it('masque les données après une interruption et reprend automatiquement au prochain changement', async () => {
		const db = database();
		db.fail();
		await expect(db.repository.rebuild(new AbortController().signal)).rejects.toThrow('interrupted');
		await expect(db.repository.status()).resolves.toBe('dirty');
		db.recover();
		await db.repository.mutate(new AbortController().signal, async () => 'saved');
		await expect(db.repository.status()).resolves.toBe('ready');
		expect(db.written).toHaveLength(2);
	});

	it('reste indisponible si le recalcul est interrompu après une écriture partielle', async () => {
		const db = database();
		db.failAfterOne();
		await expect(db.repository.rebuild(new AbortController().signal)).rejects.toThrow('interrupted');
		expect(db.rows.map((row) => row.partial)).toEqual([0, null]);
		await expect(db.repository.status()).resolves.toBe('dirty');
		db.recover();
		await db.repository.rebuild(new AbortController().signal);
		await expect(db.repository.status()).resolves.toBe('ready');
	});

	it('préserve les écritures legacy sans migration et invalide après erreur de mutation', async () => {
		const legacy = database('unavailable');
		await expect(legacy.repository.mutate(new AbortController().signal, async () => 'saved')).resolves.toBe('saved');
		expect(legacy.execute).toHaveBeenCalledOnce();
		const db = database();
		await expect(db.repository.mutate(new AbortController().signal, async () => {
			throw new Error('write failed');
		})).rejects.toThrow('write failed');
		await expect(db.repository.status()).resolves.toBe('dirty');
	});

	it('rétablit les résultats après un refus sans écriture et invalide un recalcul annulé', async () => {
		const db = database();
		const error = new Error('invalid input');
		await expect(db.repository.mutate(new AbortController().signal, async () => {
			throw error;
		}, (cause) => cause === error)).rejects.toBe(error);
		await expect(db.repository.status()).resolves.toBe('ready');
		const controller = new AbortController();
		controller.abort();
		await expect(db.repository.rebuild(controller.signal)).rejects.toThrow();
		await expect(db.repository.status()).resolves.toBe('dirty');
	});

	it('refuse les résultats tant que la migration de suppression est en attente', async () => {
		const db = database();
		db.execute.mockResolvedValueOnce([[{ count: 1, legacy: 1, migrations: 1 }]]);
		await expect(db.repository.status()).resolves.toBe('unavailable');
	});

	it('ne recalcule pas une base legacy dont les colonnes existent avant migration', async () => {
		const db = database();
		db.execute.mockResolvedValueOnce([[{ count: 1, legacy: 0, migrations: 1 }]])
			.mockResolvedValueOnce([[{ count: 0 }]]);
		await expect(db.repository.status()).resolves.toBe('unavailable');
	});
});
