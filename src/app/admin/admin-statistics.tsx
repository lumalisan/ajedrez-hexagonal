import { locale, t } from '../../i18n';
import { useEffect, useId, useRef, useState } from 'react';
import {
  ADMIN_PERIODS,
  type AdminPeriod,
  type AdminMatchStats,
  type AdminTraffic,
} from '../../admin-contracts';
import { Button } from '../components/ui/button';
import { GameSelect } from '../components/game-select';
import { AdminDataState } from './admin-data-view';
import { adminDate, adminNumber, useAdminData, type AuthFailure } from './admin-data';

const labels = ['Últimas 24 horas', ...[7, 14, 30, 90, 365].map((days) => t`Últimos ${days} días`)];
const periods = ADMIN_PERIODS.map((value, index) => ({ value, label: labels[index] }));
const shortDate = new Intl.DateTimeFormat(locale(), {
  day: 'numeric',
  month: 'short',
  timeZone: 'Europe/Madrid',
});
const shortTime = new Intl.DateTimeFormat(locale(), {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Madrid',
});
const signedPercent = new Intl.NumberFormat(locale(), {
  style: 'percent',
  signDisplay: 'exceptZero',
  maximumFractionDigits: 1,
});

export function AdminStatistics({ onAuthFailure }: { onAuthFailure: AuthFailure }) {
  const [view, setView] = useState<'traffic' | 'matchStats'>('traffic');
  const [period, setPeriod] = useState<AdminPeriod>('30d');
  const { data, error, reload } = useAdminData<AdminTraffic | AdminMatchStats>(
    'view=' + view + '&period=' + period,
    onAuthFailure,
  );
  return (
    <>
      <div role="group" aria-label={t('Estadísticas')} className="mb-5 flex flex-wrap gap-2">
        {(['traffic', 'matchStats'] as const).map((id) => (
          <Button
            key={id}
            size="compact"
            variant={view === id ? 'primary' : 'ghost'}
            aria-pressed={view === id}
            onClick={() => setView(id)}
          >
            {id === 'traffic' ? t('Visitas') : t('Partidas jugadas')}
          </Button>
        ))}
      </div>
      <div className="admin-range">
        <div>
          <label htmlFor="admin-period">{t('Período')}</label>
          <GameSelect
            inputId="admin-period"
            options={periods}
            value={period}
            onChange={setPeriod}
          />
        </div>
        {data && (
          <div className="admin-range-dates">
            <strong>{adminDate.formatRange(new Date(data.start), new Date(data.end))}</strong>
            <span>
              {t('Período anterior ·')}{' '}
              {adminDate.formatRange(new Date(data.previousStart), new Date(data.start))}
            </span>
          </div>
        )}
      </div>
      {data ? (
        <StatisticsReport data={data} hourly={period === '24h'} />
      ) : (
        <AdminDataState error={error} reload={reload} />
      )}
    </>
  );
}

function StatisticsReport({
  data,
  hourly,
}: {
  data: AdminTraffic | AdminMatchStats;
  hourly: boolean;
}) {
  const games = 'matches' in data;
  const firstObserved = data.firstObservedAt ? new Date(data.firstObservedAt) : null;
  const comparable = Boolean(firstObserved && firstObserved <= new Date(data.previousStart));
  return (
    <>
      <dl className="admin-metrics">
        <Metric
          label={games ? t('Partidas jugadas') : t('Sesiones del sitio')}
          value={games ? data.matches : data.sessions}
          previous={games ? data.previousMatches : data.previousSessions}
          comparable={comparable}
        />
        <Metric
          label={games ? t('Jugadores únicos') : t('Visitantes únicos')}
          value={games ? data.players : data.visitors}
          previous={games ? data.previousPlayers : data.previousVisitors}
          comparable={comparable}
        />
      </dl>
      {!comparable && (
        <p className="admin-coverage">
          {firstObserved
            ? t`Primer registro el ${adminDate.format(firstObserved)}. La comparación porcentual estará disponible cuando haya datos para ambos períodos completos.`
            : games
              ? t('Todavía no se han registrado partidas.')
              : t('Todavía no se han registrado visitas.')}
        </p>
      )}
      <StatisticsChart
        label={games ? t('Partidas') : t('Sesiones')}
        buckets={data.buckets.map((bucket) => ({
          start: bucket.start,
          end: bucket.end,
          count: 'matches' in bucket ? bucket.matches : bucket.sessions,
        }))}
        hourly={hourly}
      />
      <p className="admin-footnote">
        {games ? (
          t(
            'Se cuentan las partidas terminadas en línea y las sincronizadas con la cuenta. Cada cuenta tiene un único invitado local. Hexfortia queda fuera del recuento de jugadores. Horario de Madrid.',
          )
        ) : (
          <>
            {t(
              'Se cuentan las visitas de quienes aceptaron la medición. Un visitante único corresponde a un navegador. Una nueva sesión empieza tras 30 minutos sin actividad. Horario de Madrid.',
            )}
          </>
        )}
      </p>
    </>
  );
}

