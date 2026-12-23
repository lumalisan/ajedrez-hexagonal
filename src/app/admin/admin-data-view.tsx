import { gameText, t } from '../../i18n';
import type { ReactNode } from 'react';
import { Button } from '../components/ui/button';

export function AdminDataState({ error, reload }: { error?: string; reload: () => void }) {
  if (!error)
    return (
      <p className="admin-status" role="status">
        {t('Cargando datos…')}
      </p>
    );
  return (
    <div className="admin-status">
      <p className="admin-error" role="alert">
        {gameText(error)}
      </p>
      <Button onClick={reload}>{t('Reintentar')}</Button>
    </div>
  );
}

export function AdminPagination({
  page,
  hasMore,
  onPage,
}: {
  page: number;
  hasMore: boolean;
  onPage: (page: number) => void;
}) {
  if (!page && !hasMore) return null;
  return (
    <nav className="admin-pagination" aria-label={t('Paginación')}>
      <Button disabled={page === 0} onClick={() => onPage(page - 1)}>
        {t('Anterior')}
      </Button>
      <span>
        {t('Página')} {page + 1}
      </span>
      <Button disabled={!hasMore} onClick={() => onPage(page + 1)}>
        {t('Siguiente')}
      </Button>
    </nav>
  );
}

export function AdminEmpty({ children }: { children: ReactNode }) {
  return <p className="admin-status">{children}</p>;
}
