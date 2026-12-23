import { t, getLanguage, subscribeLanguage } from '../i18n';
import { lazy, Suspense, useSyncExternalStore, useLayoutEffect } from 'react';

const AdminApp = lazy(() =>
  import('./admin/admin-app').then(({ AdminApp }) => ({ default: AdminApp })),
);
const GameApp = lazy(() => import('./app').then(({ App }) => ({ default: App })));

export function AppRouter({ admin }: { admin: boolean }) {
  const language = useSyncExternalStore(subscribeLanguage, getLanguage);
  useLayoutEffect(() => {
    document.documentElement.lang = language;
    for (const element of document.querySelectorAll<HTMLMetaElement>(
      'meta[name="description"],meta[property="og:description"],meta[name="twitter:description"]',
    )) {
      element.content = t(
        'Hexfortia, juego táctico de estrategia hexagonal para dos jugadores o contra la IA.',
      );
    }
    for (const element of document.querySelectorAll<HTMLMetaElement>(
      'meta[property="og:image:alt"],meta[name="twitter:image:alt"]',
    )) {
      element.content = t('Portada de Hexfortia con su tablero hexagonal');
    }
    const og = document.querySelector<HTMLMetaElement>('meta[property="og:locale"]');
    if (og) og.content = language === 'en' ? 'en_US' : 'es_ES';
  }, [language]);
  return (
    <Suspense
      fallback={
        <p role="status" className="p-6">
          {t('Cargando Hexfortia…')}
        </p>
      }
    >
      {admin ? <AdminApp /> : <GameApp />}
    </Suspense>
  );
}
