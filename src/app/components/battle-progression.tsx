import { locale, t } from '../../i18n';
import { useEffect, useState } from 'react';
import {
  levelProgress,
  xpForLevel,
  PROGRESSION_ACHIEVEMENTS,
  type BattleProgression,
} from '../../progression';
import { useGame } from '../game-context';
import { Button } from './ui/button';

/** Animate each level separately, briefly holding a full bar before the next level. */
function useAnimatedXp(before: number, after: number, reduced: boolean) {
  const [frame, setFrame] = useState({ xp: before, fullLevel: null as number | null });
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    let request = 0;
    let start: number | null = null;
    const segments: { from: number; to: number; level: number; crosses: boolean }[] = [];
    let from = before;
    while (from < after) {
      const level = levelProgress(from).level;
      const to = level < 100 ? Math.min(after, xpForLevel(level + 1)) : after;
      segments.push({ from, to, level, crosses: level < 100 && to === xpForLevel(level + 1) });
      from = to;
    }
    const finish = () => {
      cancelAnimationFrame(request);
      setFrame({ xp: after, fullLevel: null });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') finish();
    };
    const onPreference = () => {
      if (media.matches) finish();
    };
    const tick = (now: number) => {
      if (reduced || media.matches || !segments.length) {
        finish();
        return;
      }
      start ??= now;
      const elapsed = now - start;
      const index = Math.floor(elapsed / 1150);
      const segment = segments[index];
      if (!segment) {
        finish();
        return;
      }
      const fraction = Math.min(1, (elapsed % 1150) / 850);
      const xp = Math.floor(segment.from + (segment.to - segment.from) * fraction);
      setFrame({ xp, fullLevel: fraction === 1 && segment.crosses ? segment.level : null });
      request = requestAnimationFrame(tick);
    };
    request = requestAnimationFrame(tick);
    media.addEventListener('change', onPreference);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelAnimationFrame(request);
      media.removeEventListener('change', onPreference);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [before, after, reduced]);
  return reduced ? { xp: after, fullLevel: null } : frame;
}

export function BattleProgressionPanel({
  battle,
  mode,
}: {
  battle: BattleProgression | undefined;
  mode: 'local' | 'machine' | 'online';
}) {
  const { snapshot, commands } = useGame();
  const before = battle?.xpBefore ?? snapshot.progression.xp;
  const after = battle?.xpAfter ?? snapshot.progression.xp;
  const frame = useAnimatedXp(before, after, snapshot.preferences.reducedMotion);
  const progress = levelProgress(frame.fullLevel === null ? frame.xp : xpForLevel(frame.fullLevel));
  const current = frame.fullLevel === null ? progress.current : progress.required;
  const rewards = battle?.rewards ?? [];
  const earned = rewards.reduce((total, reward) => total + reward.xp, 0);
  const achievements = rewards.flatMap((reward) => {
    const entry = PROGRESSION_ACHIEVEMENTS.find((item) => item.id === reward.achievementId);
    return entry ? [entry] : [];
  });
  const previousCategory = levelProgress(before);
  const nextCategory = levelProgress(after);
  const gainedLevels = levelProgress(after).level - levelProgress(before).level;
  const online = snapshot.online.state;
  const rating =
    mode === 'machine' ? battle : online.status === 'playing' ? online.ratingChange : undefined;
  const delta = rating ? rating.ratingAfter - rating.ratingBefore : 0;
  return (
    <section
      className="battle-progression"
      aria-label={t('Progresión de la partida')}
      data-xp-animation={frame.xp === after && frame.fullLevel === null ? 'complete' : 'running'}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="m-0 text-lg">{t('Tu progreso')}</h3>
        <strong className="text-accent">+{earned} XP</strong>
      </div>
      <div className="my-3 flex flex-wrap items-baseline justify-between gap-2">
        <strong data-battle-level>
          {t('Nivel')} {progress.level} · {t(progress.category)}
        </strong>
        <span className="text-sm text-muted">
          {progress.required ? `${current} / ${progress.required} XP` : t('Nivel máximo')}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={t('Experiencia del nivel')}
        aria-valuemin={0}
        aria-valuemax={progress.required || 1}
        aria-valuenow={progress.required ? current : 1}
        aria-valuetext={t`Nivel ${progress.level}, ${current} de ${progress.required} XP`}
        className="battle-xp-track"
      >
        <div
          style={{
            width: `${progress.required ? Math.min(100, (current / progress.required) * 100) : 100}%`,
          }}
        />
      </div>
      <p className="my-2 text-sm text-muted">
        {after.toLocaleString(locale())} {t('XP acumulados')}
      </p>
      <div aria-live="polite">
        {frame.xp === after && frame.fullLevel === null && gainedLevels > 0 && (
          <p className="my-2 text-sm text-accent">
            {t`¡Has subido ${gainedLevels === 1 ? t('un nivel') : t`${gainedLevels} niveles`}! Nivel ${levelProgress(before).level} → ${levelProgress(after).level}.`}
          </p>
        )}
        {frame.xp === after &&
          frame.fullLevel === null &&
          nextCategory.tier > previousCategory.tier && (
            <p className="my-2 text-sm text-accent" data-category-promotion>
              {t('¡Has subido de categoría!')} {t(previousCategory.category)} →{' '}
              {t(nextCategory.category)}.
            </p>
          )}
      </div>
      {rewards.length > 0 ? (
        <ul className="battle-rewards" aria-label={t('XP obtenida')}>
          {rewards.map((reward, index) => (
            <li key={`${reward.label}-${index}`}>
              <span>{reward.achievementId ? t`Logro: ${t(reward.label)}` : t(reward.label)}</span>
              <strong>+{reward.xp} XP</strong>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">
          {battle
            ? t('No has obtenido XP en esta partida.')
            : t('No hay un desglose de XP disponible para esta partida.')}
        </p>
      )}
      {achievements.length > 0 && (
        <div className="battle-achievements">
          <h4 className="m-0">
            {achievements.length}{' '}
            {achievements.length === 1 ? t('logro desbloqueado') : t('logros desbloqueados')}
          </h4>
          <ul className="m-0 mt-2 list-none p-0">
            {achievements.map((entry) => (
              <li key={entry.id}>
                <strong>{t(entry.title)}</strong>
                <p className="m-0 text-sm text-muted">{t(entry.description)}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
      {mode !== 'local' && (
        <div className="battle-rating">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <strong>
              {t('Puntos de clasificación ·')} {mode === 'machine' ? 'Hexfortia' : t('En línea')}
            </strong>
            <span className="whitespace-nowrap">
              {rating ? (
                <>
                  {rating.ratingBefore} → <strong>{rating.ratingAfter}</strong> (
                  {delta > 0 ? '+' : ''}
                  {delta})
                </>
              ) : (
                snapshot.progression.ratings[mode]
              )}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm text-muted">
              {t('Consulta tu posición en la clasificación compartida.')}
            </span>
            <Button
              variant="ghost"
              size="compact"
              onClick={() => commands.openDialog({ kind: 'ranking' })}
            >
              {t('Ver clasificación')}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
