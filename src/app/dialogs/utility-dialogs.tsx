import { gameText, locale, playerName, t } from '../../i18n';
import { DialogClose } from '../components/dialog-close';
import { SiteVisitPreferences } from '../components/site-visit-preferences';
import { Button } from '../components/ui/button';
import { Checkbox } from '../components/ui/checkbox';
import { Field, FieldControl, FieldLabel } from '../components/ui/field';
import { useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { outcomeText, PLAYER_NAMES } from '../../engine';
import { participantName } from '../../factions';
import { BattleProgressionPanel } from '../components/battle-progression';
import { calculateStatistics, matchDurationSeconds } from '../../match-record';
import {
  loadAcademyRecords,
  loadMatchHistory,
  loadPendingMatches,
  type AcademyRecord,
} from '../../match-storage';
import { revealedScenarioHints, scenarioLessonAt } from '../../scenarios';
import type { GamePreferences, ScenarioDefinition } from '../../types';
import { GameSelect } from '../components/game-select';
import { useGame } from '../game-context';
import { AchievementsDialog } from './achievements-dialog';
import { OpeningDrawDialog } from './opening-draw-dialog';
import { ProfileDialog } from './profile-dialog';
import { StoryDialog } from './story-dialog';
import { RankingDialog } from './ranking-dialog';
import { MatchClockNotice } from '../components/match-clock-notice';
import { OnlineAvailability } from './online-dialogs';

const CONFIRMATION_OPTIONS: readonly {
  value: GamePreferences['confirmation'];
  label: string;
}[] = [
  { value: 'always', label: 'Siempre' },
  { value: 'critical', label: 'Solo críticas' },
  { value: 'quick', label: 'Rápida' },
];

const CONFIRMATION_HELP: Record<GamePreferences['confirmation'], string> = {
  always: 'Revisa y confirma cada orden antes de ejecutarla. Recomendado para aprender.',
  critical:
    'Los movimientos normales se ejecutan al elegir destino. Se pide confirmación al eliminar unidades, dañar fortalezas, sufrir una intercepción o transformar vehículos.',
  quick:
    'Mover y atacar se ejecutan al elegir destino, sin confirmación. Las transformaciones siguen pidiendo confirmación.',
};

export function UtilityDialogs() {
  const { snapshot, commands } = useGame();
  const dialog = snapshot.dialog;
  const activeName = playerName(
    participantName(snapshot.matchConfig?.participants[snapshot.state.activePlayer]),
  );
  switch (dialog?.kind) {
    case 'story':
      return <StoryDialog />;
    case 'first-turn':
      return <OpeningDrawDialog player={dialog.player} />;
    case 'profile':
      return <ProfileDialog />;
    case 'settings':
      return <SettingsDialog />;
    case 'continue':
      return <ContinueDialog />;
    case 'history':
      return <HistoryDialog />;
    case 'achievements':
      return <AchievementsDialog />;
    case 'ranking':
      return <RankingDialog />;
    case 'abandon':
      return (
        <ConfirmationDialog
          eyebrow={t('ABANDONAR PARTIDA')}
          title={
            snapshot.gameMode === 'online'
              ? t`¿Confirma la rendición de ${activeName}?`
              : t('¿Volver al inicio?')
          }
          confirmLabel={
            snapshot.activeScenario
              ? t('Salir del ejercicio')
              : snapshot.gameMode === 'online'
                ? t('Rendirse')
                : t('Guardar y salir')
          }
          confirmAttribute="data-confirm-abandon"
          onConfirm={commands.abandon}
          danger={snapshot.gameMode === 'online'}
        >
          <p>
            {snapshot.activeScenario
              ? t(
                  'Volverás al menú de inicio. Puedes empezar de nuevo el ejercicio cuando quieras; su posición actual no se guarda como partida pendiente.',
                )
              : snapshot.gameMode === 'online'
                ? t(
                    'Rendirse concede la victoria al rival y finaliza la partida compartida. El reloj de una partida en línea continúa aunque cierres la pestaña.',
                  )
                : t(
                    'Volverás al menú de inicio. La partida se guardará durante 30 días para que puedas retomarla más adelante. Transcurrido ese plazo, se registrará como perdida.',
                  )}
          </p>
        </ConfirmationDialog>
      );
    case 'orientation-loss':
      return (
        <ConfirmationDialog
          eyebrow={t('ADVERTENCIA DE DERROTA')}
          title={t('Este cambio de orientación te hará perder')}
          cancelLabel={t('Cancelar acción')}
          confirmLabel={t('Confirmar y perder la partida')}
          confirmAttribute="data-confirm-orientation-loss"
          onConfirm={() => void commands.commitPending()}
          danger
        >
          <p>
            {t(
              'Será tu quinto turno consecutivo dedicado únicamente a cambiar la orientación de un asaltador o del cañón de un tanque. Si confirmas definitivamente, perderás la partida.',
            )}
          </p>
          <p>{t('Puedes cancelar y elegir otra acción.')}</p>
        </ConfirmationDialog>
      );
    case 'resign':
      return (
        <ConfirmationDialog
          eyebrow={t('CONFIRMAR RENDICIÓN')}
          title={t`¿Confirma la rendición de ${activeName}?`}
          confirmLabel={t('Rendirse')}
          confirmAttribute="data-confirm-resign"
          onConfirm={commands.resign}
          danger
        >
          <p>{t('La victoria del rival quedará registrada y podrá revisarse en la repetición.')}</p>
        </ConfirmationDialog>
      );
    case 'draw-offer': {
      const rivalName = playerName(
        participantName(
          snapshot.matchConfig?.participants[snapshot.state.activePlayer === 0 ? 1 : 0],
        ),
      );
      return (
        <ConfirmationDialog
          eyebrow={t('PROPONER TABLAS')}
          title={t`¿Proponer tablas a ${rivalName}?`}
          confirmLabel={t('Proponer tablas')}
          confirmAttribute="data-confirm-draw-offer"
          onConfirm={commands.offerDraw}
        >
          <p>
            {snapshot.gameMode === 'online'
              ? t('La partida se pausará y el rival tendrá 30 segundos para responder.')
              : t('La partida terminará en tablas si el rival acepta la propuesta.')}
          </p>
        </ConfirmationDialog>
      );
    }
    case 'blockade': {
      const online = snapshot.online.state.status === 'playing' ? snapshot.online.state : null;
      const proposer = online?.drawOffer ?? snapshot.state.activePlayer;
      const responder = online?.player ?? (proposer === 0 ? 1 : 0);
      return (
        <ConfirmationDialog
          eyebrow={t('PROPUESTA DE TABLAS')}
          title={t`${playerName(participantName(snapshot.matchConfig?.participants[proposer]))} propone tablas`}
          icon="≋"
          cancelLabel={t('Rechazar')}
          confirmLabel={t`Aceptar como ${playerName(participantName(snapshot.matchConfig?.participants[responder]))}`}
          confirmAttribute="data-accept-blockade"
          onConfirm={() => void commands.acceptBlockade()}
          disabled={online != null && snapshot.online.secondsRemaining === 0}
        >
          <p>{t('Aceptar la propuesta termina la partida en tablas.')}</p>
          {online && snapshot.online.secondsRemaining != null && (
            <>
              <p>
                {t(
                  'La partida está en pausa y se reanudará si rechazas la propuesta o se agota el tiempo.',
                )}
              </p>
              <p role="timer" aria-live="off" className="tabular-nums">
                {t('Tiempo restante ·')} {snapshot.online.secondsRemaining} s
              </p>
            </>
          )}
        </ConfirmationDialog>
      );
    }
    case 'outcome':
      return <OutcomeDialog />;
    case 'scenario-briefing':
      return <ScenarioBriefingDialog scenario={dialog.scenario} />;
    case 'scenario-success':
      return <ScenarioSuccessDialog scenario={dialog.scenario} />;
    case 'scenario-retry':
      return <ScenarioRetryDialog scenario={dialog.scenario} feedback={dialog.feedback} />;
    case 'handoff':
      return (
        <>
          <div className="dialog-icon">↻</div>
          <span className="eyebrow">{t('CAMBIO DE MANDO')}</span>
          <h2>{t('Entrega el dispositivo')}</h2>
          <p>
            {t('Turno de')}{' '}
            <strong>
              {playerName(
                snapshot.matchConfig?.participants[snapshot.state.activePlayer].name ??
                  t(PLAYER_NAMES[snapshot.state.activePlayer]),
              )}
            </strong>
            {t('. La posición queda oculta hasta continuar.')}
          </p>
          <div className="dialog-actions">
            <Button
              type="button"
              variant="primary"
              data-handoff-ready
              onClick={commands.readyForTurn}
            >
              {t('Estoy listo')}
            </Button>
          </div>
        </>
      );
    default:
      return null;
  }
}

function ConfirmationDialog({
  eyebrow,
  title,
  icon,
  cancelLabel = t('Seguir jugando'),
  confirmLabel,
  confirmAttribute,
  onConfirm,
  disabled = false,
  danger = false,
  children,
}: {
  eyebrow: string;
  title: string;
  icon?: string;
  cancelLabel?: string;
  confirmLabel: string;
  confirmAttribute: string;
  onConfirm: () => void;
  disabled?: boolean;
  danger?: boolean;
  children: ReactNode;
}) {
  const { commands, snapshot } = useGame();
  const online = snapshot.gameMode === 'online';
  return (
    <>
      {icon && <div className="dialog-icon">{icon}</div>}
      <span className="eyebrow">{eyebrow}</span>
      <h2>{title}</h2>
      {children}
      {online && <OnlineAvailability />}
      <div className="dialog-actions">
        <Button
          type="button"
          variant="secondary"
          data-dialog-close
          disabled={disabled || (online && snapshot.online.busy)}
          onClick={commands.closeDialog}
        >
          {cancelLabel}
        </Button>
        <Button
          type="button"
          variant={danger ? 'danger' : 'primary'}
          {...{ [confirmAttribute]: true }}
          onClick={onConfirm}
          disabled={disabled}
          loading={online && snapshot.online.busy}
        >
          {confirmLabel}
        </Button>
      </div>
    </>
  );
}

function SettingsDialog() {
  const { snapshot, commands } = useGame();
  const { matchRecord, animating } = snapshot;
  const [preferences, setPreferences] = useState(snapshot.preferences);
  const updateDraft = (update: Partial<GamePreferences>) =>
    setPreferences((current) => ({ ...current, ...update }));
  const importInput = useRef<HTMLInputElement>(null);
  return (
    <>
      <DialogClose label={t('Cerrar ajustes sin guardar')} className="dialog-corner-close" />
      <span className="eyebrow">{t('OPCIONES')}</span>
      <h2>{t('Audio, vista y accesibilidad')}</h2>
      <p>{t('Personaliza la partida y guarda los cambios cuando termines.')}</p>
      <MatchClockNotice />
      <div className="volume-settings" aria-label={t('Controles de volumen')}>
        <VolumeControl
          preferences={preferences}
          onChange={updateDraft}
          preference="masterVolume"
          label={t('Volumen maestro')}
          description={t('Controla toda la mezcla')}
        />
        <VolumeControl
          preferences={preferences}
          onChange={updateDraft}
          preference="musicVolume"
          label={t('Música')}
          description={t('Tema ambiental en bucle')}
        />
        <VolumeControl
          preferences={preferences}
          onChange={updateDraft}
          preference="effectsVolume"
          label={t('Efectos especiales')}
          description={t('Movimientos, ataques y avisos')}
        />
      </div>
      <div className="board-settings">
        <div>
          <span className="eyebrow">{t('TABLERO Y ÓRDENES')}</span>
          <p>{t('Configura la orientación y la confirmación durante la partida.')}</p>
        </div>
        <TogglePreference
          label={t('Mantener tablero fijo')}
          description={t('Cian permanece abajo y Ámbar arriba durante toda la partida')}
          attribute="fixed-board"
          checked={preferences.fixedBoard}
          onChange={(fixedBoard) => updateDraft({ fixedBoard })}
        />
        <div className="grid gap-2 px-3 py-2 text-sm">
          <label htmlFor="confirmation">{t('Confirmación de órdenes')}</label>
          <GameSelect
            inputId="confirmation"
            options={CONFIRMATION_OPTIONS}
            value={preferences.confirmation}
            onChange={(confirmation) => updateDraft({ confirmation })}
            describedBy="confirmation-help"
          />
          <p id="confirmation-help" className="m-0 leading-relaxed" aria-live="polite">
            {t(CONFIRMATION_HELP[preferences.confirmation])}{' '}
            {t(
              'El movimiento del tanque y las órdenes que provocan una derrota por orientación siempre requieren confirmación.',
            )}
          </p>
        </div>
        <TogglePreference
          label={t('Pantalla de entrega')}
          description={t('Oculta la posición entre turnos locales')}
          attribute="handoff"
          checked={preferences.handoffScreen}
          onChange={(handoffScreen) => updateDraft({ handoffScreen })}
        />
      </div>
      <div className="accessibility-settings">
        <div>
          <span className="eyebrow">{t('ACCESIBILIDAD')}</span>
          <p>{t('Adapta la presentación visual a tus necesidades.')}</p>
        </div>
        <TogglePreference
          label={t('Alto contraste')}
          description={t('Refuerza bordes y colores del tablero')}
          attribute="contrast"
          checked={preferences.highContrast}
          onChange={(highContrast) => updateDraft({ highContrast })}
        />
        <TogglePreference
          label={t('Animar fichas en reposo')}
          description={t('Anima las fichas mientras esperan. No afecta a movimientos ni ataques.')}
          attribute="idle-animations"
          checked={preferences.idleAnimations}
          onChange={(idleAnimations) => updateDraft({ idleAnimations })}
        />
        <TogglePreference
          label={t('Reducir movimiento')}
          description={t('Limita animaciones y transiciones')}
          attribute="motion"
          checked={preferences.reducedMotion}
          onChange={(reducedMotion) => updateDraft({ reducedMotion })}
        />
      </div>
      <div className="board-settings">
        <div>
          <span className="eyebrow">{t('PARTIDAS')}</span>
          <p>{t('Guarda, carga y revisa tus partidas.')}</p>
        </div>
        <div className="inline-actions">
          <Button
            type="button"
            variant="secondary"
            data-export-match
            disabled={!matchRecord}
            onClick={commands.exportMatch}
          >
            {t('Exportar partida')}
          </Button>
          <Button
            type="button"
            variant="secondary"
            data-import-match
            disabled={animating}
            onClick={() => importInput.current?.click()}
          >
            {t('Importar partida')}
          </Button>
        </div>
        <input
          ref={importInput}
          type="file"
          accept="application/json,.json"
          data-import-file
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void commands.importMatch(file);
          }}
        />
      </div>
      <SiteVisitPreferences />
      <div className="dialog-actions">
        <Button data-cancel-preferences onClick={commands.closeDialog}>
          {t('Cancelar')}
        </Button>
        <Button
          type="button"
          variant="primary"
          data-save-preferences
          onClick={() => {
            commands.updatePreferences(preferences);
            commands.closeDialog();
          }}
        >
          {t('Guardar cambios')}
        </Button>
      </div>
    </>
  );
}

