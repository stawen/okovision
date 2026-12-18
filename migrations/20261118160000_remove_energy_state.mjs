/** @param {import('knex').Knex} knex */
export async function up(knex) {
	if (!await knex.schema.hasTable('oko_resume_day')
		|| !await knex.schema.hasColumn('oko_resume_day', 'cumul_partiel')) {
		throw new Error('Synthèses énergétiques absentes.');
	}
	await knex('oko_resume_day').update({ cumul_partiel: null });
	await knex.schema.dropTableIfExists('oko_energy_state');
}

export async function down() {
	throw new Error('Retour arrière manuel : les synthèses énergétiques doivent être recalculées.');
}

export const config = { transaction: false };
