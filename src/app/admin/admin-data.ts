import { locale, t } from '../../i18n';
import { useEffect, useState } from 'react';
import { adminRequest } from './admin-client';

export type AuthFailure = (cause: unknown) => void;
export const adminNumber = new Intl.NumberFormat(locale());
export const adminDate = new Intl.DateTimeFormat(locale(), {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/Madrid',
});

export function useAdminData<T>(query: string, onAuthFailure: AuthFailure) {
  const [attempt, setAttempt] = useState(0);
  const key = query + '#' + attempt;
  const [result, setResult] = useState<{ key: string; data?: T; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    adminRequest<T>(Object.fromEntries(new URLSearchParams(query)), controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setResult({ key, data });
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        onAuthFailure(cause);
        setResult({
          key,
          error: cause instanceof Error ? cause.message : t('No se pudieron cargar los datos.'),
        });
      },
    );
    return () => controller.abort();
  }, [key, query, onAuthFailure]);
  return { ...(result?.key === key ? result : {}), reload: () => setAttempt((n) => n + 1) };
}
