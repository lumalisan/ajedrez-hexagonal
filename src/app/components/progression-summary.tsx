import { locale, t } from '../../i18n';
import { levelProgress, type PlayerProgression } from '../../progression';

export function ProgressionSummary({
  showActivity = true,
  progression,
}: {
  showActivity?: boolean;
  progression: Pick<PlayerProgression, 'xp' | 'activity'>;
}) {
  const data = progression;
  const progress = levelProgress(data.xp);
  return (
    <div className="progression-summary">
      <div>
        <strong>
          {t('Nivel')} {progress.level} – {t(progress.category)}
        </strong>
      </div>
      <span>
        {data.xp.toLocaleString(locale())} {t('XP acumulados')}
      </span>
      {progress.required ? (
        <>
          <progress
            value={progress.current}
            max={progress.required}
            aria-label={t('Experiencia para el siguiente nivel')}
          />
          <small>
            {progress.current} / {progress.required} {t('XP para el nivel')} {progress.level + 1}
          </small>
        </>
      ) : (
        <small>{t('Nivel máximo alcanzado')}</small>
      )}
      {showActivity && (
        <small>
          {t('Racha de actividad:')} {data.activity.streak} {t('días · Mejor:')}{' '}
          {data.activity.best}
        </small>
      )}
    </div>
  );
}
