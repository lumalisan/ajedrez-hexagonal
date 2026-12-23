import { gameText, t } from '../i18n';
import { MenuIcon } from './components/menu-icon';
import { BoardCanvas } from './board-canvas';
import { useGame } from './game-context';
import { HomeScreen } from './home-screen';
import {
  BattleLog,
  CommandPanel,
  MatchStatus,
  ScreenReaderBoard,
  SelectionSummary,
} from './panels';
import { ReplayDock } from './replay-dock';
import { SettingsIcon, SoundButton, WarningIcon } from './shell-icons';
import { TutorialPanel } from './tutorial-panel';
import { Button } from './components/ui/button';

function Header() {
  const { snapshot, commands } = useGame();
  const { state, activeScenario, replayCursor, gameMode, canOfferDraw, canResign } = snapshot;
  return (
    <header className="topbar" inert={snapshot.homeView !== null}>
      <div className="brand" role="img" aria-label={t('Hexfortia: estrategia hexagonal')}>
        <img src="/brand/hexfortia-vehicles-192.png" alt="" width="38" height="38" />
        <div>
          <strong>Hexfortia</strong>
        </div>
      </div>
      <MatchStatus />
      <div className="top-actions">
        <SoundButton />
        <button
          className="icon-button"
          id="settings-button"
          type="button"
          aria-label={t('Abrir ajustes')}
          title={t('Ajustes')}
          onClick={() => commands.openDialog({ kind: 'settings' })}
        >
          <SettingsIcon />
        </button>
        <button
          className="icon-button"
          id="help-button"
          type="button"
          aria-label={t('Abrir reglas')}
          title={t('Reglas')}
          onClick={() => commands.openDialog({ kind: 'rules' })}
        >
          <MenuIcon kind="rules" />
        </button>
        <button
          className="icon-button"
          id="blockade-button"
          type="button"
          aria-label={t('Proponer tablas')}
          title={t('Proponer tablas')}
          disabled={!canOfferDraw}
          hidden={gameMode === 'machine' || Boolean(activeScenario) || Boolean(snapshot.tutorial)}
          onClick={() => commands.openDialog({ kind: 'draw-offer' })}
        >
          <svg className="toolbar-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="m11 17 2 2a1 1 0 1 0 3-3" />
            <path d="m14 14 2.5 2.5a1 1 0 1 0 3-3l-3.88-3.88a3 3 0 0 0-4.24 0l-.88.88a1 1 0 1 1-3-3l2.81-2.81a5.79 5.79 0 0 1 7.06-.87l.47.28a2 2 0 0 0 1.24.27L21 4" />
            <path d="m21 3 1 11h-2M3 3 2 14h2m-1-10 8 2m-7 8 7 7a1 1 0 1 0 3-3" />
          </svg>
        </button>
        <div className="flex shrink-0 items-center gap-2">
          <button
            className="icon-button"
            id="resign-button"
            type="button"
            aria-label={t('Rendirse')}
            title={t('Rendirse')}
            disabled={!canResign}
            onClick={() => commands.openDialog({ kind: 'resign' })}
          >
            <svg className="toolbar-icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 21V4m0 1c4-4 8 4 14 0v10c-6 4-10-4-14 0" />
            </svg>
          </button>
          <button
            className="menu-button"
            id="new-game-button"
            type="button"
            disabled={
              gameMode === 'online' && (snapshot.online.busy || (!state.outcome && !canResign))
            }
            onClick={() =>
              snapshot.tutorial
                ? commands.exitTutorial()
                : replayCursor !== null || state.outcome
                  ? commands.abandon()
                  : commands.openDialog({ kind: 'abandon' })
            }
          >
            {snapshot.tutorial
              ? t('Abandonar tutorial')
              : replayCursor !== null
                ? t('Abandonar repetición')
                : state.outcome
                  ? t('Volver al inicio')
                  : gameMode === 'online'
                    ? t('Rendirse y salir')
                    : activeScenario
                      ? t('Salir del ejercicio')
                      : t('Guardar y salir')}
          </button>
        </div>
      </div>
    </header>
  );
}