function VolumeControl({
  preferences,
  onChange,
  preference,
  label,
  description,
}: {
  preferences: GamePreferences;
  onChange: (update: Partial<GamePreferences>) => void;
  preference: 'masterVolume' | 'musicVolume' | 'effectsVolume';
  label: string;
  description: string;
}) {
  const percentage = Math.round(preferences[preference] * 100);
  return (
    <label className="volume-control">
      <span>
        <strong>{label}</strong>
        <small>{description}</small>
      </span>
      <input
        type="range"
        min="0"
        max="100"
        step="1"
        value={percentage}
        data-volume={preference}
        aria-label={label}
        aria-valuetext={`${percentage}%`}
        onChange={(event) => onChange({ [preference]: Number(event.currentTarget.value) / 100 })}
      />
      <output>{percentage}%</output>
    </label>
  );
}

function TogglePreference({
  label,
  description,
  attribute,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  attribute: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel className="toggle-row">
        <span>
          <strong id={`${id}-label`}>{label}</strong>
          <small id={`${id}-description`} className="font-normal">
            {description}
          </small>
        </span>
        <FieldControl>
          <Checkbox
            data-pref={attribute}
            aria-labelledby={`${id}-label`}
            aria-describedby={`${id}-description`}
            checked={checked}
            onCheckedChange={(value) => onChange(value === true)}
          />
        </FieldControl>
      </FieldLabel>
    </Field>
  );
}

