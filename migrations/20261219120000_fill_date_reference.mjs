/** @param {number} year @param {Set<string>} existing */
export function missingDates(year, existing) {
	const days = [];
	const end = Date.UTC(year + 26, 0, 1);
	for (let timestamp = Date.UTC(year - 3, 0, 1); timestamp < end; timestamp += 86400000) {
		const day = new Date(timestamp).toISOString().slice(0, 10);
		if (!existing.has(day)) days.push({ jour: day });
	}
	return days;
}

/** @param {string} timezone @param {Date} now */
export function calendarYear(timezone, now) {
	const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric' }).formatToParts(now);
	return Number(parts.find((part) => part.type === 'year')?.value);
}

/** @param {import('knex').Knex} knex */
export async function up(knex) {
	if (!await knex.schema.hasTable('oko_dateref') || !await knex.schema.hasColumn('oko_dateref', 'jour')) {
		throw new Error('Calendrier oko_dateref absent ou incompatible.');
	}
	const configured = await knex('oko_configuration').select('value').where({ param: 'timezone' }).first();
	const timezone = knex.userParams.setupTimezone || configured?.value || 'UTC';
	const year = calendarYear(timezone, new Date());
	if (!Number.isSafeInteger(year) || year < 1003 || year > 9974) throw new Error('Année du calendrier invalide.');

	const start = `${year - 3}-01-01`;
	const end = `${year + 25}-12-31`;
	const rows = await knex('oko_dateref')
		.select(knex.raw("DATE_FORMAT(??, '%Y-%m-%d') AS ??", ['jour', 'day']))
		.whereBetween('jour', [start, end]);
	const days = missingDates(year, new Set(rows.map((row) => row.day)));
	if (days.length) await knex.batchInsert('oko_dateref', days, 1000);
}

export async function down() {
	throw new Error('Retour arrière manuel : les dates ajoutées ne peuvent pas être distinguées des dates existantes.');
}

export const config = { transaction: false };
