import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createConnection, type RowDataPacket } from 'mysql2/promise';
import { configurationParameters, type ConfigurationValues } from '../../src/lib/configuration.ts';
import { databaseOptions } from '../../src/lib/server/database.ts';
import { completeSetup, getSetupStatus, SetupError } from '../../src/lib/server/setup.ts';
import { createUsersRepository } from '../../src/lib/server/repositories/users.ts';
import { createEnergyRepository } from '../../src/lib/server/repositories/energy.ts';
import { createHistoryRepository } from '../../src/lib/server/repositories/history.ts';
import { todayInTimezone } from '../../src/lib/utils/dates.ts';

test('post-installation sur la base Docker vierge dédiée', async (t) => {
	process.env.DB_ADRESSE = `127.0.0.1:${process.env.DEV_SETUP_TEST_DB_PORT || 3310}`;
	const connection = await createConnection(databaseOptions(process.env));
	const values: ConfigurationValues = {
		chaudiere: '192.168.1.23', tcRef: '20', poidsPellet: '150', surfaceMaison: '120',
		timezone: 'Europe/Paris', hasSilo: '0', siloSize: '', ashtray: '',
		pciPellet: '4.90', rendementChaudiere: '89.50'
	};
	const password = 'setup-test-private-password';
	try {
		assert.equal(await getSetupStatus(connection), 'install');
		const [tables] = await connection.query<RowDataPacket[]>('SHOW TABLES');
		assert.equal(tables.length, 0, 'utiliser uniquement db-setup-test fraîchement créée');

		await t.test('refuse un compte sans mot de passe choisi avant toute installation', async () => {
			await assert.rejects(completeSetup(values, '', false), (error) =>
				error instanceof SetupError && error.code === 'invalid');
			assert.equal((await connection.query<RowDataPacket[]>('SHOW TABLES'))[0].length, 0);
		});

		await t.test('installe une base réellement vierge sans confirmation forcée', async () => {
			await completeSetup(values, password, false);
			assert.equal(await getSetupStatus(connection), 'matrix');
			assert.equal((await connection.query<RowDataPacket[]>("SHOW TABLES LIKE 'oko_energy_state'"))[0].length, 0);
			const startDate = todayInTimezone(values.timezone);
			const [seasons] = await connection.query<RowDataPacket[]>(
				"SELECT saison, DATE_FORMAT(date_debut, '%Y-%m-%d') AS startDate FROM oko_saisons"
			);
			assert.equal(seasons.length, 1);
			assert.equal(seasons[0].saison, `${startDate.slice(0, 4)}-${Number(startDate.slice(0, 4)) + 1}`);
			assert.equal(seasons[0].startDate, startDate);
			const users = createUsersRepository(connection);
			assert.equal((await users.authenticate('admin', password))?.type, 'admin');
			assert.ok(await users.getAdminBoilerCredentials());
			const [admins] = await connection.execute<RowDataPacket[]>(
				'SELECT pass FROM oko_user WHERE user = ?', ['admin']
			);
			assert.equal(admins.length, 1);
			assert.match(admins[0].pass, /^scrypt\$/);
		});

		await t.test('recalcule les synthèses invalidées sans table d’état', async () => {
			await connection.execute(
				"INSERT INTO oko_resume_day (jour, conso_kg, nb_cycle) VALUES ('2026-01-01', 2, 1), ('2026-01-02', 3, 2)"
			);
			const energy = createEnergyRepository(connection);
			assert.equal(await energy.status(), 'dirty');
			await energy.rebuild(new AbortController().signal);
			assert.equal(await energy.status(), 'ready');
			const [rows] = await connection.query<RowDataPacket[]>(
				'SELECT conso_kwh, cumul_kg, cumul_kwh, cumul_partiel FROM oko_resume_day ORDER BY jour'
			);
			assert.deepEqual(rows.map((row) => [
				Number(row.conso_kwh), Number(row.cumul_kg), Number(row.cumul_kwh), Number(row.cumul_partiel)
			]), [[8.77, 2, 8.77, 0], [13.16, 5, 21.93, 0]]);
			await connection.execute("INSERT INTO oko_dateref (jour) VALUES ('2026-01-01'), ('2026-01-02')");
			const history = createHistoryRepository(connection);
			assert.equal((await history.getMonthlyHistory(1, 2026, true)).indicators.energy, 21.93);
			await connection.execute("UPDATE oko_resume_day SET cumul_partiel = NULL WHERE jour = '2026-01-02'");
			assert.equal((await history.getMonthlyHistory(1, 2026, true)).indicators.energy, null);
			await connection.execute("DELETE FROM oko_dateref WHERE jour IN ('2026-01-01', '2026-01-02')");
			await connection.execute("DELETE FROM oko_resume_day WHERE jour IN ('2026-01-01', '2026-01-02')");
		});

		await t.test('protège une base partielle sans confirmation destructive', async () => {
			await connection.query('DROP TABLE oko_capteur');
			await connection.execute("INSERT INTO oko_resume_day (jour, conso_kg) VALUES ('2026-01-01', 123)");
			assert.equal(await getSetupStatus(connection), 'partial');
			await assert.rejects(completeSetup(values, password, false), (error) =>
				error instanceof SetupError && error.code === 'force-required');
			assert.equal((await connection.query<RowDataPacket[]>('SELECT conso_kg FROM oko_resume_day'))[0][0].conso_kg, '123.00');
		});

		await t.test('installe explicitement le SQL et le nouveau compte sans mesures de démonstration', async () => {
			await completeSetup(values, password, true);
			assert.equal(await getSetupStatus(connection), 'matrix');
			assert.equal((await connection.query<RowDataPacket[]>("SHOW TABLES LIKE 'oko_energy_state'"))[0].length, 0);
			const [summaryColumns] = await connection.query<RowDataPacket[]>('SHOW COLUMNS FROM oko_resume_day');
			assert.ok(summaryColumns.some((column) => column.Field === 'conso_kwh'));
			const [columns] = await connection.query<RowDataPacket[]>('SHOW COLUMNS FROM oko_configuration');
			assert.deepEqual(columns.map((column) => column.Field), ['param', 'value']);
			const [rows] = await connection.query<RowDataPacket[]>('SELECT param, value FROM oko_configuration');
			assert.deepEqual(rows.map((row) => row.param).sort(), [...configurationParameters].sort());
			assert.equal(rows.find((row) => row.param === 'surfaceMaison')?.value, '120');
			const users = createUsersRepository(connection);
			assert.equal((await users.authenticate('admin', password))?.type, 'admin');
			assert.equal(await users.authenticate('admin', 'okouser'), null);
			assert.ok(await users.getAdminBoilerCredentials());
			for (const table of ['oko_resume_day', 'oko_historique_full']) {
				assert.equal((await connection.query<RowDataPacket[]>(`SELECT COUNT(*) AS count FROM ${table}`))[0][0].count, 0);
			}
		});

		await t.test('refuse une seconde installation et préserve les données', async () => {
			await connection.execute("INSERT INTO oko_resume_day (jour, conso_kg) VALUES ('2026-01-02', 10)");
			await assert.rejects(completeSetup(values, password, true), (error) =>
				error instanceof SetupError && error.code === 'complete');
			assert.equal((await connection.query<RowDataPacket[]>('SELECT conso_kg FROM oko_resume_day'))[0][0].conso_kg, '10.00');
		});

		await t.test('complète une surface vide sans réinstaller et respecte le verrou concurrent', async () => {
			const boilerCredentials = { username: 'setup-boiler-user', password: 'setup-boiler-password' };
			await connection.execute(
				'UPDATE oko_user SET login_boiler = ?, pass_boiler = ? WHERE user = ?',
				[boilerCredentials.username, Buffer.from(boilerCredentials.password).toString('base64'), 'admin']
			);
			await connection.execute("UPDATE oko_configuration SET value = '' WHERE param = 'surfaceMaison'");
			assert.equal(await getSetupStatus(connection), 'configure');
			await connection.query("SELECT GET_LOCK(CONCAT(DATABASE(), ':setup'), 0)");
			try {
				await assert.rejects(completeSetup(values, '', false), (error) =>
					error instanceof SetupError && error.code === 'busy');
			} finally {
				await connection.query("SELECT RELEASE_LOCK(CONCAT(DATABASE(), ':setup'))");
			}
			await completeSetup(values, '', false);
			assert.equal(await getSetupStatus(connection), 'matrix');
			assert.equal((await connection.query<RowDataPacket[]>('SELECT COUNT(*) AS count FROM oko_saisons'))[0][0].count, 1);
			assert.equal((await connection.query<RowDataPacket[]>('SELECT conso_kg FROM oko_resume_day'))[0][0].conso_kg, '10.00');
			assert.equal((await createUsersRepository(connection).authenticate('admin', password))?.type, 'admin');
			await connection.execute('DELETE FROM oko_configuration');
			assert.equal(await getSetupStatus(connection), 'configure');
			await completeSetup(values, '', false);
			assert.equal(await getSetupStatus(connection), 'matrix');
			assert.equal((await connection.query<RowDataPacket[]>('SELECT COUNT(*) AS count FROM oko_configuration'))[0][0].count, configurationParameters.length);
			assert.equal((await connection.query<RowDataPacket[]>('SELECT conso_kg FROM oko_resume_day'))[0][0].conso_kg, '10.00');
			assert.deepEqual(await createUsersRepository(connection).getAdminBoilerCredentials(), boilerCredentials);
		});
	} finally {
		await connection.end();
	}
});
