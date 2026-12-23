import { t } from '../../i18n';
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { canMeasureVisits, clearLocalVisit, trackSiteVisits } from '../../site-visits';
import { useAccount } from '../account-context';
import { Button } from './ui/button';

const KEY = 'hexfortia:visit-preference:v1';
type Choice = 'accepted' | 'declined';
type Preference = { choice: Choice; expiresAt: number };

function threeMonthsFromNow() {
  const date = new Date();
  const day = date.getUTCDate();
  // Clamp month-end dates, e.g. January 31 to April 30.
  date.setUTCMonth(date.getUTCMonth() + 4, 0);
  return date.setUTCDate(Math.min(day, date.getUTCDate()));
}

function readChoice(): Preference | null {
  try {
    const stored = localStorage.getItem(KEY);
    if (!stored) return null;
    const { choice, expiresAt }: Partial<Preference> = JSON.parse(stored);
    if (
      (choice === 'accepted' || choice === 'declined') &&
      typeof expiresAt === 'number' &&
      Number.isFinite(expiresAt) &&
      expiresAt > Date.now()
    )
      return { choice, expiresAt };
  } catch {
    // Older choices have no timestamp and must be renewed.
  }
  return null;
}

const VisitContext = createContext<{
  preference: Preference | null;
  choose: (value: Choice) => void;
} | null>(null);

export function VisitProvider({ children }: { children: ReactNode }) {
  const [enabled, setEnabled] = useState<boolean | null>(() => (canMeasureVisits() ? null : false));
  const [preference, setPreference] = useState(readChoice);
  useEffect(() => {
    if (!preference) return;
    const { expiresAt } = preference;
    let timer: number;
    function checkExpiry() {
      window.clearTimeout(timer);
      const remaining = expiresAt - Date.now();
      if (remaining <= 0) setPreference(readChoice());
      else timer = window.setTimeout(checkExpiry, Math.min(remaining, 86_400_000));
    }
    checkExpiry();
    document.addEventListener('visibilitychange', checkExpiry);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', checkExpiry);
    };
  }, [preference]);
  useEffect(() => {
    if (enabled !== null) return;
    const controller = new AbortController();
    fetch('/api/visit', {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(3000)]),
      cache: 'no-store',
    })
      .then(async (response) => {
        if (!response.ok) return false;
        const value: { enabled?: boolean } = await response.json();
        return value.enabled === true;
      })
      .catch(() => false)
      .then((active) => {
        if (!controller.signal.aborted) setEnabled(active);
      });
    return () => controller.abort();
  }, [enabled]);

  function choose(value: Choice) {
    const next = { choice: value, expiresAt: threeMonthsFromNow() };
    setPreference(next);
    if (value === 'declined') clearLocalVisit();
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // A choice still applies until the current page closes.
    }
  }

  if (enabled === null && !preference) return <p role="status">{t('Cargando Hexfortia…')}</p>;
  return (
    <VisitContext.Provider value={enabled ? { preference, choose } : null}>
      {children}
      {enabled && !preference && <VisitDialog choose={choose} />}
    </VisitContext.Provider>
  );
}

export function SiteVisitTracker() {
  const { account } = useAccount();
  const userId = account.user?.id ?? null;
  const preference = useContext(VisitContext)?.preference;
  useEffect(() => {
    if (preference?.choice === 'accepted') return trackSiteVisits(userId, preference.expiresAt);
  }, [preference, userId]);
  return null;
}

function VisitDialog({ choose }: { choose: (value: Choice) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const acceptRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    if (acceptRef.current) acceptRef.current.autofocus = true;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="game-dialog m-auto"
      aria-labelledby="visit-title"
      aria-describedby="visit-description"
      onCancel={(event) => event.preventDefault()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="p-6 sm:p-9">
        <h2 id="visit-title" className="m-0 font-heading text-2xl sm:text-3xl">
          {t('Tu privacidad nos importa')}
        </h2>
        <p id="visit-description" className="mt-4 mb-7 text-base leading-relaxed text-muted">
          {t(
            'Utilizamos cookies analíticas para contabilizar las visitas y entender cómo se utiliza Hexfortia. Esta información nos ayuda a conocer mejor a nuestra comunidad y a mejorar el juego.',
          )}
        </p>
        <div className="grid grid-cols-2 gap-3">
          <Button onClick={() => choose('declined')}>{t('Rechazar')}</Button>
          <Button ref={acceptRef} onClick={() => choose('accepted')}>
            {t('Aceptar')}
          </Button>
        </div>
      </div>
    </dialog>
  );
}

export function SiteVisitPreferences() {
  const visits = useContext(VisitContext);
  if (!visits) return null;
  const { preference, choose } = visits;
  const choice = preference?.choice;
  return (
    <details>
      <summary>{t('Medición de visitas')}</summary>
      <p className="mt-0 mb-2 text-muted">
        {t(
          'Si aceptas, Hexfortia guarda un identificador en este navegador para contar visitas. Cuando inicias sesión, las visitas pueden asociarse a tu cuenta. Tu elección se aplica de inmediato y se recuerda durante tres meses.',
        )}
      </p>
      <div className="mb-3 flex flex-wrap gap-2">
        <Button
          size="compact"
          aria-pressed={choice === 'accepted'}
          onClick={() => choose('accepted')}
        >
          {t('Aceptar')}
        </Button>
        <Button
          size="compact"
          aria-pressed={choice === 'declined'}
          onClick={() => choose('declined')}
        >
          {t('Rechazar')}
        </Button>
      </div>
    </details>
  );
}