function BoardToolbar() {
  const { snapshot, commands } = useGame();
  const {
    logOpen,
    isLocalMatch,
    replayCursor,
    homeView,
    animating,
    machineThinking,
    matchRecord,
    canUndo,
    canRedo,
  } = snapshot;
  const historyVisible =
    isLocalMatch && replayCursor === null && homeView === null && snapshot.tutorial === null;
  const toggleLog = () => {
    commands.setLogOpen(!logOpen);
  };
  return (
    <div className="board-toolbar">
      <SelectionSummary />
      <div className="zoom-controls" aria-label={t('Controles del tablero')}>
        <div
          id="history-controls"
          className="history-controls"
          role="group"
          aria-label={t('Historial de órdenes')}
          hidden={!historyVisible}
        >
          <button
            type="button"
            id="undo-action"
            aria-label={t('Deshacer última orden')}
            title={t('Deshacer última orden')}
            disabled={!historyVisible || animating || !canUndo}
            onClick={commands.undo}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M9 5 4 10l5 5M4 10h10a6 6 0 0 1 0 12" transform="translate(0 -2)" />
            </svg>
          </button>
          <button
            type="button"
            id="redo-action"
            aria-label={t('Rehacer última orden')}
            title={t('Rehacer última orden')}
            disabled={!historyVisible || animating || !canRedo}
            onClick={commands.redo}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="m15 5 5 5-5 5m5-5H10a6 6 0 0 0 0 12" transform="translate(0 -2)" />
            </svg>
          </button>
        </div>
        <button
          type="button"
          id="replay-button"
          data-open-replay
          hidden={Boolean(snapshot.tutorial)}
          aria-label={replayCursor === null ? t('Ver repetición') : t('Cerrar repetición')}
          title={replayCursor === null ? t('Ver repetición') : t('Cerrar repetición')}
          aria-expanded={replayCursor !== null}
          disabled={
            !matchRecord ||
            animating ||
            machineThinking ||
            (snapshot.gameMode === 'online' && !snapshot.state.outcome)
          }
          onClick={() => {
            if (replayCursor === null) commands.openReplay();
            else commands.closeReplay();
          }}
        >
          <svg className="toolbar-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <rect x="3" y="6" width="12" height="12" rx="2" />
            <path d="m15 10 6-3v10l-6-3Z" />
          </svg>
        </button>
        <button
          type="button"
          id="log-toggle"
          hidden={Boolean(snapshot.tutorial)}
          aria-label={logOpen ? t('Ocultar registro de batalla') : t('Mostrar registro de batalla')}
          aria-controls="battle-log-panel"
          aria-expanded={logOpen}
          aria-pressed={logOpen}
          title={logOpen ? t('Ocultar registro de batalla') : t('Registro de batalla')}
          onClick={toggleLog}
        >
          <svg className="toolbar-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 3h14v18H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm0 0v18M10 7h6m-6 5h6m-6 5h4" />
          </svg>
        </button>
        <div className="view-controls" role="group" aria-label={t('Vista del tablero')}>
          <button
            type="button"
            id="zoom-out"
            aria-label={t('Alejar')}
            onClick={() => commands.zoomBy(1 / 1.16)}
          >
            −
          </button>
          <button
            type="button"
            id="reset-view"
            aria-label={t('Centrar tablero')}
            onClick={commands.resetView}
          >
            ◎
          </button>
          <button
            type="button"
            id="zoom-in"
            aria-label={t('Acercar')}
            onClick={() => commands.zoomBy(1.16)}
          >
            +
          </button>
        </div>
      </div>
    </div>
  );
}

