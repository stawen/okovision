import { describe, expect, it, vi } from 'vitest';
import type { Knex } from 'knex';
import { up } from '../../migrations/20261118160000_remove_energy_state.mjs';

describe('migration de suppression de l’état énergétique', () => {
	it('invalide les synthèses avant de supprimer la table', async () => {
		const update = vi.fn();
		const dropTableIfExists = vi.fn();
		const knex = Object.assign(vi.fn(() => ({ update })), {
			schema: {
				hasTable: vi.fn().mockResolvedValue(true),
				hasColumn: vi.fn().mockResolvedValue(true),
				dropTableIfExists
			}
		});
		await up(knex as unknown as Knex);
		expect(update).toHaveBeenCalledWith({ cumul_partiel: null });
		expect(dropTableIfExists).toHaveBeenCalledWith('oko_energy_state');
		expect(update.mock.invocationCallOrder[0]).toBeLessThan(dropTableIfExists.mock.invocationCallOrder[0]);
	});

	it('refuse la suppression si le schéma énergétique est absent', async () => {
		const dropTableIfExists = vi.fn();
		const knex = { schema: {
			hasTable: vi.fn().mockResolvedValue(true),
			hasColumn: vi.fn().mockResolvedValue(false),
			dropTableIfExists
		} };
		await expect(up(knex as unknown as Knex)).rejects.toThrow('Synthèses énergétiques absentes');
		expect(dropTableIfExists).not.toHaveBeenCalled();
	});
});
