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

function readChoice(): Choice | null {
  try {
    const stored = localStorage.getItem(KEY);
    return stored === 'accepted' || stored === 'declined' ? stored : null;
  } catch {
    return null;
  }
}

const VisitContext = createContext<{
  choice: Choice | null;
  choose: (value: Choice) => void;
} | null>(null);

export function VisitProvider({ children }: { children: ReactNode }) {
  const [enabled, setEnabled] = useState<boolean | null>(() => (canMeasureVisits() ? null : false));
  const [choice, setChoice] = useState(readChoice);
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
    setChoice(value);
    if (value === 'declined') clearLocalVisit();
    try {
      localStorage.setItem(KEY, value);
    } catch {
      // A choice still applies until the current page closes.
    }
  }

  if (enabled === null && !choice) return <p role="status">Cargando Hexfortia…</p>;
  return (
    <VisitContext.Provider value={enabled ? { choice, choose } : null}>
      {children}
      {enabled && !choice && <VisitDialog choose={choose} />}
    </VisitContext.Provider>
  );
}

export function SiteVisitTracker() {
  const { account } = useAccount();
  const userId = account.user?.id ?? null;
  const choice = useContext(VisitContext)?.choice;
  useEffect(() => {
    if (choice === 'accepted') return trackSiteVisits(userId);
  }, [choice, userId]);
  return null;
}

function VisitDialog({ choose }: { choose: (value: Choice) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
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
          Tu privacidad nos importa
        </h2>
        <p id="visit-description" className="mt-4 mb-7 text-base leading-relaxed text-muted">
          Utilizamos cookies analíticas para contabilizar las visitas y entender cómo se utiliza
          Hexfortia. Esta información nos ayuda a conocer mejor a nuestra comunidad y a mejorar el
          juego.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <Button onClick={() => choose('declined')}>Rechazar</Button>
          <Button onClick={() => choose('accepted')}>Aceptar</Button>
        </div>
      </div>
    </dialog>
  );
}

export function SiteVisitPreferences() {
  const visits = useContext(VisitContext);
  if (!visits) return null;
  const { choice, choose } = visits;
  return (
    <details>
      <summary>Medición de visitas</summary>
      <p className="mt-0 mb-2 text-muted">
        Si aceptas, Hexfortia guarda un identificador en este navegador para contar visitas. Cuando
        inicias sesión, las visitas pueden asociarse a tu cuenta. El cambio se aplica de inmediato.
      </p>
      <div className="mb-3 flex flex-wrap gap-2">
        <Button
          size="compact"
          aria-pressed={choice === 'accepted'}
          onClick={() => choose('accepted')}
        >
          Aceptar
        </Button>
        <Button
          size="compact"
          aria-pressed={choice === 'declined'}
          onClick={() => choose('declined')}
        >
          Rechazar
        </Button>
      </div>
    </details>
  );
}
