import { describe, expect, it } from 'vitest';
import { calendarYear, missingDates } from '../../migrations/20261219120000_fill_date_reference.mjs';

describe('migration du calendrier', () => {
	it('choisit l’année dans le fuseau de l’installation', () => {
		const instant = new Date('2026-12-31T23:30:00Z');
		expect(calendarYear('Europe/Paris', instant)).toBe(2027);
		expect(calendarYear('UTC', instant)).toBe(2026);
	});

	it('couvre les années -3 à +25 sans réinsérer les dates existantes', () => {
		const days = missingDates(2026, new Set(['2023-01-01', '2024-02-29', '2051-12-31']));
		const dates = days.map(({ jour }: { jour: string }) => jour);
		const expected = (Date.UTC(2052, 0, 1) - Date.UTC(2023, 0, 1)) / 86400000;
		expect(dates).toHaveLength(expected - 3);
		expect(new Set(dates).size).toBe(dates.length);
		expect(dates[0]).toBe('2023-01-02');
		expect(dates.at(-1)).toBe('2051-12-30');
		expect(dates).not.toContain('2024-02-29');
		expect(dates).toContain('2028-02-29');
	});
});