function Metric({
  label,
  value,
  previous,
  comparable,
}: {
  label: string;
  value: number;
  previous: number;
  comparable: boolean;
}) {
  const difference = previous ? (value - previous) / previous : null;
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <strong>{adminNumber.format(value)}</strong>
        {comparable && (
          <span data-change={difference === null ? undefined : Math.sign(difference)}>
            {difference === null && value > 0
              ? t('Sin base porcentual')
              : signedPercent.format(difference ?? 0)}
          </span>
        )}
      </dd>
      <dd className="admin-previous">
        {adminNumber.format(previous)} {t('en el período anterior')}
      </dd>
    </div>
  );
}

function StatisticsChart({
  buckets,
  hourly,
  label,
}: {
  buckets: { start: string; end: string; count: number }[];
  hourly: boolean;
  label: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const title = useId();
  const [point, setPoint] = useState<number>();
  const interval = Math.max(1, Math.ceil(Math.max(...buckets.map(({ count }) => count)) / 4));
  const top = 4 * interval;
  const formatter = hourly ? shortTime : shortDate;
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context || !buckets.length) return;
    function draw() {
      if (!element || !context) return;
      const { width, height } = element.getBoundingClientRect();
      if (!width || !height) return;
      const scale = window.devicePixelRatio;
      element.width = Math.round(width * scale);
      element.height = Math.round(height * scale);
      context.setTransform(scale, 0, 0, scale, 0, 0);
      const styles = getComputedStyle(element);
      const color = styles.getPropertyValue('--blue').trim();
      const x = (i: number) => 2 + ((width - 4) * i) / (buckets.length - 1);
      const y = (n: number) => 2 + (height - 4) * (1 - n / top);
      context.beginPath();
      buckets.forEach(({ count }, i) => {
        if (i === 0) context.moveTo(x(i), y(count));
        else context.lineTo(x(i), y(count));
      });
      context.strokeStyle = color;
      context.lineWidth = 2;
      context.lineJoin = 'round';
      context.stroke();
      context.lineTo(width - 2, height);
      context.lineTo(2, height);
      context.closePath();
      context.globalAlpha = 0.17;
      context.fillStyle = color;
      context.fill();
    }
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    draw();
    return () => observer.disconnect();
  }, [buckets, top]);
  const selected = point === undefined ? undefined : buckets[point];
  return (
    <section className="admin-chart" aria-labelledby={title}>
      <h2 id={title}>
        {label} {t('a lo largo del tiempo')}
      </h2>
      <div className="admin-plot" aria-hidden="true">
        <div className="admin-y-axis">
          {[4, 3, 2, 1, 0].map((i) => (
            <span key={i}>{adminNumber.format(i * interval)}</span>
          ))}
        </div>
        <div
          className="admin-plot-area"
          onPointerMove={(event) => {
            const { left, width } = event.currentTarget.getBoundingClientRect();
            setPoint(Math.round(((event.clientX - left) / width) * (buckets.length - 1)));
          }}
          onPointerLeave={() => setPoint(undefined)}
        >
          <div className="admin-chart-grid">
            <i />
            <i />
            <i />
            <i />
            <i />
          </div>
          <canvas ref={canvas} />
          {selected && (
            <div className="admin-chart-tooltip">
              {formatter.format(new Date(selected.start))} · {adminNumber.format(selected.count)}{' '}
              {label.toLowerCase()}
            </div>
          )}
        </div>
        <div className="admin-x-axis">
          {[0, 0.25, 0.5, 0.75, 1].map((fraction) => {
            const bucket = buckets[Math.round(fraction * (buckets.length - 1))];
            return <span key={fraction}>{formatter.format(new Date(bucket.start))}</span>;
          })}
        </div>
      </div>
      <details className="admin-chart-data">
        <summary>{t('Ver datos del gráfico')}</summary>
        <div
          className="admin-table-scroll"
          role="region"
          aria-label={t('Datos del gráfico')}
          tabIndex={0}
        >
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">{t('Intervalo')}</th>
                <th scope="col">{label}</th>
              </tr>
            </thead>
            <tbody>
              {buckets.map(({ start, end, count }) => (
                <tr key={start}>
                  <th scope="row">{adminDate.formatRange(new Date(start), new Date(end))}</th>
                  <td>{adminNumber.format(count)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
