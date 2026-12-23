import { gameText, getLanguage, playerName, setLanguage, t } from '../i18n';
import { GameSelect } from './components/game-select';
import { ModeIcon } from './components/mode-icon';
import { useEffect, useRef, useState } from 'react';
import { loadPendingMatches, loadMatchHistory } from '../match-storage';
import { levelProgress, PROGRESSION_ACHIEVEMENTS } from '../progression';
import { useGame } from './game-context';
import { SettingsIcon, SoundButton } from './shell-icons';
import { MenuIcon } from './components/menu-icon';
import { ProfileAvatar } from './components/profile-avatar';
import { useAccount } from './account-context';
import { Button } from './components/ui/button';
import { Input } from './components/ui/input';
import { OnlineAccountNotice } from './components/account-access';
import { SiteVisitTracker } from './components/site-visit-preferences';

function readMenuSummary() {
  return {
    saved: loadPendingMatches(),
    history: loadMatchHistory(),
  };
}

export function HomeScreen() {
  const { account, controller } = useAccount();
  const { snapshot, commands } = useGame();
  const menuRef = useRef<HTMLDivElement>(null);
  const previousView = useRef(snapshot.homeView);
  const [{ saved, history }, setSummary] = useState(readMenuSummary);
  useEffect(() => {
    if (snapshot.homeView === 'main' && !snapshot.dialog) setSummary(readMenuSummary());
  }, [snapshot.homeView, snapshot.dialog]);
  useEffect(() => {
    if (snapshot.homeView !== null && snapshot.homeView !== previousView.current) {
      const selector =
        snapshot.homeView === 'new' ? '[data-home-mode="machine"]' : '[data-home-action="new"]';
      menuRef.current?.querySelector<HTMLButtonElement>(selector)?.focus();
    }
    previousView.current = snapshot.homeView;
  }, [snapshot.homeView]);
  const continueDetail = saved.length
    ? t`${saved.length} ${saved.length === 1 ? t('partida pendiente') : t('partidas pendientes')} · Elige cuál retomar`
    : t('No hay partidas pendientes');
  return (
    <main
      id="home-screen"
      className="home-screen"
      aria-label={t('Portada de Hexfortia')}
      hidden={snapshot.homeView === null}
      inert={snapshot.homeView === null}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && snapshot.homeView === 'new' && !snapshot.dialog) {
          event.preventDefault();
          commands.setHomeView('main');
        }
      }}
    >
      <aside className="home-menu-panel">
        <div className="home-brand">
          <img src="/brand/hexfortia-vehicles-192.png" alt="" width="76" height="76" />
          <div>
            <span>{t('JUEGO DE ESTRATEGIA HEXAGONAL')}</span>
            <h1>Hexfortia</h1>
          </div>
        </div>
        <div ref={menuRef} id="home-menu-content" className="home-menu-content">
          {snapshot.homeView === 'new' ? (
            <>
              <button
                type="button"
                className="home-back-button"
                data-home-action="back"
                aria-label={t('Volver al menú principal')}
                title={t('Volver al menú principal')}
                onClick={() => commands.setHomeView('main')}
              >
                <svg
                  width="32"
                  height="32"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  focusable="false"
                >
                  <path
                    d="M20 12H4m7-7-7 7 7 7"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
              <p className="home-intro">{t('Elige el modo de juego.')}</p>
              <nav className="home-navigation mode-navigation" aria-label={t('Tipo de partida')}>
                <button
                  type="button"
                  className="home-nav-button"
                  data-home-mode="machine"
                  onClick={() => commands.openDialog({ kind: 'config', mode: 'machine' })}
                >
                  <span className="game-mode-label">
                    <span className="game-mode-icon">
                      <ModeIcon mode="machine" />
                    </span>
                    {t('Individual Vs. Hexfortia')}
                  </span>
                  <small>{t('Juega contra la inteligencia artificial')}</small>
                </button>
                <button
                  type="button"
                  className="home-nav-button"
                  data-home-mode="local"
                  onClick={() => commands.openDialog({ kind: 'config', mode: 'local' })}
                >
                  <span className="game-mode-label">
                    <span className="game-mode-icon">
                      <ModeIcon mode="local" />
                    </span>
                    {t('Batalla local')}
                  </span>
                  <small>{t('Dos personas comparten este dispositivo y alternan turnos')}</small>
                </button>
                <button
                  type="button"
                  className="home-nav-button"
                  data-home-mode="online"
                  onClick={() => commands.openDialog({ kind: 'online' })}
                >
                  <span className="game-mode-label">
                    <span className="game-mode-icon">
                      <ModeIcon mode="online" />
                    </span>
                    {t('Batalla en línea')}
                  </span>
                  {account.user ? (
                    <small>{t('Busca un rival o comparte una partida privada')}</small>
                  ) : (
                    <OnlineAccountNotice />
                  )}
                </button>
              </nav>
            </>
          ) : (
            <>
              <nav className="home-navigation" aria-label={t('Menú principal')}>
                <button
                  type="button"
                  className="home-nav-button primary"
                  data-home-action="new"
                  onClick={() => commands.setHomeView('new')}
                >
                  <span>{t('Nueva partida')}</span>
                  <small>{t('Configura un nuevo enfrentamiento')}</small>
                </button>
                <button
                  type="button"
                  className="home-nav-button"
                  id="home-continue-button"
                  data-home-action="continue"
                  disabled={!saved.length}
                  onClick={() => commands.openDialog({ kind: 'continue' })}
                >
                  <span>{t('Continuar partida')}</span>
                  <small id="home-continue-detail">{continueDetail}</small>
                </button>
              </nav>
              <nav className="home-shortcuts" aria-label={t('Explorar y personalizar')}>
                <button
                  type="button"
                  className="home-shortcut"
                  data-home-action="rules"
                  title={t('Consulta unidades, acciones y victoria')}
                  onClick={() => commands.openDialog({ kind: 'rules' })}
                >
                  <MenuIcon kind="rules" />
                  <span>{t('Reglas')}</span>
                </button>
                <button
                  type="button"
                  className="home-shortcut"
                  data-home-action="tutorial"
                  title={t('Aprende paso a paso sobre el tablero')}
                  onClick={commands.startTutorial}
                >
                  <MenuIcon kind="tutorial" />
                  <span>Tutorial</span>
                </button>
                <button
                  type="button"
                  className="home-shortcut"
                  data-home-action="achievements"
                  title={t`${Object.keys(snapshot.progression.unlockedAt).length} de ${PROGRESSION_ACHIEVEMENTS.length} hazañas desbloqueadas`}
                  onClick={() => commands.openDialog({ kind: 'achievements' })}
                >
                  <MenuIcon kind="achievements" />
                  <span>{t('Logros')}</span>
                </button>
                <button
                  type="button"
                  className="home-shortcut"
                  data-home-action="history"
                  title={
                    history.length
                      ? t`${history.length} batallas concluidas`
                      : t('Tus resultados aparecerán aquí')
                  }
                  onClick={() => commands.openDialog({ kind: 'history' })}
                >
                  <MenuIcon kind="history" />
                  <span>{t('Historial')}</span>
                </button>
                <button
                  type="button"
                  className="home-shortcut"
                  id="home-settings-button"
                  aria-label={t('Abrir ajustes')}
                  onClick={() => commands.openDialog({ kind: 'settings' })}
                >
                  <SettingsIcon />
                  <span>{t('Ajustes')}</span>
                </button>
                <button
                  type="button"
                  className="home-shortcut"
                  data-home-action="ranking"
                  onClick={() => commands.openDialog({ kind: 'ranking' })}
                >
                  <MenuIcon kind="ranking" />
                  <span>{t('Clasificación')}</span>
                </button>
              </nav>
            </>
          )}
        </div>
        <button
          type="button"
          className="home-shortcut home-shortcut-story"
          data-home-action="story"
          onClick={() => commands.openDialog({ kind: 'story' })}
        >
          <MenuIcon kind="dilemma" />
          <span>{t('El origen de Hexfortia')}</span>
        </button>
        <HomeIdentity />
        <SiteVisitTracker />
      </aside>
      <div className="home-utility-actions" aria-label={t('Accesos rápidos')}>
        <Button
          size="compact"
          variant="ghost"
          data-account-access
          onClick={() =>
            account.user ? commands.openDialog({ kind: 'profile' }) : controller.open('signin')
          }
        >
          {account.user ? t('Mi cuenta') : t('Iniciar sesión · Invitado')}
        </Button>
        <div className="home-language">
          <label htmlFor="home-language">
            <svg
              aria-hidden="true"
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
            >
              <circle cx="12" cy="12" r="10" />
              <ellipse cx="12" cy="12" rx="4.5" ry="10" />
              <path d="M2 12h20" />
            </svg>
            <span className="sr-only">{t('Idioma')}</span>
          </label>
          <GameSelect
            inputId="home-language"
            value={getLanguage()}
            onChange={setLanguage}
            options={
              [
                { value: 'es', label: 'Español' },
                { value: 'en', label: 'English' },
              ] as const
            }
          />
        </div>
        <SoundButton home />
      </div>
    </main>
  );
}

