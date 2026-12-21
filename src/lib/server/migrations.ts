import createKnex from 'knex';
import knexConfig from '../../../knexfile.js';

export async function runPendingMigrations(): Promise<string[]> {
	const knex = createKnex(knexConfig);
	try {
		const [, applied] = await knex.migrate.latest();
		return applied;
	} finally {
		await knex.destroy();
	}
}
