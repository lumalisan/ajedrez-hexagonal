import { t } from './i18n';
import type { ProgressionMode } from './progression';

export function achievementModeDescription(
  modes: readonly ProgressionMode[],
  minDifficulty: number,
  metric?: string,
): string {
  if (!modes.length) return '';
  const difficulty = [
    '',
    t('nivel medio o superior'),
    t('nivel difícil o experto'),
    t('nivel experto'),
  ][minDifficulty];
  if (modes.length === 1) {
    if (modes[0] === 'machine') {
      return t`Solo partidas contra Hexfortia${difficulty ? t` en ${difficulty}` : ''}.`;
    }
    return modes[0] === 'online' ? t('Solo en partidas en línea.') : t('Solo en partidas locales.');
  }
  if (modes.length === 3 && minDifficulty === 0) {
    return metric === 'matches' || metric === 'year2488'
      ? t('Cualquier modo de juego es válido.')
      : t(
          'Cualquier modo de juego es válido. En las partidas locales, solo cuentan las acciones del jugador local.',
        );
  }
  const labels = [
    modes.includes('machine') ? t`contra Hexfortia${difficulty ? ` (${difficulty})` : ''}` : '',
    modes.includes('online') ? t('en línea') : '',
    modes.includes('local') ? t('locales') : '',
  ].filter(Boolean);
  const alternatives = t`${labels.slice(0, -1).join(', ')} o ${labels.at(-1)}`;
  return modes.includes('local')
    ? t`En partidas ${alternatives}. En las partidas locales, solo cuentan las acciones del jugador local.`
    : t`Solo en partidas ${alternatives}.`;
}
