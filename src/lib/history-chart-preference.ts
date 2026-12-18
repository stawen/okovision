export const estimatedEnergyPreferenceCookie = 'oko_history_estimated_energy';

export function showEstimatedEnergyFromCookie(value: string | undefined): boolean {
	return value === '1';
}