function BoardLegend() {
  return (
    <div className="legend" aria-label={t('Leyenda del tablero')}>
      <span>
        <i className="legend-dot move" />
        {t('Movimiento')}
      </span>
      <span>
        <i className="legend-dot attack" />
        {t('Ataque')}
      </span>
      <span>
        <i className="legend-dot range" />
        {t('Alcance')}
      </span>
      <span>
        <svg className="legend-net" viewBox="-12 -12 24 24" aria-hidden="true" focusable="false">
          <path d="M0 0 0-10M0 0 7-7M0 0 10 0M0 0 7 7M0 0 0 10M0 0-7 7M0 0-10 0M0 0-7-7" />
          <path d="M0-3Q1.4-2.5 2.2-2.2Q2.5-1.4 3 0Q2.5 1.4 2.2 2.2Q1.4 2.5 0 3Q-1.4 2.5-2.2 2.2Q-2.5 1.4-3 0Q-2.5-1.4-2.2-2.2Q-1.4-2.5 0-3ZM0-6Q2.8-5 4.4-4.4Q5-2.8 6 0Q5 2.8 4.4 4.4Q2.8 5 0 6Q-2.8 5-4.4 4.4Q-5 2.8-6 0Q-5-2.8-4.4-4.4Q-2.8-5 0-6ZM0-10Q4.6-8.2 7-7Q8.2-4.6 10 0Q8.2 4.6 7 7Q4.6 8.2 0 10Q-4.6 8.2-7 7Q-8.2 4.6-10 0Q-8.2-4.6-7-7Q-4.6-8.2 0-10Z" />
        </svg>
        {t('Conversión')}
      </span>
      <span>
        <WarningIcon className="legend-danger" />
        {t('Intercepción')}
      </span>
    </div>
  );
}

function OnlineConnectionNotice() {
  const { snapshot, commands } = useGame();
  if (snapshot.gameMode !== 'online' || snapshot.state.outcome) return null;
  const online = snapshot.online;
  const offered =
    online.state.status === 'playing' && online.state.drawOffer === online.state.player;
  if (!online.error && !offered) return null;
  return (
    <div
      data-online-connection
      role="status"
      aria-atomic="true"
      className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-solid border-line-strong bg-panel px-4 py-3 text-sm leading-relaxed text-ink"
    >
      <div className="min-w-0 flex-1 basis-60">
        <p className="m-0 break-words">
          {online.error
            ? gameText(online.error)
            : t('Partida en pausa. Esperando la respuesta a tu propuesta de tablas.')}
        </p>
        {offered && online.secondsRemaining != null && (
          <p role="timer" aria-live="off" className="mb-0 mt-1 text-muted tabular-nums">
            {t('Tiempo restante ·')} {online.secondsRemaining} s
          </p>
        )}
        {online.error && snapshot.matchRecord?.clock?.status === 'running' && (
          <p className="mb-0 mt-1 text-muted">
            {t('Los relojes siguen corriendo en el servidor.')}
          </p>
        )}
      </div>
      {online.error && (
        <Button size="compact" disabled={online.busy} onClick={commands.resumeOnline}>
          {t('Reintentar conexión')}
        </Button>
      )}
    </div>
  );
}

export function GameShell() {
  const { snapshot } = useGame();
  const { homeView, replayCursor } = snapshot;
  return (
    <div
      id="app"
      className={`app-shell${homeView !== null ? ' home-active' : ''}${snapshot.tutorial ? ' tutorial-active' : ''}`}
    >
      <HomeScreen />
      <Header />
      <main className="game-layout" inert={homeView !== null}>
        <section className="board-stage" aria-label={t('Tablero de juego')}>
          <div hidden={homeView !== null}>
            <OnlineConnectionNotice />
            <BoardToolbar />
          </div>
          <div className="board-arena" id="board-arena">
            <TutorialPanel />
            <BoardCanvas />
            <CommandPanel />
            <BattleLog />
            {replayCursor !== null && <ReplayDock />}
          </div>
          <BoardLegend />
        </section>
        <ScreenReaderBoard />
      </main>
      <div id="announcer" className="sr-only" aria-live="assertive">
        <span key={snapshot.announcementId}>{gameText(snapshot.announcement)}</span>
      </div>
    </div>
  );
}