function HomeIdentity() {
  const { snapshot, commands } = useGame();
  const { account, controller } = useAccount();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const pencil = useRef<HTMLButtonElement>(null);
  const mounted = useRef(true);
  const wasEditing = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (editing) {
      input.current?.focus();
      input.current?.select();
    } else if (wasEditing.current) pencil.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  useEffect(() => {
    if (editing) input.current?.form?.scrollIntoView({ block: 'nearest' });
  }, [editing, error]);
  const finish = () => {
    setEditing(false);
    setError(null);
  };
  const level = levelProgress(snapshot.progression.xp);
  return (
    <div className="home-identity">
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          className="home-profile"
          data-home-action="profile"
          aria-label={t`Abrir perfil de ${playerName(snapshot.profile.name)}`}
          disabled={busy}
          onClick={() => commands.openDialog({ kind: 'profile' })}
        >
          <ProfileAvatar profile={snapshot.profile} xp={snapshot.progression.xp} />
          <span className="home-profile-copy">
            <strong>{playerName(snapshot.profile.name)}</strong>
            <small>
              {t('Nivel')} {level.level} · {t(level.category)}
            </small>
          </span>
        </button>
        <Button
          ref={pencil}
          size="icon"
          variant="ghost"
          aria-label={t('Editar nombre de usuario')}
          aria-expanded={editing}
          aria-controls="home-username-form"
          disabled={busy}
          onClick={() => {
            setName(snapshot.profile.name);
            setError(null);
            setEditing(true);
          }}
        >
          <svg
            width="19"
            height="19"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            aria-hidden="true"
          >
            <path d="m15 4 5 5-11 11H4v-5L15 4Zm-3 3 5 5" />
          </svg>
        </Button>
      </div>
      {editing && (
        <form
          id="home-username-form"
          className="mt-3 grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (busy) return;
            setBusy(true);
            setError(null);
            void (async () => {
              try {
                const next = await controller.username(name);
                if (!mounted.current) return;
                commands.updateProfile({ ...snapshot.profile, name: next });
                finish();
              } catch (cause) {
                if (mounted.current)
                  setError(
                    cause instanceof Error ? cause.message : t('No se pudo guardar el nombre.'),
                  );
              } finally {
                if (mounted.current) setBusy(false);
              }
            })();
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              if (!busy) finish();
            }
          }}
        >
          <label htmlFor="home-username" className="text-sm">
            {t('Nombre de usuario')}
          </label>
          <Input
            ref={input}
            id="home-username"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
            }}
            maxLength={24}
            required
            autoComplete="username"
            disabled={busy}
            aria-invalid={Boolean(error)}
            aria-describedby="home-username-hint"
          />
          <small id="home-username-hint" className="text-muted">
            {account.user
              ? t('Hasta 24 caracteres. El nombre debe ser único.')
              : t('Nombre local de invitado. Crea una cuenta para reservarlo.')}
          </small>
          {error && (
            <p role="alert" className="m-0 text-sm text-danger">
              {gameText(error)}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              size="compact"
              variant="primary"
              loading={busy}
              disabled={!name.trim()}
            >
              {t('Guardar nombre')}
            </Button>
            <Button size="compact" disabled={busy} onClick={finish}>
              {t('Cancelar')}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