function ContinueDialog() {
  const { commands } = useGame();
  const [pending] = useState(loadPendingMatches);
  return (
    <>
      <DialogClose label={t('Cerrar partidas pendientes')} className="dialog-corner-close" />
      <h2>{t('Continuar partida')}</h2>
      <p>
        {t(
          'Elige la batalla que quieres retomar. Tras 30 días sin retomarla, se registra como perdida.',
        )}
      </p>
      <div className="history-list">
        {pending.length ? (
          pending.map(({ record, resumedAt }) => (
            <button
              type="button"
              className="history-card"
              key={record.createdAt}
              data-continue-match={record.createdAt}
              onClick={() => commands.continueMatch(record.createdAt)}
            >
              <time dateTime={resumedAt}>
                {new Date(resumedAt).toLocaleString(locale(), {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}
              </time>
              <strong>
                {record.config.participants.map((p) => playerName(p.name)).join(' vs. ')}
              </strong>
              <small>
                {record.currentAction} {t('órdenes ·')}{' '}
                {record.config.participants.some((p) => p.kind === 'machine')
                  ? t('Contra la IA')
                  : t('Dos jugadores')}
              </small>
              <small>{t('Retomar partida')}</small>
            </button>
          ))
        ) : (
          <div className="empty-state">
            <strong>{t('No hay partidas pendientes')}</strong>
            <p>{t('Las partidas que abandones se guardarán aquí.')}</p>
            <Button
              variant="primary"
              onClick={() => {
                commands.closeDialog();
                commands.setHomeView('new');
              }}
            >
              {t('Nueva partida')}
            </Button>
          </div>
        )}
      </div>
    </>
  );
}

function HistoryDialog() {
  const { commands } = useGame();
  const [history] = useState(loadMatchHistory);
  return (
    <>
      <DialogClose label={t('Cerrar historial')} className="dialog-corner-close " />
      <span className="eyebrow">{t('HISTORIAL LOCAL')}</span>
      <h2>{t('Batallas concluidas')}</h2>
      <p>{t('Selecciona una partida para ver su repetición.')}</p>
      <div className="history-list">
        {history.length ? (
          history.map((entry) => (
            <button
              type="button"
              className="history-card"
              key={entry.id}
              disabled={!entry.record}
              data-history-replay={entry.id}
              onClick={() => {
                if (entry.record) commands.openHistoryReplay(entry.record);
              }}
            >
              <time dateTime={entry.completedAt}>
                {new Date(entry.completedAt).toLocaleString(locale(), {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}
              </time>
              <strong>
                {entry.outcome.type === 'win'
                  ? t`${playerName(entry.participants[entry.outcome.winner] || 'Invitado')} vence · ${gameText(outcomeText(entry.outcome)).split(' · ')[1]}`
                  : gameText(outcomeText(entry.outcome))}
              </strong>
              <small>
                {entry.participants.map(playerName).join(' vs. ')} · {entry.plies} {t('órdenes ·')}{' '}
                {formatDuration(entry.durationSeconds)}
              </small>
              <small>{entry.record ? t('Ver repetición') : t('Repetición no disponible')}</small>
            </button>
          ))
        ) : (
          <div className="empty-state">
            <strong>{t('Aún no hay resultados')}</strong>
            <p>{t('Termina una partida libre para inaugurar el archivo.')}</p>
            <Button
              variant="primary"
              onClick={() => {
                commands.closeDialog();
                commands.setHomeView('new');
              }}
            >
              {t('Nueva partida')}
            </Button>
          </div>
        )}
      </div>
    </>
  );
}

function OutcomeDialog() {
  const { snapshot, commands } = useGame();
  const { state, matchRecord } = snapshot;
  const statistics = useMemo(
    () => (matchRecord ? calculateStatistics(matchRecord) : null),
    [matchRecord],
  );
  const evidence = matchRecord ? snapshot.progression.matches[matchRecord.createdAt] : undefined;
  const duration = matchRecord ? matchDurationSeconds(matchRecord) : 0;
  if (!state.outcome) return null;
  const winnerClass =
    state.outcome.type === 'win' ? (state.outcome.winner === 0 ? 'blue' : 'amber') : 'draw';
  return (
    <>
      <div className={`outcome-seal ${winnerClass}`}>
        <i />
      </div>
      <span className="eyebrow">{t('BATALLA CONCLUIDA')}</span>
      <h2>
        {state.outcome.type === 'win'
          ? playerName(
              snapshot.matchConfig?.participants[state.outcome.winner].name || 'Invitado',
            ) + t(' vence')
          : gameText(outcomeText(state.outcome))}
      </h2>
      {state.outcome.type === 'win' && (
        <p>{gameText(outcomeText(state.outcome)).split(' · ')[1]}</p>
      )}
      <button
        type="button"
        className="history-card battle-record"
        data-analyze
        disabled={!matchRecord}
        onClick={() => commands.openReplay()}
        aria-label={t('Ver repetición de esta partida')}
      >
        <span className="battle-record-stats">
          <span>
            <strong>{Math.ceil((state.ply + (state.passedTurnCount ?? 0)) / 2)}</strong>{' '}
            {t('turnos')}
          </span>
          <span>
            <strong>{formatDuration(duration)}</strong> {t('duración')}
          </span>
          <span>
            <strong>{statistics?.captures[0] ?? 0}</strong> {t('unidades eliminadas por')}{' '}
            {matchRecord?.config.participants[0].name ?? snapshot.profile.name}
          </span>
          <span>
            <strong>{statistics?.captures[1] ?? 0}</strong> {t('unidades eliminadas por')}{' '}
            {playerName(
              matchRecord?.config.participants[1].name ??
                (snapshot.gameMode === 'machine' ? 'Hexfortia' : t('Invitado')),
            )}
          </span>
        </span>
        <small>{t('Ver repetición →')}</small>
      </button>
      <BattleProgressionPanel
        key={matchRecord?.createdAt}
        battle={evidence?.battle}
        mode={
          evidence?.mode ??
          (snapshot.gameMode === 'online'
            ? 'online'
            : snapshot.gameMode === 'machine'
              ? 'machine'
              : 'local')
        }
      />
      {snapshot.isLocalMatch && snapshot.canUndo && (
        <div className="inline-actions">
          <button type="button" className="text-button" data-undo-match onClick={commands.undo}>
            {t('Deshacer última orden')}
          </button>
        </div>
      )}
      <div className="dialog-actions">
        <Button
          type="button"
          variant="secondary"
          data-rematch
          hidden={snapshot.gameMode === 'online'}
          onClick={() => {
            commands.closeDialog();
            commands.resetGame();
          }}
        >
          {t('Revancha')}
        </Button>
        <Button
          type="button"
          variant="primary"
          data-new-game
          onClick={() => {
            commands.closeDialog();
            commands.showHome();
          }}
        >
          {t('Volver al menú')}
        </Button>
      </div>
    </>
  );
}

function ScenarioBriefingDialog({ scenario }: { scenario: ScenarioDefinition }) {
  const { snapshot, commands } = useGame();
  const hintsId = useId();
  const hints = revealedScenarioHints(scenario, snapshot.scenarioHintsRevealed);
  const allHintsRevealed = hints.length >= scenario.hints.length;
  return (
    <div className="scenario-briefing">
      <div
        className="scenario-briefing-content flex min-h-0 flex-col gap-7 overflow-y-auto overscroll-contain p-6 sm:p-8"
        role="region"
        aria-label={t('Instrucciones del ejercicio')}
        tabIndex={0}
      >
        <div className="flex flex-col gap-3">
          <span className="eyebrow">{t('INSTRUCCIÓN TÁCTICA')}</span>
          <h2 className="m-0 font-heading text-2xl leading-tight font-semibold text-balance sm:text-3xl">
            {t(scenario.title)}
          </h2>
        </div>

        <section aria-label={t('Objetivo del ejercicio')} className="flex flex-col gap-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
            <h3 className="m-0 text-sm font-semibold text-accent">{t('Objetivo')}</h3>
            <span className="text-sm text-muted">
              {scenario.maxPlies
                ? t`Límite: ${scenario.maxPlies} órdenes`
                : t('Sin límite estricto')}
            </span>
          </div>
          <p className="m-0 text-lg leading-relaxed font-medium text-ink">{t(scenario.summary)}</p>
          <p className="m-0 text-base leading-relaxed text-muted">
            {gameText(scenarioLessonAt(scenario, 0))}
          </p>
        </section>

        <section
          aria-label={t('Pistas opcionales')}
          className="flex flex-col items-start gap-4 border-0 border-t border-solid border-line pt-6"
        >
          <div className="flex w-full flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
            <h3 className="m-0 text-base font-semibold text-ink">{t('Pistas opcionales')}</h3>
            <span className="text-sm text-muted">
              {hints.length} {t('de')} {scenario.hints.length} {t('reveladas')}
            </span>
          </div>
          <p className="m-0 text-sm leading-relaxed text-muted">
            {t('Intenta leer la posición primero. Si te atascas, revela las pistas de una en una.')}
          </p>
          <div
            id={hintsId}
            aria-live="polite"
            aria-relevant="additions"
            className="w-full empty:hidden"
          >
            {hints.length > 0 && (
              <ol
                className="scenario-steps m-0 gap-3 pl-6 text-sm leading-relaxed text-ink marker:text-accent"
                data-hint-list
              >
                {hints.map((hint, index) => (
                  <li key={`${index}-${hint}`} className="pl-1">
                    {hint}
                  </li>
                ))}
              </ol>
            )}
          </div>
          <Button
            variant="secondary"
            data-reveal-scenario-hint
            aria-controls={hintsId}
            disabled={allHintsRevealed}
            onClick={() => commands.revealHint(scenario)}
          >
            {allHintsRevealed
              ? t('Todas las pistas reveladas')
              : hints.length
                ? t('Revelar otra pista')
                : t('Revelar primera pista')}
          </Button>
        </section>

        <p className="m-0 text-sm leading-relaxed text-muted">
          {t(
            'El objetivo y la etapa vigente seguirán visibles sobre el tablero. Una orden alternativa ya no reinicia la misión.',
          )}
        </p>
      </div>
      <footer className="scenario-briefing-actions flex shrink-0 flex-wrap items-center justify-between gap-3 border-0 border-t border-solid border-line bg-panel px-6 py-5 sm:px-8">
        <ScenarioMenuButton>{t('Volver al inicio')}</ScenarioMenuButton>
        <Button
          variant="primary"
          className="flex-1 sm:flex-none"
          data-dialog-close
          onClick={commands.closeDialog}
        >
          {t('Empezar ejercicio')}
        </Button>
      </footer>
    </div>
  );
}

function ScenarioSuccessDialog({ scenario }: { scenario: ScenarioDefinition }) {
  const { snapshot, commands } = useGame();
  const [record] = useState(() =>
    loadAcademyRecords().find((candidate) => candidate.id === scenario.id),
  );
  return (
    <>
      <div className="dialog-icon">
        {record?.medal === 'gold' ? '◆' : record?.medal === 'silver' ? '◇' : '✓'}
      </div>
      <span className="eyebrow">{t('OBJETIVO COMPLETADO')}</span>
      <h2>{t(scenario.title)}</h2>
      <p>{t(scenario.successText)}</p>
      <div className="scenario-progress">
        <strong>{academyMedalLabel(record?.medal ?? null)}</strong>
        <span>
          {record?.bestPlies ?? snapshot.state.ply} {t('órdenes ·')}{' '}
          {snapshot.scenarioHintsRevealed} {t('pistas usadas')}
        </span>
      </div>
      <div className="dialog-actions">
        <Button
          type="button"
          variant="secondary"
          data-retry-scenario
          onClick={() => commands.startScenario(scenario)}
        >
          {t('Repetir')}
        </Button>
        <ScenarioMenuButton primary>{t('Volver al inicio')}</ScenarioMenuButton>
      </div>
    </>
  );
}

function ScenarioRetryDialog({
  scenario,
  feedback,
}: {
  scenario: ScenarioDefinition;
  feedback: string;
}) {
  const { snapshot, commands } = useGame();
  const hints = revealedScenarioHints(scenario, Math.max(1, snapshot.scenarioHintsRevealed));
  return (
    <>
      <span className="eyebrow">{t('REVISIÓN DEL EJERCICIO')}</span>
      <h2>{t('La secuencia ha terminado')}</h2>
      <p>{gameText(feedback)}</p>
      <p className="dialog-note">
        <strong>{t('Objetivo:')}</strong> {t(scenario.summary)}
      </p>
      <ol className="scenario-steps">
        {hints.map((hint, index) => (
          <li key={`${index}-${hint}`}>{hint}</li>
        ))}
      </ol>
      <div className="dialog-actions">
        <ScenarioMenuButton>{t('Volver al inicio')}</ScenarioMenuButton>
        <Button
          type="button"
          variant="primary"
          data-retry-scenario
          onClick={() => commands.startScenario(scenario)}
        >
          {t('Reintentar')}
        </Button>
      </div>
    </>
  );
}

function ScenarioMenuButton({
  primary = false,
  children,
}: {
  primary?: boolean;
  children: ReactNode;
}) {
  const { commands } = useGame();
  return (
    <Button
      type="button"
      variant={primary ? 'primary' : 'secondary'}
      data-scenario-menu
      onClick={commands.abandon}
    >
      {children}
    </Button>
  );
}

function academyMedalLabel(medal: AcademyRecord['medal']): string {
  return medal === 'gold'
    ? t('Medalla de oro · sin pistas y ruta directa')
    : medal === 'silver'
      ? t('Medalla de plata · una pista')
      : medal === 'bronze'
        ? t('Medalla de bronce · objetivo cumplido')
        : t('Objetivo cumplido');
}

function formatDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return minutes ? `${minutes} min ${remainder ? `${remainder} s` : ''}`.trim() : `${remainder} s`;
}
