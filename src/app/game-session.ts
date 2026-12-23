import { gameText, playerName, t } from '../i18n';
import { chooseMachineAction, type SearchMetadata } from '../ai';
import { WorkerAiStrategy, difficultyBudget } from '../ai-strategy';
import { AudioDirector } from '../audio';
import {
  loadUserProfile,
  normalizeProfile,
  saveUserProfile,
  PROFILE_COLORS,
  PROFILE_EMBLEMS,
} from '../user-profile';
import { STORY_CHAPTERS } from '../story-content';
import {
  levelProgress,
  loadPlayerProgression,
  savePlayerProgression,
  recordActivity,
  recordLearning,
  registerProgressionMatch,
  evaluateProgressionMatch,
  type ProgressionUpdate,
  rankingSummary,
} from '../progression';
import {
  evaluateAcademyAchievements,
  evaluateActionAchievements,
  evaluateMatchAchievements,
  loadAchievementProgress,
  registerAchievementMatch,
  saveAchievementProgress,
  type AchievementId,
  type AchievementProgress,
} from '../achievements';
import { participantLabel, participantColor, participantName } from '../factions';
import { createClassicConfig } from '../game-config';
import { createOnlineClient, OnlineRequestError } from '../online-client';
import { ONLINE_RESPONSE_MS } from '../online-contracts';
import { fetchRanking } from '../ranking-client';
import type { RankingClient, RankingQuery } from '../ranking-contracts';
import type { OnlineClient, OnlineRequest, OnlineState } from '../online-contracts';
import { createInitialPieces } from '../setup';
import { sameAction } from '../action-identity';
import {
  TUTORIAL_STEPS,
  createTutorialCheckpoint,
  getTutorialActions,
  getTutorialReply,
  nextTutorialStep,
} from '../tutorial';
import { directionBetween, equalHex } from '../hex';
import {
  PLAYER_NAMES,
  actionDestination,
  applyAction,
  createGameState,
  declareBlockade,
  describeAction,
  getAllLegalActions,
  getFiringRangeCells,
  getLegalActionsForPiece,
  getPiece,
  getPreviewActionsForPiece,
  occupancyAt,
  outcomeText,
} from '../engine';
import {
  appendAction,
  createMatchRecord,
  matchDurationSeconds,
  parseRecord,
  replayRecord,
  serializeRecord,
  resolutionRulesForConfig,
  setAcademySession,
} from '../match-record';
import { MatchController } from '../match-controller';
import { activeClockRemainingMs, TURN_TIMEOUT_LIMIT } from '../match-clock';
import type { UiMode } from '../match-store';
import {
  appendMatchHistory,
  clearActiveMatch,
  loadPendingMatches,
  loadMatchHistory,
  loadActiveMatch,
  loadAcademyProgress,
  loadAcademyRecords,
  loadPreferences,
  recordScenarioAttempt,
  removeMatchHistory,
  resumePendingMatch,
  saveActiveMatch,
  savePreferences as persistPreferences,
} from '../match-storage';
import { recordTelemetry } from '../playtest-telemetry';
import { actionsAtHex, pieceAccessibleLabel } from '../rendering/model';
import {
  dailyScenarioForDate,
  evaluateScenarioProgress,
  nextScenarioHint,
  scenarioById,
  scenarioLessonAt,
  type ScenarioProgress,
} from '../scenarios';
import { loadScenarioCatalog, type CustomScenario } from '../scenario-catalog';
import type {
  Direction,
  GameAction,
  GameEvent,
  GameMode,
  Hex,
  MatchConfig,
  MatchRecord,
  Piece,
  ScenarioDefinition,
} from '../types';
import type {
  DialogState,
  GameCommands,
  GameRenderer,
  GameSession,
  GameSnapshot,
} from './contracts';

function createHomeDemoState() {
  return createGameState(createInitialPieces(2, 3));
}

/** Owns one local game session. React subscribes; rules and rendering stay independent. */
export function createGameSession(
  options: {
    onlineClient?: OnlineClient | null;
    rankingClient?: RankingClient;
    publicOnlineAllowed?: () => boolean;
    onAccountRequired?: () => void;
  } = {},
): GameSession {
  const onlineClient =
    options.onlineClient === undefined ? createOnlineClient() : options.onlineClient;
  let onlineState: OnlineState = { status: 'idle' };
  let ranking: GameSnapshot['ranking'] = {
    shared: false,
    query: { mode: 'online', period: 'all', page: 0 },
    data: null,
    busy: false,
    error: null,
  };
  let rankingAbort: AbortController | null = null;
  let onlineBusy = false;
  let onlineError: string | null = null;
  let onlineTimer: ReturnType<typeof setTimeout> | null = null;
  let onlineAbort: AbortController | null = null;
  let onlineEpoch = 0;
  let onlineTask: Promise<void> = Promise.resolve();
  let onlinePollTask: Promise<void> | null = null;
  let onlineSubmissionTask: Promise<void> | null = null;
  let onlineFailures = 0;
  let onlineAuthenticationRequired = false;
  let onlineReceivedAt = 0;
  let onlineDisplaySecond = -1;
  let onlineResponseSecond: number | null = null;
  let onlineCancellation: { leave: boolean } | null = null;
  const preferences = loadPreferences();
  let profile = loadUserProfile();
  preferences.boardDepth = false;
  preferences.tacticalThreats = false;
  preferences.contextualHints = false;
  const audio = new AudioDirector(preferences);
  const aiStrategy = new WorkerAiStrategy();
  const listeners = new Set<() => void>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const pendingDelays = new Set<() => void>();
  let renderer: GameRenderer | null = null;
  let state = createHomeDemoState();
  let selectedId: string | null = null;
  let pendingAction: GameAction | null = null;
  let mode: UiMode = { kind: 'default' };
  let hoveredHex: Hex | null = null;
  let focusedHex: Hex | null = { q: 0, r: 0 };
  let visibleActions: GameAction[] = [];
  let lastEvents: GameEvent[] = [];
  let animating = false;
  let gameMode: GameMode | null = null;
  let matchConfig: MatchConfig | null = null;
  let matchRecord: MatchRecord | null = null;
  let localDrawOfferedTurn: { match: string; turn: number } | null = null;
  let matchController: MatchController | null = null;
  let activeScenario: ScenarioDefinition | null = null;
  let tutorial: GameSnapshot['tutorial'] = null;
  let aiAbortController: AbortController | null = null;
  let replayCursor: number | null = null;
  let replayClockWasRunning = false;
  let returnToOutcome = false;
  let restoreHistoryReplay: (() => void) | null = null;
  let machineThinking = false;
  let machineSearch: SearchMetadata | null = null;
  let logOpen = false;
  let homeDemoTimer: ReturnType<typeof setTimeout> | null = null;
  let homeDemoBusy = false;
  let scenarioProgress: ScenarioProgress | null = null;
  let scenarioHintsRevealed = 0;
  let scenarioAttemptsRecorded = false;
  let outcomePresentedFor = '';
  let lastClockPersistSecond = -1;
  let homeView: GameSnapshot['homeView'] = 'main';
  let currentDialog: DialogState | null = null;
  let dialogError: string | null = null;
  let announcement = '';
  let announcementId = 0;
  let nextToastId = 0;
  let toasts: GameSnapshot['toasts'] = [];
  let achievements = loadAchievementProgress();
  let progression = loadPlayerProgression(achievements);
  let achievementNotification: GameSnapshot['achievementNotification'] = null;
  let nextAchievementNotificationId = 0;
  let achievementQueue: NonNullable<GameSnapshot['achievementNotification']>['achievementId'][] =
    [];
  let achievementTimer: ReturnType<typeof setTimeout> | null = null;
  let achievementStorageWarningShown = false;
  let snapshot: GameSnapshot;
  let disposed = false;
  let lifecycle: AbortController | null = null;
  let clockTimer: ReturnType<typeof setInterval> | null = null;
  let operationEpoch = 0;
  let clockWasRunningBeforeDispose = false;
  let tutorialWasAnimatingBeforeDispose = false;
  let durationRecordId: string | null = null;
  let durationTickAt = Date.now();
  let durationRunning = false;
  let durationPersistAt = Date.now();

  function syncPlayDuration(): void {
    if (gameMode === 'online') return;
    const now = Date.now();
    if (matchRecord && durationRecordId === matchRecord.createdAt && durationRunning) {
      matchRecord = {
        ...matchRecord,
        activeDurationMs: (matchRecord.activeDurationMs ?? 0) + Math.max(0, now - durationTickAt),
      };
      if (matchController?.record.createdAt === matchRecord.createdAt)
        matchController.record = matchRecord;
    }
    durationRecordId = matchRecord?.createdAt ?? null;
    durationTickAt = now;
    durationRunning = Boolean(
      matchRecord &&
      !state.outcome &&
      !disposed &&
      currentDialog?.kind !== 'first-turn' &&
      !isHomeScreenActive() &&
      replayCursor === null &&
      document.visibilityState !== 'hidden',
    );
  }

  function later(callback: () => void, delay: number): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!disposed) callback();
    }, delay);
    timers.add(timer);
    return timer;
  }

  function delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => {
      const finish = (): void => {
        clearTimeout(timer);
        timers.delete(timer);
        pendingDelays.delete(finish);
        resolve();
      };
      const timer = later(finish, milliseconds);
      pendingDelays.add(finish);
    });
  }

  function render(): void {
    if (disposed) return;
    syncPlayDuration();
    const selected = selectedId ? getPiece(state, selectedId) : undefined;
    if (selectedId && !selected) {
      selectedId = null;
      pendingAction = null;
      mode = { kind: 'default' };
    }
    const displayActions = selected
      ? selected.owner === state.activePlayer
        ? getLegalActionsForPiece(state, selected.id)
        : getPreviewActionsForPiece(state, selected.id)
      : [];
    visibleActions = filterVisibleActions(displayActions, selected);
    snapshot = {
      ranking,
      online: {
        available: Boolean(onlineClient),
        busy: onlineBusy,
        state: onlineState,
        error: onlineError,
        openingRevealed:
          onlineState.status === 'playing' &&
          onlineState.opening != null &&
          onlineServerTime() >= onlineState.opening.revealsAt,
        secondsRemaining: onlineSecondsRemaining(),
      },
      state,
      preferences: { ...preferences },
      profile: { ...profile },
      selectedId,
      pendingAction,
      mode,
      hoveredHex,
      focusedHex,
      visibleActions,
      firingRange: currentFiringRange(),
      lastEvents,
      animating,
      gameMode,
      matchConfig,
      matchRecord: displayMatchRecord(),
      activeScenario,
      scenarioProgress,
      scenarioHintsRevealed,
      tutorial: tutorial ? { ...tutorial } : null,
      machineThinking,
      machineSearch,
      isMachineTurn: isMachineTurn(),
      viewPlayer: viewPlayer(),
      isLocalMatch: isLocalMatch(),
      canOfferDraw: canOfferDraw(),
      canResign: canResign(),
      canUndo: Boolean(matchController?.canUndo()),
      canRedo: Boolean(matchController?.canRedo()),
      logOpen,
      homeView,
      dialog: currentDialog,
      dialogError,
      replayCursor,
      announcement,
      announcementId,
      toasts,
      achievements,
      progression,
      achievementNotification,
    };
    syncCanvas();
    for (const listener of listeners) listener();
  }

  function syncCanvas(): void {
    renderer?.setModel({
      state,
      fortressMaxHp: [fortressMaximumHp(0), fortressMaximumHp(1)],
      playerColors: [
        participantColor(matchConfig?.participants[0], 0),
        participantColor(matchConfig?.participants[1], 1),
      ],
      selectedId,
      actions: visibleActions,
      inspectingPlayer:
        gameMode === 'local' || gameMode === null ? state.activePlayer : viewPlayer(),
      pending: pendingAction,
      hovered: tutorialStep()?.section === 0 ? null : hoveredHex,
      focused: tutorialStep()?.section === 0 ? null : focusedHex,
      firingRange: currentFiringRange(),
      lastEvents,
      threatenedCells: [],
      reducedMotion: preferences.reducedMotion,
      highContrast: preferences.highContrast,
      idleAnimations: preferences.idleAnimations && currentDialog === null,
      tutorialCue: tutorialCue(),
    });
  }

  function reconcileExpiredMatches(): void {
    loadPendingMatches();
    for (const entry of loadMatchHistory()) {
      if (!entry.record) continue;
      const update = evaluateProgressionMatch(progression, entry.record, {
        source: 'live',
        at: entry.completedAt,
      });
      if (update.progress !== progression) {
        progression = update.progress;
        savePlayerProgression(progression);
      }
    }
  }

  function openDialog(dialog: DialogState): void {
    reconcileExpiredMatches();
    if (currentDialog?.kind === 'first-turn') return;
    if (dialog.kind === 'resign' && !canResign()) return;
    if (dialog.kind === 'draw-offer' && !canOfferDraw()) return;
    if (dialog?.kind === 'online' && options.publicOnlineAllowed?.() === false) {
      options.onAccountRequired?.();
      return;
    }
    const fromOutcome = currentDialog?.kind === 'outcome' || returnToOutcome;
    closeReplay();
    returnToOutcome = fromOutcome;
    currentDialog = dialog;
    dialogError = null;
    if (dialog.kind === 'ranking')
      loadRanking({ mode: ranking.query.mode, period: 'all', page: 0 });
    else rankingAbort?.abort();
    render();
  }

  function loadRanking(query: RankingQuery = ranking.query): void {
    if (disposed) return;
    rankingAbort?.abort();
    if (!options.publicOnlineAllowed?.()) {
      const localQuery = { ...query, page: 0 };
      const summary = rankingSummary(
        progression,
        query.mode,
        query.period,
        new Date().toISOString(),
      );
      ranking = {
        query: localQuery,
        shared: false,
        busy: false,
        error: null,
        data: {
          ...localQuery,
          pageSize: 50,
          total: 1,
          entries: [{ ...summary, name: profile.name, position: 0 }],
        },
      };
      render();
      return;
    }
    const abort = new AbortController();
    rankingAbort = abort;
    ranking = { query, data: null, busy: true, error: null, shared: true };
    render();
    void (options.rankingClient ?? fetchRanking)(query, abort.signal)
      .then((data) => {
        if (disposed || abort.signal.aborted) return;
        ranking = { query, data, busy: false, error: null, shared: true };
        render();
      })
      .catch((error: unknown) => {
        if (disposed || abort.signal.aborted) return;
        ranking = {
          shared: true,
          query,
          data: null,
          busy: false,
          error:
            error instanceof Error
              ? error.message
              : t('No se pudo cargar la clasificación. Reinténtalo.'),
        };
        render();
      });
  }

  function closeDialog(): void {
    rankingAbort?.abort();
    if (currentDialog?.kind === 'blockade' && gameMode === 'online') {
      void respondToDraw(false);
      return;
    }

    if (
      onlineState.status === 'searching' ||
      onlineState.status === 'private-waiting' ||
      currentDialog?.kind === 'online-search' ||
      (onlineBusy &&
        (currentDialog?.kind === 'private-join' ||
          (currentDialog?.kind === 'config' && currentDialog.mode === 'private')))
    ) {
      void requestOnline({ kind: 'cancel' }, true);
      return;
    }
    if (currentDialog?.kind === 'first-turn') return;
    if (currentDialog?.kind === 'orientation-loss') cancelDraft();
    currentDialog = returnToOutcome && state.outcome ? { kind: 'outcome' } : null;
    returnToOutcome = false;
    dialogError = null;
    render();
  }

  function announce(message: string): void {
    announcement = message;
    announcementId++;
    render();
  }

  function showToast(message: string): void {
    if (disposed) return;
    const id = ++nextToastId;
    toasts = [...toasts, { id, message }];
    render();
    later(() => {
      toasts = toasts.filter((toast) => toast.id !== id);
      render();
    }, 2_800);
  }

  function showDialogError(message: string): void {
    dialogError = message;
    render();
    announce(message);
  }

  function persistAchievements(): void {
    if (!saveAchievementProgress(achievements) && !achievementStorageWarningShown) {
      achievementStorageWarningShown = true;
      showToast(t('Los logros seguirán activos, pero este navegador no permite guardarlos.'));
    }
  }

  function acceptProgression(result: ProgressionUpdate): void {
    if (result.progress === progression) return;
    const before = levelProgress(progression.xp);
    const after = levelProgress(result.progress.xp);
    progression = result.progress;
    if (!savePlayerProgression(progression) && !achievementStorageWarningShown) {
      achievementStorageWarningShown = true;
      showToast(t('El progreso sigue activo, pero este navegador no permite guardarlo.'));
    }
    achievementQueue.push(...result.unlocked);
    if (achievementQueue.length && !achievementNotification && achievementTimer === null)
      achievementTimer = later(showNextAchievement, 750);
    if (result.xpEarned) showToast(`+${result.xpEarned} XP`);
    if (after.tier > before.tier)
      showToast(t`¡Has subido de categoría! ${t(before.category)} → ${t(after.category)}.`);
    render();
  }

  function showNextAchievement(): void {
    achievementTimer = null;
    if (disposed || document.visibilityState === 'hidden') return;
    const achievementId = achievementQueue.shift();
    achievementNotification = achievementId
      ? { id: ++nextAchievementNotificationId, achievementId }
      : null;
    render();
    if (!achievementId) return;
    audio.playAchievement();
    achievementTimer = later(() => {
      achievementNotification = null;
      render();
      achievementTimer = later(showNextAchievement, 250);
    }, 4_500);
  }

  function acceptAchievements(result: {
    progress: AchievementProgress;
    unlocked: AchievementId[];
  }): void {
    if (result.progress === achievements) return;
    achievements = result.progress;
    persistAchievements();
    render();
  }

  function syncAcademyAchievements(completed: ReturnType<typeof recordScenarioAttempt>): void {
    acceptAchievements(
      evaluateAcademyAchievements(
        achievements,
        [...loadAcademyProgress(), completed.id],
        [
          ...loadAcademyRecords()
            .filter((record) => record.completed && record.medal === 'gold')
            .map((record) => record.id),
          ...(completed.medal === 'gold' ? [completed.id] : []),
        ],
        new Date().toISOString(),
      ),
    );
  }

  function registerCurrentAchievementMatch(): void {
    if (!matchRecord) return;
    achievements = registerAchievementMatch(achievements, matchRecord);
    progression = registerProgressionMatch(progression, matchRecord);
    savePlayerProgression(progression);
    persistAchievements();
  }

  // An imported record never becomes an eligible local match after a reload.
  function excludeImportedAchievements(record: MatchRecord): void {
    progression = {
      ...progression,
      registeredMatchIds: progression.registeredMatchIds.filter((id) => id !== record.createdAt),
    };
    savePlayerProgression(progression);
    if (!achievements.registeredMatchIds.includes(record.createdAt)) return;
    achievements = {
      ...achievements,
      registeredMatchIds: achievements.registeredMatchIds.filter((id) => id !== record.createdAt),
    };
    persistAchievements();
  }

  function isHomeScreenActive(): boolean {
    return homeView !== null;
  }
  function leaveHomeScreen(): void {
    operationEpoch++;
    stopHomeDemo();
    homeView = null;
    currentDialog = null;
    dialogError = null;
    replayCursor = null;
    animating = false;
  }

  function showHomeScreen(view: 'main' | 'new' = 'main'): void {
    if (gameMode === 'online' && onlineState.status === 'playing') {
      if (!state.outcome) {
        if (canResign()) void requestOnline({ kind: 'resign', matchId: onlineState.matchId });
        return;
      }
      void requestOnline({ kind: 'finish', matchId: onlineState.matchId }, true);
      return;
    }
    operationEpoch++;
    aiAbortController?.abort();
    aiStrategy.dispose();
    if (matchController?.record.clock && !state.outcome) {
      matchController.pauseClock(Date.now());
      matchRecord = matchController.record;
      persistCurrentMatch();
    }
    if (matchRecord && !activeScenario && replayCursor === null && !state.outcome)
      persistCurrentMatch();
    stopHomeDemo();
    returnToOutcome = false;
    homeView = view;
    currentDialog = null;
    dialogError = null;
    replayCursor = null;
    restoreHistoryReplay = null;
    replayClockWasRunning = false;
    gameMode = null;
    matchConfig = null;
    matchRecord = null;
    matchController = null;
    activeScenario = null;
    tutorial = null;
    selectedId = null;
    pendingAction = null;
    mode = { kind: 'default' };
    lastEvents = [];
    state = createHomeDemoState();
    focusedHex = { q: 0, r: 0 };
    hoveredHex = null;
    animating = false;
    machineThinking = false;
    machineSearch = null;
    scenarioProgress = null;
    scenarioHintsRevealed = 0;
    scenarioAttemptsRecorded = false;
    lastClockPersistSecond = -1;
    homeDemoBusy = false;
    logOpen = false;
    renderer?.resetView();
    renderer?.snapToPlayer(0);
    render();
    startHomeDemo();
  }

  function setReplayCursor(cursor: number): void {
    if (!matchRecord || replayCursor === null) return;
    replayCursor = Math.max(0, Math.min(matchRecord.actions.length, cursor));
    state = replayForDisplay(matchRecord, replayCursor);
    selectedId = null;
    pendingAction = null;
    mode = { kind: 'default' };
    render();
  }

  function openReplay(initialAction?: number): void {
    if (gameMode === 'online' && !state.outcome) {
      showToast(t('La repetición estará disponible al terminar la partida en línea.'));
      return;
    }
    if (!matchRecord || animating || machineThinking) return;
    returnToOutcome = currentDialog?.kind === 'outcome';
    currentDialog = null;
    dialogError = null;
    replayClockWasRunning = matchController?.record.clock?.status === 'running';
    if (replayClockWasRunning && matchController) {
      matchController.pauseClock(Date.now());
      matchRecord = matchController.record;
      persistCurrentMatch();
    }
    logOpen = false;
    replayCursor = 0;
    setReplayCursor(initialAction ?? matchRecord.currentAction);
    recordTelemetry('analysis-opened', { actions: matchRecord.currentAction });
    announce(t('Repetición abierta. El tablero permanece visible.'));
  }

  function openHistoryReplay(record: MatchRecord): void {
    if (animating || restoreHistoryReplay) return;
    try {
      record = parseRecord(serializeRecord(record));
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('No se pudo abrir la repetición.'));
      return;
    }
    syncPlayDuration();
    const previous = {
      state,
      matchRecord,
      matchConfig,
      gameMode,
      homeView,
      activeScenario,
      selectedId,
      pendingAction,
      mode,
      lastEvents,
      tutorial,
    };
    replayClockWasRunning = matchController?.record.clock?.status === 'running';
    if (replayClockWasRunning && matchController) {
      matchController.pauseClock(Date.now());
      previous.matchRecord = matchController.record;
      matchRecord = matchController.record;
      persistCurrentMatch();
    }
    operationEpoch++;
    aiAbortController?.abort();
    machineThinking = false;
    machineSearch = null;
    stopHomeDemo();
    homeDemoBusy = false;
    restoreHistoryReplay = () => {
      ({
        state,
        matchRecord,
        matchConfig,
        gameMode,
        homeView,
        activeScenario,
        selectedId,
        pendingAction,
        mode,
        lastEvents,
        tutorial,
      } = previous);
    };
    homeView = null;
    activeScenario = null;
    tutorial = null;
    matchRecord = record;
    matchConfig = record.config;
    gameMode = record.config.participants[1].kind === 'machine' ? 'machine' : 'local';
    currentDialog = null;
    dialogError = null;
    logOpen = false;
    lastEvents = [];
    replayCursor = 0;
    renderer?.resetView();
    setReplayCursor(0);
    announce(t('Repetición del historial abierta.'));
  }

  function closeReplay(): void {
    if (replayCursor === null) return;
    replayCursor = null;
    const fromHistory = restoreHistoryReplay !== null;
    if (restoreHistoryReplay) {
      restoreHistoryReplay();
      restoreHistoryReplay = null;
      currentDialog = { kind: 'history' };
      renderer?.resetView();
    } else if (matchRecord) {
      state = replayForDisplay(matchRecord);
      if (returnToOutcome && state.outcome) currentDialog = { kind: 'outcome' };
      returnToOutcome = false;
    }
    if (replayClockWasRunning && matchController && !state.outcome) {
      matchController.resumeClock(Date.now());
      matchRecord = matchController.record;
      persistCurrentMatch();
    }
    replayClockWasRunning = false;
    render();
    if (fromHistory) {
      if (isHomeScreenActive()) startHomeDemo();
      else if (isMachineTurn()) void runMachineTurn();
    }
  }

  function revealHint(scenario: ScenarioDefinition): void {
    const reveal = nextScenarioHint(scenario, scenarioHintsRevealed);
    if (!reveal.hint) {
      showToast(t('Ya has revelado todas las pistas de esta misión.'));
      return;
    }
    scenarioHintsRevealed = reveal.revealedCount;
    persistScenarioHints(scenario);
    recordTelemetry('academy-hint', { scenario: scenario.id, revealed: scenarioHintsRevealed });
    announce(t`Pista ${scenarioHintsRevealed} de ${reveal.total}: ${reveal.hint}`);
  }

  function showScenarioSuccess(scenario: ScenarioDefinition): void {
    openDialog({ kind: 'scenario-success', scenario });
  }
  function showScenarioRetry(scenario: ScenarioDefinition, feedback: string): void {
    openDialog({ kind: 'scenario-retry', scenario, feedback });
  }
  function showScenarioBriefing(scenario: ScenarioDefinition): void {
    openDialog({ kind: 'scenario-briefing', scenario });
  }
  function showHandoffDialog(): void {
    openDialog({ kind: 'handoff' });
  }
  function showOutcomeDialog(): void {
    openDialog({ kind: 'outcome' });
  }
  function renderClockDisplay(): void {
    render();
  }

  function tutorialStep() {
    return tutorial ? TUTORIAL_STEPS[tutorial.stepIndex] : undefined;
  }

  function tutorialCue(): { hex: Hex; outlineHexes?: Hex[] } | null {
    const step = tutorialStep();
    if (!step || tutorial?.completed || animating || pendingAction || step.interaction === 'free')
      return null;
    if (step.guided === false) {
      const actor = step.pieceId ? getPiece(state, step.pieceId) : undefined;
      if (
        (step.cue === 'piece' || step.cue === 'piece-then-target') &&
        actor &&
        selectedId !== actor.id
      )
        return { hex: actor.position };
      return step.target &&
        (step.section === 10 || step.cue === 'target' || step.cue === 'piece-then-target')
        ? { hex: step.target, ...(step.outlineHexes ? { outlineHexes: step.outlineHexes } : {}) }
        : null;
    }
    const piece = step.pieceId ? getPiece(state, step.pieceId) : undefined;
    if (piece && selectedId !== piece.id) return { hex: piece.position };
    if (step.mode === 'transform' && (mode.kind !== 'transform' || mode.facing === null))
      return null;
    if (step.mode && (mode.kind !== step.mode || step.mode !== 'transform')) return null;
    if (step.interaction === 'action' && !step.target) return null;
    if (step.target) return { hex: step.target };
    return piece ? { hex: piece.position } : null;
  }

  function tutorialAllowsAction(action: GameAction, draft = false): boolean {
    if (!tutorial) return true;
    if (tutorial.completed) return false;
    const step = tutorialStep();
    if (step?.interaction === 'free') return true;
    const allowed = getTutorialActions(state, tutorial.stepIndex);
    return allowed.some(
      (candidate) =>
        sameAction(candidate, action) ||
        (draft &&
          (step?.id === '5.2' || step?.id === '5.3') &&
          candidate.kind === 'move' &&
          action.kind === 'move' &&
          candidate.pieceId === action.pieceId &&
          equalHex(candidate.to, action.to)),
    );
  }

  function tutorialAllowsPiece(pieceId: string): boolean {
    const step = tutorialStep();
    if (!tutorial || !step) return true;
    if (tutorial.completed) return false;
    if (step.interaction === 'free') return true;
    if (step.interaction === 'next' || step.interaction === 'inspect') {
      const piece = getPiece(state, pieceId);
      return (
        step.section === 10 &&
        Boolean(piece && step.target && equalHex(piece.position, step.target))
      );
    }
    return (
      step.pieceId === pieceId ||
      getTutorialActions(state, tutorial.stepIndex).some((action) => action.pieceId === pieceId)
    );
  }

  function enterTutorialStep(index: number, checkpoint: boolean, preserveDraft = false): void {
    const step = TUTORIAL_STEPS[index];
    if (!step) return;
    tutorial = { stepIndex: index, completed: false };
    if (checkpoint) {
      const entry = createTutorialCheckpoint(index);
      state = entry.state;
      selectedId = entry.selectedId;
      pendingAction = entry.pendingAction;
      mode = { kind: 'default' };
      if (step.id === '10.2' && step.target) {
        const occupancy = occupancyAt(state, step.target);
        mode = {
          kind: 'pieceChoice',
          pieceIds: [occupancy.ground, occupancy.air]
            .filter((piece): piece is Piece => Boolean(piece))
            .map((piece) => piece.id),
        };
      }
      lastEvents = [];
    } else if (!preserveDraft) {
      selectedId = step.selectedId ?? (step.autoSelect ? (step.pieceId ?? null) : null);
      pendingAction = null;
      mode = { kind: 'default' };
    }
    hoveredHex = null;
    focusedHex = tutorialCue()?.hex ??
      step.target ??
      (selectedId ? getPiece(state, selectedId)?.position : null) ?? { q: 0, r: 0 };
    render();
    announce(`${t(step.title)}. ${t(step.instruction)}`);
  }

  function advanceTutorial(preserveDraft = false): void {
    if (!tutorial) return;
    const next = tutorial.stepIndex + 1;
    const step = TUTORIAL_STEPS[next];
    if (!step) return;
    const changesScene = step.id === '10.1' || step.id === '12.1' || step.id === '14.1';
    enterTutorialStep(next, changesScene, preserveDraft);
  }

  function startTutorial(): void {
    // Keep the user's saved match available when leaving this disposable lesson.
    if (matchController?.record.clock && !state.outcome) {
      matchController.pauseClock(Date.now());
      matchRecord = matchController.record;
      persistCurrentMatch();
    }
    leaveHomeScreen();
    aiAbortController?.abort();
    aiStrategy.dispose();
    matchController = null;
    matchRecord = null;
    matchConfig = null;
    activeScenario = null;
    scenarioProgress = null;
    scenarioHintsRevealed = 0;
    machineThinking = false;
    machineSearch = null;
    gameMode = 'academy';
    logOpen = false;
    renderer?.resetView();
    renderer?.snapToPlayer(0);
    enterTutorialStep(0, true);
  }

  function navigateTutorial(delta: 1 | -1): void {
    if (!tutorial || animating) return;
    operationEpoch++;
    const next = nextTutorialStep(tutorial.stepIndex, delta);
    enterTutorialStep(next, true);
  }

  async function executeTutorialAction(action: GameAction): Promise<void> {
    if (!tutorial || !tutorialAllowsAction(action) || animating || disposed) return;
    const epoch = operationEpoch;
    const stepIndex = tutorial.stepIndex;
    const free = tutorialStep()?.interaction === 'free';
    const play = async (order: GameAction): Promise<boolean> => {
      const before = state;
      const result = applyAction(before, order);
      if (!result.ok) return false;
      state = result.state;
      lastEvents = result.events;
      selectedId = null;
      pendingAction = null;
      mode = { kind: 'default' };
      audio.playEvents(result.events, before);
      render();
      await renderer?.playEvents(result.events, before, preferences.reducedMotion);
      return !disposed && operationEpoch === epoch && tutorial?.stepIndex === stepIndex;
    };
    animating = true;
    try {
      if (!(await play(action))) return;
      if (!free) {
        const reply = getTutorialReply(state, stepIndex);
        if (reply) {
          state = { ...state, activePlayer: 1, outcome: null };
          selectedId = reply.pieceId;
          render();
          await delay(preferences.reducedMotion ? 0 : 650);
          if (disposed || operationEpoch !== epoch || !tutorial) return;
          pendingAction = reply;
          render();
          await delay(preferences.reducedMotion ? 0 : 350);
          if (disposed || operationEpoch !== epoch || !tutorial) return;
          if (!(await play(reply))) return;
        }
      }
      if (disposed || operationEpoch !== epoch || !tutorial) return;
      if (free && state.outcome?.type === 'win' && state.outcome.winner === 0) {
        tutorial = { ...tutorial, completed: true };
        acceptProgression(recordLearning(progression, 'tutorial', new Date().toISOString()));
        announce(t('Tutorial completado. Has destruido la fortaleza enemiga.'));
      } else {
        // Scripted lessons have no opposing turns, clocks, repetitions or draws.
        state = {
          ...state,
          activePlayer: 0,
          outcome: null,
          positionCounts: {},
          noProgressPlyCount: 0,
        };
        if (!free) advanceTutorial();
        else announce(t('Turno de Cian. Continúa practicando.'));
      }
    } finally {
      if (!disposed && operationEpoch === epoch) {
        animating = false;
        render();
      }
    }
  }

  function handleCell(hex: Hex): void {
    if (currentDialog?.kind === 'first-turn') return;
    if (animating || replayCursor !== null) return;
    const step = tutorialStep();
    if (tutorial?.completed || (step?.interaction === 'next' && step.id !== '10.2')) return;
    if (step?.id === '10.2') {
      if (!step.target || !equalHex(hex, step.target)) return;
      const occupancy = occupancyAt(state, hex);
      selectedId = null;
      pendingAction = null;
      mode = {
        kind: 'pieceChoice',
        pieceIds: [occupancy.ground, occupancy.air]
          .filter((piece): piece is Piece => Boolean(piece))
          .map((piece) => piece.id),
      };
      focusedHex = hex;
      render();
      return;
    }
    // The engine truncates a drone's path at the first interception. The lesson
    // asks for the intended destination beyond it, then demonstrates that stop.
    if (tutorial && step?.id === '12.3' && step.target && equalHex(hex, step.target)) {
      const interceptedMove = getTutorialActions(state, tutorial.stepIndex)[0];
      if (interceptedMove) {
        if (pendingAction && sameAction(pendingAction, interceptedMove)) void commitPending();
        else setPending(interceptedMove);
      }
      return;
    }
    if (step?.interaction === 'inspect') {
      if (!step.target || !equalHex(hex, step.target)) return;
      const occupancy = occupancyAt(state, hex);
      mode = {
        kind: 'pieceChoice',
        pieceIds: [occupancy.ground, occupancy.air]
          .filter((piece): piece is Piece => Boolean(piece))
          .map((piece) => piece.id),
      };
      focusedHex = hex;
      advanceTutorial(true);
      return;
    }
    focusedHex = hex;
    const selected = selectedId ? getPiece(state, selectedId) : undefined;
    if (selected && equalHex(selected.position, hex)) {
      clearSelection();
      return;
    }
    if (pendingAction) {
      const destination = actionDestination(state, pendingAction);
      if (destination && equalHex(destination, hex)) {
        void commitPending();
        return;
      }
    }
    if (
      !state.outcome &&
      !isMachineTurn() &&
      !isOnlineTurnUnavailable() &&
      selected?.owner === state.activePlayer
    ) {
      const candidates = actionsAtHex(state, visibleActions, hex);
      // Preserve the normal maneuver choice; prepareAction still rejects overflight.
      const matching =
        step?.id === '9.4' && candidates.some((action) => tutorialAllowsAction(action))
          ? candidates
          : candidates.filter((action) => tutorialAllowsAction(action, true));
      if (matching.length === 1) {
        setPending(matching[0]);
        return;
      }
      if (matching.length > 1) {
        mode = { kind: 'actionChoice', actions: matching };
        pendingAction = null;
        render();
        announce(t('Hay varias maniobras en esa casilla. Elige la orden en el panel.'));
        return;
      }
    }

    const occupancy = occupancyAt(state, hex);
    const pieces = [occupancy.ground, occupancy.air].filter((piece): piece is Piece =>
      Boolean(piece),
    );
    if (tutorial && !pieces.some((piece) => tutorialAllowsPiece(piece.id))) return;
    if (pieces.length === 0) {
      if (selected) clearSelection();
      else render();
    } else if (pieces.length === 1) {
      selectPiece(pieces[0].id);
    } else {
      selectedId = null;
      mode = { kind: 'pieceChoice', pieceIds: pieces.map((piece) => piece.id) };
      pendingAction = null;
      render();
      announce(t('Casilla apilada. Elige unidad de aire o suelo.'));
    }
  }

  function selectPiece(pieceId: string): void {
    if (currentDialog?.kind === 'first-turn') return;
    if (replayCursor !== null || animating) return;
    if (!tutorialAllowsPiece(pieceId)) return;
    const piece = getPiece(state, pieceId);
    if (!piece) return;
    selectedId = pieceId;
    focusedHex = { ...piece.position };
    pendingAction = null;
    mode = { kind: 'default' };
    audio.playSelect();
    if (tutorialStep()?.interaction === 'select' && tutorialStep()?.pieceId === pieceId) {
      advanceTutorial();
      return;
    }
    render();
    announce(
      `${pieceAccessibleLabel(state, piece, viewPlayer(), t)}. ${piece.owner === state.activePlayer ? t('Unidad lista.') : t('Unidad rival.')}`,
    );
  }

  function clearSelection(): void {
    if (tutorialStep()?.interaction === 'prepare' || tutorialStep()?.interaction === 'next') return;
    selectedId = null;
    pendingAction = null;
    mode = { kind: 'default' };
    render();
  }

  function cancelDraft(): void {
    if (tutorial && animating) return;
    if (pendingAction) {
      recordTelemetry('action-cancelled', {
        kind: pendingAction.kind,
        ply: state.ply,
        mode: gameMode ?? 'none',
      });
    }
    pendingAction = null;
    mode = { kind: 'default' };
    render();
    announce(t('Orden cancelada.'));
  }

  function setPending(action: GameAction): void {
    if (isOnlineTurnUnavailable()) return;
    if (animating || state.outcome || isMachineTurn() || replayCursor !== null) return;
    if (
      tutorial &&
      (animating || selectedId !== action.pieceId || !tutorialAllowsAction(action, true))
    )
      return;
    pendingAction = action;
    if (tutorialStep()?.interaction === 'prepare') {
      advanceTutorial(true);
      return;
    }
    recordTelemetry('action-prepared', {
      kind: action.kind,
      ply: state.ply,
      mode: gameMode ?? 'none',
    });
    if (mode.kind === 'actionChoice') mode = { kind: 'default' };
    render();
    const requiresConfirmation = shouldConfirmAction(action);
    announce(
      `${gameText(describeAction(state, action))}.${requiresConfirmation ? t(' Pulsa confirmar para ejecutar.') : t(' Ejecutando orden.')}`,
    );
    if (!requiresConfirmation) void executeTurn(action);
  }

  function shouldConfirmAction(action: GameAction): boolean {
    if (tutorial) return true;
    if (wouldLoseByOrientation(action)) return true;
    if (preferences.confirmation === 'always') return true;
    if (action.kind === 'move' && getPiece(state, action.pieceId)?.type === 'medium') return true;
    if (preferences.confirmation === 'quick') return action.kind === 'transform';
    const preview = applyAction(state, action);
    if (!preview.ok) return true;
    const enemy = state.activePlayer === 0 ? 1 : 0;
    const oldEnemy = state.pieces.filter((piece) => piece.owner === enemy).length;
    const newEnemy = preview.state.pieces.filter((piece) => piece.owner === enemy).length;
    return (
      newEnemy < oldEnemy ||
      preview.events.some(
        (event) => event.type === 'fortressDamage' || event.type === 'intercept',
      ) ||
      action.kind === 'transform'
    );
  }

  async function commitPending(): Promise<void> {
    if (
      !pendingAction ||
      animating ||
      isMachineTurn() ||
      isOnlineTurnUnavailable() ||
      replayCursor !== null
    )
      return;
    if (wouldLoseByOrientation(pendingAction)) {
      if (currentDialog?.kind !== 'orientation-loss') {
        openDialog({ kind: 'orientation-loss' });
        return;
      }
      currentDialog = null;
    }
    await executeTurn(pendingAction);
  }

  function wouldLoseByOrientation(action: GameAction): boolean {
    if (tutorial || activeScenario) return false;
    if (action.kind !== 'rotate' && action.kind !== 'orient') return false;
    const preview = applyAction(
      state,
      action,
      matchConfig ? resolutionRulesForConfig(matchConfig) : undefined,
    );
    return preview.ok && preview.state.outcome?.reason === 'orientation';
  }

  async function executeTurn(action: GameAction, automatic = false): Promise<void> {
    if (currentDialog?.kind === 'first-turn') return;
    if (disposed || animating || state.outcome || isHomeScreenActive()) return;
    if (gameMode === 'online') {
      if (onlineState.status === 'playing' && !isOnlineTurnUnavailable())
        await requestOnline({
          kind: 'action',
          matchId: onlineState.matchId,
          revision: onlineState.revision,
          action,
        });
      return;
    }
    if (tutorial) {
      await executeTutorialAction(action);
      return;
    }
    const epoch = operationEpoch;
    const controller = matchController;
    const committedAt = Date.now();
    if (matchController?.record.clock && !state.outcome) {
      matchController.tickClock(committedAt);
      matchRecord = matchController.record;
      state = matchController.store.getState().game;
      if (state.outcome) {
        persistCurrentMatch();
        render();
        presentOutcome();
        return;
      }
      if (matchRecord.clock?.status === 'turn-expired' && !automatic) {
        persistCurrentMatch();
        void runMachineTurn();
        return;
      }
    }
    const before = state;
    const result = matchController ? matchController.commit(action) : applyAction(state, action);
    if (!result.ok) {
      audio.playInvalid();
      showToast(result.error ?? t('Orden rechazada.'));
      return;
    }

    if (currentDialog?.kind === 'blockade' || currentDialog?.kind === 'draw-offer')
      currentDialog = null;
    state = result.state;
    scenarioProgress = activeScenario
      ? evaluateScenarioProgress(activeScenario, before, state, action)
      : null;
    if (activeScenario) state = { ...state, outcome: null };
    if (matchController) {
      if (matchController.record.clock) {
        matchController.pauseClock(committedAt);
        matchController.switchClock(state.activePlayer, committedAt, true);
      }
      matchRecord = matchController.record;
    } else if (matchRecord) matchRecord = appendAction(matchRecord, action);
    persistCurrentMatch();
    recordTelemetry('action-committed', {
      kind: action.kind,
      ply: state.ply,
      mode: gameMode ?? 'none',
      events: result.events.length,
    });
    lastEvents = activeScenario
      ? result.events.filter((event) => event.type !== 'draw' && event.type !== 'victory')
      : result.events;
    selectedId = null;
    pendingAction = null;
    mode = { kind: 'default' };
    animating = true;
    if (matchRecord && !activeScenario && replayCursor === null) {
      acceptProgression(
        evaluateProgressionMatch(progression, matchRecord, {
          source: 'live',
          at: new Date().toISOString(),
        }),
      );
      acceptAchievements(
        evaluateActionAchievements(achievements, matchRecord, before, result.events, {
          source: 'live',
          at: new Date().toISOString(),
        }),
      );
    }
    audio.playEvents(result.events, before);
    render();
    try {
      await renderer?.playEvents(result.events, before, preferences.reducedMotion);
      if (
        disposed ||
        epoch !== operationEpoch ||
        controller !== matchController ||
        isHomeScreenActive()
      )
        return;
      if (!state.outcome && !preferences.fixedBoard)
        await renderer?.rotateToPlayer(viewPlayer(), preferences.reducedMotion);
    } finally {
      if (!disposed && epoch === operationEpoch) {
        animating = false;
        render();
      }
    }

    if (disposed || epoch !== operationEpoch) return;

    if (activeScenario && scenarioProgress?.status === 'success') {
      recordActiveScenarioAttempt(true);
      showScenarioSuccess(activeScenario);
    } else if (activeScenario && scenarioProgress?.status === 'failure') {
      recordActiveScenarioAttempt(false);
      showScenarioRetry(activeScenario, scenarioProgress.feedback);
    } else if (activeScenario) {
      announce(scenarioProgress?.feedback ?? gameText(scenarioLessonAt(activeScenario, state.ply)));
      if (scenarioProgress?.feedback) showToast(scenarioProgress.feedback);
      startActiveTurnClock();
      if (isMachineTurn()) void runMachineTurn();
    } else if (state.outcome) {
      presentOutcome();
    } else {
      audio.playTurn();
      const passedPlayer = result.events.find((event) => event.type === 'pass')?.owner;
      if (passedPlayer !== undefined) {
        const message = t`${t(PLAYER_NAMES[passedPlayer])} no tiene acciones legales y pasa. Turno de ${t(PLAYER_NAMES[state.activePlayer])}.`;
        showToast(message);
        announce(message);
      } else announce(t`Turno de ${t(PLAYER_NAMES[state.activePlayer])}.`);
      if (gameMode === 'local' && preferences.handoffScreen) showHandoffDialog();
      else {
        startActiveTurnClock();
        if (isMachineTurn()) void runMachineTurn();
      }
    }
  }

  async function runMachineTurn(): Promise<void> {
    if (
      disposed ||
      currentDialog?.kind === 'first-turn' ||
      !isMachineTurn() ||
      state.outcome ||
      animating ||
      machineThinking ||
      replayCursor !== null ||
      isHomeScreenActive()
    )
      return;
    const epoch = operationEpoch;
    const controller = matchController;
    const expiredTurn = matchRecord?.clock?.status === 'turn-expired';
    aiAbortController?.abort();
    aiAbortController = new AbortController();
    const searchSignal = aiAbortController.signal;
    machineThinking = true;
    machineSearch = null;
    selectedId = null;
    pendingAction = null;
    mode = { kind: 'default' };
    render();
    if (expiredTurn) {
      const count = matchRecord?.clock?.turnTimeouts?.[state.activePlayer] ?? 0;
      const message = t`${t(PLAYER_NAMES[state.activePlayer])} ha agotado el tiempo de turno (${count}/${TURN_TIMEOUT_LIMIT}). La IA juega este turno.`;
      announce(message);
      showToast(message);
    } else announce(t('Turno de la máquina. Pensando jugada.'));
    await delay(preferences.reducedMotion ? 60 : 220);
    if (
      disposed ||
      epoch !== operationEpoch ||
      searchSignal.aborted ||
      controller !== matchController ||
      isHomeScreenActive()
    )
      return;
    if (!isMachineTurn() || state.outcome) {
      machineThinking = false;
      render();
      return;
    }
    const participant = matchConfig?.participants[state.activePlayer];
    const difficulty = participant?.difficulty ?? 'recruit';
    let action: GameAction | null = null;
    try {
      if (matchConfig) {
        action = await aiStrategy.chooseAction(state, matchConfig, {
          maxMs: expiredTurn ? difficultyBudget('recruit') : difficultyBudget(difficulty),
          signal: searchSignal,
          onFallback: (message) => {
            if (!disposed && epoch === operationEpoch && !searchSignal.aborted) showToast(message);
          },
          onProgress: (metadata) => {
            if (
              disposed ||
              epoch !== operationEpoch ||
              searchSignal.aborted ||
              controller !== matchController
            )
              return;
            machineSearch = { ...metadata };
            render();
          },
        });
      }
    } catch {
      // An expired turn still needs a legal move if the search cannot finish.
      action = null;
    }
    if (
      disposed ||
      epoch !== operationEpoch ||
      searchSignal.aborted ||
      controller !== matchController ||
      isHomeScreenActive()
    )
      return;
    machineThinking = false;
    machineSearch = null;
    if (state.outcome) {
      render();
      return;
    }
    if (matchRecord?.clock?.status === 'turn-expired') {
      const legalActions = getAllLegalActions(state);
      action =
        legalActions.find((candidate) => action !== null && sameAction(candidate, action)) ??
        legalActions[0] ??
        null;
    }
    if (!action) {
      render();
      return;
    }
    await executeTurn(action, true);
  }

  function isMachineTurn(): boolean {
    if (gameMode === 'online') return false;
    if (tutorial) return false;
    if (!state.outcome && matchRecord?.clock?.status === 'turn-expired') return true;
    if (gameMode === 'academy' && activeScenario) {
      return state.activePlayer !== activeScenario.controlledPlayer;
    }
    return (
      gameMode === 'machine' && matchConfig?.participants[state.activePlayer].kind === 'machine'
    );
  }

  function persistCurrentMatch(): void {
    if (gameMode === 'online') return;
    syncPlayDuration();
    if (!matchRecord) return;
    try {
      if (!saveActiveMatch(matchRecord))
        showToast(t('No se pudo guardar la partida en este navegador.'));
    } catch {
      showToast(t('No se pudo guardar la partida en este navegador.'));
    }
  }

  function startActiveTurnClock(): void {
    if (gameMode === 'online') return;
    if (currentDialog?.kind === 'first-turn') return;
    if (
      !matchController?.record.clock ||
      state.outcome ||
      replayCursor !== null ||
      isHomeScreenActive()
    )
      return;
    const now = Date.now();
    matchController.switchClock(state.activePlayer, now);
    matchController.resumeClock(now);
    matchRecord = matchController.record;
    state = matchController.store.getState().game;
    persistCurrentMatch();
    renderClockDisplay();
  }

  function tickActiveClock(): void {
    if (gameMode === 'online') {
      if (state.outcome || replayCursor !== null || document.visibilityState === 'hidden') return;
      const clock = displayMatchRecord()?.clock;
      const second = clock ? Math.ceil(activeClockRemainingMs(clock) / 1_000) : -1;
      const responseSecond = onlineSecondsRemaining();
      if (second !== onlineDisplaySecond || responseSecond !== onlineResponseSecond) {
        onlineDisplaySecond = second;
        onlineResponseSecond = responseSecond;
        renderClockDisplay();
      }
      return;
    }
    if (
      !matchController?.record.clock ||
      isHomeScreenActive() ||
      state.outcome ||
      replayCursor !== null
    )
      return;
    const clock = matchController.tickClock(Date.now());
    if (!clock) return;
    matchRecord = matchController.record;
    state = matchController.store.getState().game;
    const currentSecond = Math.ceil(activeClockRemainingMs(clock) / 1_000);
    if (currentSecond !== lastClockPersistSecond || state.outcome) {
      lastClockPersistSecond = currentSecond;
      persistCurrentMatch();
    }
    renderClockDisplay();
    if (state.outcome) {
      render();
      presentOutcome();
    } else if (clock.status === 'turn-expired') {
      void runMachineTurn();
    }
  }

  function presentOutcome(): void {
    if (!state.outcome || !matchRecord) return;
    const key = `${matchRecord.createdAt}:${state.outcome.type}:${state.outcome.reason}`;
    if (outcomePresentedFor === key) return;
    if (gameMode !== 'online' && matchController?.record.clock) {
      matchController.pauseClock(Date.now());
      matchRecord = matchController.record;
    }
    persistCurrentMatch();
    const completedAt = new Date().toISOString();
    if (!activeScenario && replayCursor === null) {
      acceptProgression(
        evaluateProgressionMatch(progression, matchRecord, {
          source: 'live',
          at: completedAt,
          onlinePlayer: onlineState.status === 'playing' ? onlineState.player : undefined,
        }),
      );
      if (onlineState.status === 'playing') {
        let before = matchRecord.initialState;
        for (const action of matchRecord.actions) {
          const result = applyAction(before, action, resolutionRulesForConfig(matchRecord.config));
          if (!result.ok) break;
          acceptAchievements(
            evaluateActionAchievements(achievements, matchRecord, before, result.events, {
              source: 'live',
              at: completedAt,
              onlinePlayer: onlineState.player,
            }),
          );
          before = result.state;
        }
      }
      acceptAchievements(
        evaluateMatchAchievements(achievements, matchRecord, {
          source: 'live',
          at: completedAt,
          onlinePlayer: onlineState.status === 'playing' ? onlineState.player : undefined,
        }),
      );
    }
    appendMatchHistory({
      id: matchRecord.createdAt,
      definitionId: matchRecord.config.definitionId,
      participants: [
        matchRecord.config.participants[0].name,
        matchRecord.config.participants[1].name,
      ],
      outcome: state.outcome,
      plies: matchRecord.currentAction,
      durationSeconds: matchDurationSeconds(matchRecord),
      completedAt,
      record: matchRecord,
    });
    if (gameMode !== 'online') clearActiveMatch();
    recordTelemetry('match-finished', {
      mode: gameMode ?? 'none',
      plies: matchRecord.currentAction,
      result: `${state.outcome.type}:${state.outcome.reason}`,
    });
    outcomePresentedFor = key;
    if (!preferences.reducedMotion) {
      navigator.vibrate?.([60, 40, 120]);
    }
    announce(
      gameText(
        outcomeText(
          state.outcome,
          state.outcome.type === 'win'
            ? playerName(participantName(matchConfig?.participants[state.outcome.winner]))
            : undefined,
        ),
      ),
    );
    showOutcomeDialog();
  }

  function recordActiveScenarioAttempt(completed: boolean): void {
    if (!activeScenario || scenarioAttemptsRecorded) return;
    const elapsed = Math.max(0, state.ply - activeScenario.initialState.ply);
    const academyRecord = recordScenarioAttempt(activeScenario.id, {
      completed,
      plies: elapsed,
      hintsUsed: scenarioHintsRevealed,
      parPlies: activeScenario.maxPlies,
    });
    recordTelemetry('academy-finished', {
      scenario: activeScenario.id,
      completed,
      plies: elapsed,
      hints: scenarioHintsRevealed,
    });
    clearActiveMatch();
    scenarioAttemptsRecorded = true;
    if (completed) syncAcademyAchievements(academyRecord);
  }

  function currentFiringRange(): Hex[] {
    const selected = selectedId ? getPiece(state, selectedId) : undefined;
    if (!selected) return [];
    if (selected.owner !== state.activePlayer) return getFiringRangeCells(state, selected.id);
    return getFiringRangeCells(state, selected.id, firingRangePreview(selected));
  }

  function firingRangePreview(
    piece: Piece,
  ): { position?: Hex; cannon?: Direction; facing?: Direction } | undefined {
    const action = pendingAction;
    if (!action || action.pieceId !== piece.id) return undefined;
    if (action.kind === 'orient') return { cannon: action.cannon };
    if (action.kind === 'move') {
      return {
        position: action.to,
        cannon: piece.type === 'medium' ? (action.cannon ?? piece.cannon) : undefined,
        facing:
          piece.type === 'airplane'
            ? (directionBetween(piece.position, action.to) ?? piece.facing)
            : undefined,
      };
    }
    return undefined;
  }

  function filterVisibleActions(actions: GameAction[], selected?: Piece): GameAction[] {
    if (mode.kind === 'actionChoice') return mode.actions;
    if (mode.kind === 'pieceChoice' || mode.kind === 'rotate' || mode.kind === 'orient') return [];
    if (mode.kind === 'transform') {
      if (mode.facing === null) return [];
      const facing = mode.facing;
      return actions.filter(
        (action) =>
          action.kind === 'transform' &&
          action.facing === facing &&
          (Boolean(action.to) || Boolean(action.attackAboveId)),
      );
    }
    return actions.filter((action) => {
      if (action.kind === 'rotate' || action.kind === 'orient' || action.kind === 'transform')
        return false;
      if (selected?.type === 'medium' && action.kind === 'move') {
        return action.cannon === selected.cannon;
      }
      return true;
    });
  }

  function fortressMaximumHp(player: 0 | 1): 1 | 2 | 3 {
    const configured = matchConfig?.setup.find(
      ({ piece }) => piece.type === 'fortress' && piece.owner === player,
    )?.piece;
    return configured?.type === 'fortress' ? configured.hp : 2;
  }

  function viewPlayer(): 0 | 1 {
    if (gameMode === 'online' && onlineState.status === 'playing') return onlineState.player;
    if (tutorial) return 0;
    if (gameMode === 'academy' && activeScenario) return activeScenario.controlledPlayer;
    if (gameMode === 'machine') {
      const human = matchConfig?.participants.findIndex(
        (participant) => participant.kind === 'human',
      );
      return human === 1 ? 1 : 0;
    }
    return preferences.fixedBoard ? 0 : state.activePlayer;
  }

  function isLocalMatch(): boolean {
    return (
      gameMode === 'local' &&
      !activeScenario &&
      Boolean(matchConfig?.participants.every((participant) => participant.kind === 'human'))
    );
  }

  function announceCell(hex: Hex): void {
    const inspected = selectedId ? getPiece(state, selectedId) : undefined;
    const actionLabel =
      inspected?.owner !== state.activePlayer ? t('Amenazas potenciales') : t('Acciones legales');
    const occupancy = occupancyAt(state, hex);
    const pieces = [occupancy.ground, occupancy.air].filter((piece): piece is Piece =>
      Boolean(piece),
    );
    const legal = [
      ...new Set(
        actionsAtHex(state, visibleActions, hex).map((action) =>
          gameText(describeAction(state, action)),
        ),
      ),
    ];
    const inFiringRange = currentFiringRange().some((cell) => equalHex(cell, hex));
    announce(
      `${
        pieces.length
          ? pieces.map((piece) => pieceAccessibleLabel(state, piece, viewPlayer(), t)).join('. ')
          : t`Casilla ${hex.q}, ${hex.r}, vacía.`
      }${inFiringRange ? t(' Alcance potencial de disparo.') : ''}${legal.length ? ` ${actionLabel}: ${legal.join('; ')}.` : ''}`,
    );
  }

  function startHomeDemo(): void {
    stopHomeDemo();
    homeDemoTimer = later(() => void runHomeDemoTurn(), 850);
  }

  function stopHomeDemo(): void {
    if (homeDemoTimer !== null) {
      clearTimeout(homeDemoTimer);
      timers.delete(homeDemoTimer);
    }
    homeDemoTimer = null;
  }

  async function runHomeDemoTurn(): Promise<void> {
    homeDemoTimer = null;
    if (disposed || !isHomeScreenActive() || homeDemoBusy) return;
    const epoch = operationEpoch;
    if (Boolean(currentDialog) || document.visibilityState === 'hidden') {
      homeDemoTimer = later(() => void runHomeDemoTurn(), 700);
      return;
    }
    if (state.outcome || state.ply >= 46) {
      state = createHomeDemoState();
      lastEvents = [];
      renderer?.snapToPlayer(0);
      render();
    }
    const action = chooseMachineAction(state);
    if (!action) {
      state = createHomeDemoState();
      render();
      homeDemoTimer = later(() => void runHomeDemoTurn(), 900);
      return;
    }
    const before = state;
    const result = applyAction(state, action);
    if (!result.ok) {
      homeDemoTimer = later(() => void runHomeDemoTurn(), 900);
      return;
    }
    state = result.state;
    lastEvents = result.events;
    homeDemoBusy = true;
    render();
    try {
      await renderer?.playEvents(result.events, before, preferences.reducedMotion);
    } finally {
      if (epoch === operationEpoch) homeDemoBusy = false;
    }
    if (!disposed && epoch === operationEpoch && isHomeScreenActive())
      homeDemoTimer = later(() => void runHomeDemoTurn(), 1_050);
  }

  function persistScenarioHints(scenario: ScenarioDefinition): void {
    if (!matchRecord) return;
    const updated = setAcademySession(matchRecord, {
      scenarioId: scenario.id,
      hintsRevealed: scenarioHintsRevealed,
    });
    matchRecord = updated;
    if (matchController) matchController.record = updated;
    persistCurrentMatch();
  }

  async function acceptBlockade(): Promise<void> {
    if (gameMode === 'online') {
      await respondToDraw(true);
      return;
    }
    if (
      disposed ||
      !matchController ||
      state.outcome ||
      animating ||
      machineThinking ||
      replayCursor !== null
    )
      return;
    const epoch = operationEpoch;
    const before = state;
    const result = declareBlockade(state);
    if (!result.ok) return;
    if (currentDialog?.kind === 'blockade') currentDialog = null;
    if (matchController && result.state.outcome) {
      if (matchController.record.clock) matchController.pauseClock(Date.now());
      if (!matchController.store.getState().game.outcome)
        matchController.conclude(result.state.outcome);
      matchRecord = matchController.record;
      state = matchController.store.getState().game;
      persistCurrentMatch();
    } else {
      state = result.state;
    }
    lastEvents = result.events;
    selectedId = null;
    pendingAction = null;
    mode = { kind: 'default' };
    animating = true;
    audio.playEvents(result.events, before);
    render();
    try {
      await renderer?.playEvents(result.events, before, preferences.reducedMotion);
    } finally {
      if (!disposed && epoch === operationEpoch) {
        animating = false;
        render();
      }
    }
    if (!disposed && epoch === operationEpoch) presentOutcome();
  }

  function resetGame(preserveConfiguredSeed = false): void {
    returnToOutcome = false;
    tutorial = null;
    operationEpoch++;
    currentDialog = null;
    dialogError = null;
    replayCursor = null;
    restoreHistoryReplay = null;
    replayClockWasRunning = false;
    animating = false;
    if (isHomeScreenActive()) leaveHomeScreen();
    aiAbortController?.abort();
    activeScenario = null;
    matchConfig ??= createClassicConfig({
      mode: gameMode === 'machine' ? 'machine' : 'local',
      confirmation: preferences.confirmation,
      contextualHints: preferences.contextualHints,
      fixedBoard: preferences.fixedBoard,
      handoffScreen: preferences.handoffScreen,
    });
    const participants: MatchConfig['participants'] = [
      { ...matchConfig.participants[0] },
      { ...matchConfig.participants[1] },
    ];
    for (const participant of participants) {
      if (
        participant.kind === 'machine' &&
        (!preserveConfiguredSeed || participant.seed === undefined)
      ) {
        participant.seed = createMatchSeed();
      }
    }
    // New matches store their seed once; rematches draw again. Loading a record
    // preserves its seed. Matching state, seed and completed search depth reproduce
    // the choice; a time limit can change the depth completed on different devices.
    matchConfig = { ...matchConfig, participants };
    const openingPlayer = matchConfig.options.openingDraw ? ((createMatchSeed() % 2) as 0 | 1) : 0;
    matchRecord = createMatchRecord(
      matchConfig,
      createGameState(
        matchConfig.setup.map(({ piece }) => structuredClone(piece)),
        openingPlayer,
      ),
    );
    if (matchConfig.options.openingDraw)
      currentDialog = { kind: 'first-turn', player: openingPlayer };
    registerCurrentAchievementMatch();
    matchController = new MatchController(matchRecord);
    if (matchRecord.clock && !matchConfig.options.openingDraw)
      matchController.resumeClock(Date.now());
    matchRecord = matchController.record;
    state = matchController.store.getState().game;
    clearActiveMatch();
    saveActiveMatch(matchRecord);
    selectedId = null;
    pendingAction = null;
    mode = { kind: 'default' };
    lastEvents = [];
    focusedHex = { q: 0, r: 0 };
    renderer?.resetView();
    renderer?.snapToPlayer(viewPlayer());
    machineThinking = false;
    machineSearch = null;
    scenarioProgress = null;
    scenarioHintsRevealed = 0;
    scenarioAttemptsRecorded = false;
    outcomePresentedFor = '';
    lastClockPersistSecond = -1;
    render();
    announce(
      matchConfig.options.openingDraw
        ? t('Sorteando el primer turno.')
        : t('Nueva partida. Turno de ') +
            participantLabel(
              matchConfig.participants[state.activePlayer],
              t(PLAYER_NAMES[state.activePlayer]),
              t,
            ) +
            '.',
    );
  }

  function startScenario(scenario: ScenarioDefinition): void {
    tutorial = null;
    operationEpoch++;
    currentDialog = null;
    dialogError = null;
    replayCursor = null;
    restoreHistoryReplay = null;
    replayClockWasRunning = false;
    animating = false;
    machineThinking = false;
    if (isHomeScreenActive()) leaveHomeScreen();
    aiAbortController?.abort();
    activeScenario = scenario;
    gameMode = 'academy';
    matchConfig = createClassicConfig({
      mode: 'machine',
      difficulty: scenario.difficulty === 3 ? 'commander' : 'tactical',
      personality: scenario.objective.kind === 'survive' ? 'aggressive' : 'balanced',
      seed: createMatchSeed(),
      confirmation: preferences.confirmation,
      contextualHints: true,
      fixedBoard: true,
      handoffScreen: false,
      noProgressPlyLimit: null,
    });
    if (scenario.controlledPlayer === 1) {
      matchConfig = {
        ...matchConfig,
        participants: [
          { ...matchConfig.participants[1], name: 'Mando automático Cian' },
          { kind: 'human', name: 'Comando Ámbar' },
        ],
      };
    }
    matchConfig = {
      ...matchConfig,
      definitionId: `scenario:${scenario.id}`,
      setup: scenario.initialState.pieces.map((piece) => ({ id: piece.id, piece })),
      options: {
        ...matchConfig.options,
        orientationOnlyTurnLimit: null,
        allowUndo: true,
        clockSeconds: null,
        turnClockSeconds: null,
      },
    };
    matchRecord = setAcademySession(createMatchRecord(matchConfig, scenario.initialState), {
      scenarioId: scenario.id,
      hintsRevealed: 0,
    });
    matchController = new MatchController(matchRecord);
    state = replayRecord(matchRecord);
    persistCurrentMatch();
    selectedId = null;
    pendingAction = null;
    mode = { kind: 'default' };
    lastEvents = [];
    scenarioProgress = {
      status: 'in-progress',
      elapsedPlies: 0,
      remainingPlies: scenario.maxPlies ?? null,
      feedback: gameText(scenarioLessonAt(scenario, 0)),
    };
    scenarioHintsRevealed = 0;
    scenarioAttemptsRecorded = false;
    machineSearch = null;
    outcomePresentedFor = '';
    focusedHex = { q: 0, r: 0 };
    renderer?.resetView();
    renderer?.snapToPlayer(scenario.controlledPlayer);
    recordTelemetry('match-start', {
      mode: 'academy',
      scenario: scenario.id,
      difficulty: scenario.difficulty ?? 1,
    });
    render();
    announce(`${t(scenario.title)}. ${t(scenario.summary)}`);
    showScenarioBriefing(scenario);
  }

  function loadRecordIntoMatch(record: MatchRecord): void {
    // Pending legacy saves may still opt into repetition draws. Retire that rule
    // when resuming play, while keeping completed recordings reproducible.
    if (
      record.config.victory.repetition > 0 &&
      !replayRecord(record, record.actions.length).outcome
    ) {
      record = {
        ...record,
        config: { ...record.config, victory: { ...record.config.victory, repetition: 0 } },
      };
    }
    returnToOutcome = false;
    tutorial = null;
    operationEpoch++;
    currentDialog = null;
    dialogError = null;
    replayCursor = null;
    restoreHistoryReplay = null;
    replayClockWasRunning = false;
    animating = false;
    if (isHomeScreenActive()) leaveHomeScreen();
    aiAbortController?.abort();
    machineThinking = false;
    const scenarioId = record.config.definitionId.startsWith('scenario:')
      ? record.config.definitionId.slice('scenario:'.length)
      : '';
    const dailyDate = scenarioId.startsWith('daily:') ? scenarioId.split(':')[1] : '';
    const restoredDaily = dailyDate ? dailyScenarioForDate(dailyDate) : null;
    const customId = scenarioId.startsWith('custom:') ? scenarioId.slice('custom:'.length) : '';
    const customScenario = customId
      ? loadScenarioCatalog().find((candidate) => candidate.id === customId)
      : undefined;
    const restoredCustom = customScenario ? customScenarioDefinition(customScenario) : null;
    activeScenario = scenarioId
      ? (scenarioById(scenarioId) ??
        (restoredDaily?.id === scenarioId ? restoredDaily : null) ??
        (restoredCustom?.id === scenarioId ? restoredCustom : null))
      : null;
    // Older local saves disabled undo by default. Enable the new local controls
    // without changing their actions or their portable record version.
    if (
      !scenarioId &&
      record.config.participants.every((participant) => participant.kind === 'human')
    ) {
      record = {
        ...record,
        config: { ...record.config, options: { ...record.config.options, allowUndo: true } },
      };
    }
    // A portable snapshot records time already consumed, not time spent with
    // the app closed or the file in transit. Resume both limits from that point.
    if (record.clock?.status === 'running') {
      record = { ...record, clock: { ...record.clock, status: 'paused', lastTickAt: null } };
    }
    matchRecord = record;
    matchController = new MatchController(record);
    matchConfig = record.config;
    gameMode = activeScenario
      ? 'academy'
      : record.config.participants[1].kind === 'machine'
        ? 'machine'
        : 'local';
    state = replayForDisplay(record);
    selectedId = null;
    pendingAction = null;
    mode = { kind: 'default' };
    lastEvents = [];
    scenarioHintsRevealed =
      activeScenario && record.academySession?.scenarioId === activeScenario.id
        ? record.academySession.hintsRevealed
        : 0;
    scenarioAttemptsRecorded = false;
    const restoredScenarioPlies = activeScenario
      ? Math.max(0, state.ply - activeScenario.initialState.ply)
      : 0;
    scenarioProgress = activeScenario
      ? {
          status: 'in-progress',
          elapsedPlies: restoredScenarioPlies,
          remainingPlies:
            activeScenario.maxPlies === undefined
              ? null
              : Math.max(0, activeScenario.maxPlies - restoredScenarioPlies),
          feedback: gameText(scenarioLessonAt(activeScenario, restoredScenarioPlies)),
        }
      : null;
    renderer?.resetView();
    renderer?.snapToPlayer(viewPlayer());
    outcomePresentedFor = '';
    machineSearch = null;
    lastClockPersistSecond = -1;
    if (matchController.record.clock && !state.outcome) {
      matchController.switchClock(state.activePlayer, Date.now());
      matchController.resumeClock(Date.now());
      matchRecord = matchController.record;
      state = matchController.store.getState().game;
    }
    render();
    if (state.outcome) {
      persistCurrentMatch();
      presentOutcome();
      return;
    }
    showToast(t`Partida recuperada en la orden ${record.currentAction}.`);
    if (isMachineTurn()) void runMachineTurn();
  }

  function replayForDisplay(
    record: MatchRecord,
    actionCount = record.currentAction,
  ): ReturnType<typeof replayRecord> {
    const replayed = replayRecord(record, actionCount);
    return record.config.definitionId.startsWith('scenario:')
      ? { ...replayed, outcome: null }
      : replayed;
  }

  function undoLastAction(): void {
    if (gameMode === 'online') return;
    if (animating || replayCursor !== null || matchRecord?.clock?.status === 'turn-expired') return;
    if (isLocalMatch()) {
      navigateLocalHistory('undo');
      return;
    }
    if (state.outcome) {
      showToast(t('La partida ha concluido. Puedes revisar su desarrollo en Ver repetición.'));
      return;
    }
    if (matchController?.record.clock) {
      matchController.tickClock(Date.now());
      matchRecord = matchController.record;
      state = matchController.store.getState().game;
      if (state.outcome) {
        persistCurrentMatch();
        render();
        presentOutcome();
        return;
      }
      if (matchRecord.clock?.status === 'turn-expired') {
        persistCurrentMatch();
        void runMachineTurn();
        return;
      }
    }
    operationEpoch++;
    aiAbortController?.abort();
    aiStrategy.dispose();
    aiAbortController = null;
    machineThinking = false;
    machineSearch = null;

    if (!matchController?.undo()) {
      showToast(t('Deshacer no está permitido en este modo.'));
      return;
    }

    // In a solo match, return to the human's previous decision instead of
    // leaving the restored position on the machine's turn.
    if (
      (gameMode === 'machine' || gameMode === 'academy') &&
      matchController.record.config.participants[matchController.store.getState().game.activePlayer]
        .kind === 'machine'
    ) {
      matchController.undo();
    }

    if (matchController.record.clock) {
      matchController.switchClock(matchController.store.getState().game.activePlayer, Date.now());
    }

    matchRecord = matchController.record;
    state = matchController.store.getState().game;
    persistCurrentMatch();
    selectedId = null;
    pendingAction = null;
    mode = { kind: 'default' };
    lastEvents = [];
    closeDialog();
    renderer?.snapToPlayer(viewPlayer());
    render();
    announce(t('Última orden deshecha.'));
  }

  function navigateLocalHistory(direction: 'undo' | 'redo'): void {
    if (!isLocalMatch() || !matchController || animating || replayCursor !== null) return;
    if (direction === 'undo' ? !matchController.canUndo() : !matchController.canRedo()) return;

    // Charge the current player before changing the cursor. Navigation preserves
    // elapsed time and must never undo a timeout reached between clock ticks.
    if (matchController.record.clock && !state.outcome) {
      matchController.tickClock(Date.now());
      matchRecord = matchController.record;
      state = matchController.store.getState().game;
      if (state.outcome) {
        persistCurrentMatch();
        render();
        presentOutcome();
        return;
      }
      if (matchRecord.clock?.status === 'turn-expired') {
        persistCurrentMatch();
        void runMachineTurn();
        return;
      }
    }

    const wasFinished = Boolean(state.outcome);
    if (direction === 'undo' ? !matchController.undo() : !matchController.redo()) return;
    matchRecord = matchController.record;
    state = matchController.store.getState().game;
    if (wasFinished) removeMatchHistory(matchRecord.createdAt);
    outcomePresentedFor = '';
    selectedId = null;
    pendingAction = null;
    mode = { kind: 'default' };
    hoveredHex = null;
    lastEvents = [];
    if (currentDialog) closeDialog();
    renderer?.snapToPlayer(viewPlayer());
    startActiveTurnClock();
    persistCurrentMatch();
    render();
    if (state.outcome) presentOutcome();
    else {
      announce(
        t`${direction === 'undo' ? t('Última orden deshecha') : t('Última orden rehecha')}. Turno de ${t(PLAYER_NAMES[state.activePlayer])}.`,
      );
    }
  }

  function exportCurrentMatch(): void {
    if (!matchRecord) return;
    const id = matchRecord.config.definitionId.replace(/[^a-z0-9_-]+/gi, '-');
    downloadText(`hexfortia-${id}.json`, serializeRecord(matchRecord));
  }

  async function importMatchFile(file: File): Promise<void> {
    const epoch = operationEpoch;
    try {
      const record = parseRecord(await file.text());
      if (disposed || epoch !== operationEpoch) return;
      if (animating) {
        throw new Error(t('Espera a que termine la animación y vuelve a importar la partida.'));
      }
      saveActiveMatch(record);
      excludeImportedAchievements(record);
      loadRecordIntoMatch(record);
      closeDialog();
    } catch (error) {
      showDialogError(
        error instanceof Error ? error.message : t('No se pudo importar la partida.'),
      );
    }
  }

  function customScenarioDefinition(scenario: CustomScenario): ScenarioDefinition {
    return {
      id: `custom:${scenario.id}`,
      title: scenario.title,
      summary: scenario.summary ?? t('Completa el objetivo creado en el Laboratorio.'),
      controlledPlayer: scenario.initialState.activePlayer,
      initialState: structuredClone(scenario.initialState),
      objective: scenario.objective ?? { kind: 'win' },
      maxPlies: scenario.maxPlies,
      category: 'strategic',
      difficulty: 2,
      lesson: t('Misión creada localmente en el Laboratorio.'),
      hints: scenario.hints ?? [],
      successText: scenario.successText ?? t('Misión de laboratorio completada.'),
    };
  }

  function savePreferences(): void {
    persistPreferences(preferences);
  }

  function createMatchSeed(): number {
    const values = new Uint32Array(1);
    crypto.getRandomValues(values);
    return values[0];
  }

  function downloadText(filename: string, contents: string): void {
    const blob = new Blob([contents], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function isRemoteTurn(): boolean {
    return (
      gameMode === 'online' &&
      (onlineState.status !== 'playing' || onlineState.player !== state.activePlayer)
    );
  }

  function isOnlineTurnUnavailable(): boolean {
    return (
      gameMode === 'online' &&
      (isRemoteTurn() ||
        onlineBusy ||
        (onlineState.status === 'playing' &&
          (onlineState.opening != null || onlineState.drawOffer != null)))
    );
  }

  function canResign(): boolean {
    return Boolean(
      matchRecord &&
      !state.outcome &&
      !animating &&
      !machineThinking &&
      !isMachineTurn() &&
      !isOnlineTurnUnavailable() &&
      replayCursor === null &&
      !activeScenario &&
      !tutorial &&
      currentDialog?.kind !== 'first-turn',
    );
  }

  function canOfferDraw(): boolean {
    if (!canResign() || (gameMode !== 'local' && gameMode !== 'online')) return false;
    if (gameMode === 'online')
      return onlineState.status === 'playing' && !onlineState.drawOfferedThisTurn;
    return (
      localDrawOfferedTurn?.match !== matchRecord?.createdAt ||
      localDrawOfferedTurn?.turn !== state.ply + (state.passedTurnCount ?? 0)
    );
  }

  function respondToDraw(accept: boolean): Promise<void> {
    if (
      onlineBusy ||
      onlineState.status !== 'playing' ||
      onlineState.drawOffer == null ||
      onlineState.drawOffer === onlineState.player ||
      onlineSecondsRemaining() === 0
    )
      return Promise.resolve();
    return requestOnline({
      kind: 'respond-draw',
      matchId: onlineState.matchId,
      revision: onlineState.revision,
      accept,
    });
  }

  function onlineServerTime(): number {
    return onlineState.status === 'playing'
      ? onlineState.serverNow + Math.max(0, performance.now() - onlineReceivedAt)
      : 0;
  }

  function onlineSecondsRemaining(): number | null {
    if (onlineState.status !== 'playing') return null;
    const now = onlineServerTime();
    const opening = onlineState.opening;
    if (opening && now < opening.revealsAt) return null;
    const deadline = opening
      ? opening.revealsAt + ONLINE_RESPONSE_MS
      : onlineState.drawOfferExpiresAt;
    return deadline == null ? null : Math.max(0, Math.ceil((deadline - now) / 1_000));
  }

  // Estimate the display only. The server owns deadlines, automatic turns and results.
  function displayMatchRecord(): MatchRecord | null {
    const clock = matchRecord?.clock;
    if (
      !matchRecord ||
      gameMode !== 'online' ||
      onlineState.status !== 'playing' ||
      replayCursor !== null ||
      state.outcome ||
      !clock ||
      clock.status !== 'running' ||
      clock.lastTickAt === null
    )
      return matchRecord;
    const elapsed = Math.min(
      activeClockRemainingMs(clock),
      Math.max(0, onlineServerTime() - clock.lastTickAt),
    );
    const remainingMs: [number, number] = [...clock.remainingMs];
    if (clock.initialMs !== null) remainingMs[clock.activePlayer] -= elapsed;
    return {
      ...matchRecord,
      clock: {
        ...clock,
        remainingMs,
        ...(clock.turnRemainingMs == null
          ? {}
          : { turnRemainingMs: clock.turnRemainingMs - elapsed }),
      },
    };
  }

  function stopOnline(): void {
    onlineEpoch++;
    onlineAbort?.abort();
    onlineAbort = null;
    if (onlineTimer !== null) clearTimeout(onlineTimer);
    onlineTimer = null;
    onlineState = { status: 'idle' };
    onlineBusy = false;
    onlineError = null;
    onlineCancellation = null;
    onlineTask = Promise.resolve();
    onlinePollTask = null;
    onlineSubmissionTask = null;
    onlineFailures = 0;
    onlineAuthenticationRequired = false;
    onlineDisplaySecond = -1;
    onlineResponseSecond = null;
  }

  function requestOnline(request: OnlineRequest, leave = false): Promise<void> {
    if (disposed) return Promise.resolve();
    if (request.kind === 'state' && onlinePollTask) return onlinePollTask;
    if (request.kind === 'state' && onlineSubmissionTask) return onlineSubmissionTask;
    if (request.kind === 'cancel' && onlineCancellation) {
      onlineCancellation.leave ||= leave;
      return onlineTask;
    }
    const submission = request.kind !== 'state' && request.kind !== 'cancel';
    if (submission && onlineSubmissionTask) return onlineSubmissionTask;
    const cancellation = request.kind === 'cancel' ? { leave } : null;
    if (cancellation) onlineCancellation = cancellation;
    const epoch = onlineEpoch;
    const operation = onlineTask.then(async () => {
      if (disposed || epoch !== onlineEpoch) return;
      // A queued cancellation must not interrupt a match found by the preceding request.
      if (cancellation && onlineState.status === 'playing') return;
      if (!onlineClient) {
        onlineBusy = false;
        if (cancellation) {
          currentDialog = cancellation.leave ? null : { kind: 'online' };
          onlineError = null;
          render();
          return;
        }
        onlineError = t(
          'Las partidas en línea todavía no están conectadas. Puedes jugar una batalla local mientras tanto.',
        );
        render();
        return;
      }
      if (onlineTimer !== null) clearTimeout(onlineTimer);
      onlineTimer = null;
      onlineAbort = new AbortController();
      // Background match checks keep the last confirmed position interactive.
      // Requests still run serially; only submissions and initial connections block controls.
      onlineBusy =
        Boolean(onlineSubmissionTask || onlineCancellation) ||
        request.kind !== 'state' ||
        onlineState.status === 'idle';
      render();
      let retryDelay = 1_000;
      try {
        const next = await onlineClient.request(request, onlineAbort.signal);
        if (disposed || epoch !== onlineEpoch) return;
        onlineError = null;
        onlineFailures = 0;
        onlineAuthenticationRequired = false;
        onlineReceivedAt = performance.now();
        await applyOnlineState(next);
        if (cancellation && !cancellation.leave && next.status === 'idle')
          currentDialog = { kind: 'online' };
        if ((leave || cancellation?.leave) && next.status === 'idle') {
          currentDialog = null;
          if (gameMode === 'online') {
            gameMode = null;
            showHomeScreen();
          }
        }
      } catch (error) {
        if (!disposed && epoch === onlineEpoch) {
          onlineFailures++;
          onlineAuthenticationRequired =
            error instanceof OnlineRequestError && error.statusCode === 401;
          retryDelay =
            error instanceof OnlineRequestError && error.statusCode === 409
              ? 0
              : Math.max(
                  Math.min(15_000, 3_000 * 2 ** Math.min(onlineFailures - 1, 3)),
                  error instanceof OnlineRequestError ? error.retryAfterMs : 0,
                );
          onlineError =
            error instanceof Error
              ? error.message
              : t('No se ha podido conectar. Inténtalo de nuevo.');
        }
      } finally {
        if (!disposed && epoch === onlineEpoch) {
          onlineAbort = null;
          if (onlineState.status !== 'idle' && (onlineState.status !== 'playing' || !state.outcome))
            onlineTimer = setTimeout(() => {
              void requestOnline({ kind: 'state' });
            }, retryDelay);
        }
      }
    });
    const task = operation.finally(() => {
      if (disposed || epoch !== onlineEpoch) return;
      if (onlinePollTask === task) onlinePollTask = null;
      if (onlineSubmissionTask === task) onlineSubmissionTask = null;
      if (cancellation && onlineCancellation === cancellation) onlineCancellation = null;
      onlineBusy = Boolean(onlineSubmissionTask || onlineCancellation);
      render();
    });
    onlineTask = task;
    if (request.kind === 'state') onlinePollTask = task;
    if (submission) onlineSubmissionTask = task;
    if (submission || cancellation || onlineState.status === 'idle') {
      onlineBusy = true;
      render();
    }
    return task;
  }

  async function applyOnlineState(next: OnlineState): Promise<void> {
    const epoch = onlineEpoch;
    const previous = onlineState;
    onlineState = next;
    if (next.status !== 'playing') {
      if (next.status === 'idle' && previous.status !== 'idle') {
        if (gameMode === 'online') {
          gameMode = null;
          showHomeScreen();
        } else if (!onlineCancellation) {
          currentDialog = { kind: 'online' };
          onlineError =
            previous.status === 'private-waiting'
              ? t(
                  'El código ha caducado. Crea otra partida privada para compartir un código nuevo.',
                )
              : t('La búsqueda ha terminado. Puedes volver a buscar partida.');
        }
      }
      render();
      return;
    }
    const entering =
      gameMode !== 'online' || previous.status !== 'playing' || previous.matchId !== next.matchId;
    const updated =
      entering || previous.status !== 'playing' || previous.revision !== next.revision;
    const changed =
      entering ||
      !matchRecord ||
      matchRecord.currentAction !== next.record.currentAction ||
      JSON.stringify(matchRecord.conclusion) !== JSON.stringify(next.record.conclusion);
    const before = state;
    const events: GameEvent[] = [];
    if (!entering && matchRecord && next.record.actions.length > matchRecord.actions.length) {
      let simulated = before;
      for (const action of next.record.actions.slice(matchRecord.actions.length)) {
        const result = applyAction(simulated, action, resolutionRulesForConfig(next.record.config));
        if (result.ok) {
          events.push(...result.events);
          simulated = result.state;
        }
      }
    }
    if (entering) {
      if (matchRecord && gameMode !== 'online' && !state.outcome) persistCurrentMatch();
      leaveHomeScreen();
      aiAbortController?.abort();
      activeScenario = null;
      tutorial = null;
      currentDialog = null;
      outcomePresentedFor = '';
      gameMode = 'online';
      renderer?.resetView();
      renderer?.snapToPlayer(next.player);
    }
    matchRecord = next.record;
    matchConfig = next.record.config;
    if (entering) registerCurrentAchievementMatch();
    if (updated) {
      matchController = new MatchController(next.record);
      state = matchController.store.getState().game;
    }
    if (progression.ratings.online !== next.elo) {
      progression = { ...progression, ratings: { ...progression.ratings, online: next.elo } };
      savePlayerProgression(progression);
    }
    if (next.opening) currentDialog = { kind: 'first-turn', player: state.activePlayer };
    else if (currentDialog?.kind === 'first-turn') currentDialog = null;
    if (next.drawOffer != null && next.drawOffer !== next.player && !state.outcome) {
      currentDialog = { kind: 'blockade' };
    } else if (currentDialog?.kind === 'blockade') currentDialog = null;
    if (
      !entering &&
      previous.status === 'playing' &&
      previous.drawOffer === next.player &&
      next.drawOffer == null &&
      !state.outcome
    )
      showToast(t('La propuesta de tablas ha sido rechazada.'));
    if (
      (currentDialog?.kind === 'resign' ||
        currentDialog?.kind === 'draw-offer' ||
        currentDialog?.kind === 'abandon') &&
      (state.outcome || state.activePlayer !== next.player || next.drawOffer != null)
    )
      currentDialog = null;
    if (changed) {
      selectedId = null;
      pendingAction = null;
      mode = { kind: 'default' };
      lastEvents = events;
      if (entering)
        announce(
          t`Partida en línea. Juegas como ${participantLabel(matchConfig.participants[next.player], t(PLAYER_NAMES[next.player]), t)}.`,
        );
      else if (!state.outcome)
        announce(
          t`Turno de ${playerName(participantName(matchConfig.participants[state.activePlayer]))}.`,
        );
    }
    render();
    if (events.length) {
      animating = true;
      audio.playEvents(events, before);
      render();
      try {
        await renderer?.playEvents(events, before, preferences.reducedMotion);
      } finally {
        if (!disposed && epoch === onlineEpoch) animating = false;
      }
      if (disposed || epoch !== onlineEpoch) return;
      render();
    }
    if (state.outcome) presentOutcome();
  }

  const commands: GameCommands = {
    loadRanking,
    startOnlineSearch() {
      if (options.publicOnlineAllowed && !options.publicOnlineAllowed()) {
        options.onAccountRequired?.();
        return;
      }
      if (onlineBusy || onlineCancellation) return;
      onlineBusy = true;
      onlineError = null;
      openDialog({ kind: 'online-search' });
      void requestOnline({ kind: 'search', name: profile.name });
    },
    createPrivateMatch(settings) {
      void requestOnline({ kind: 'create-private', settings, name: profile.name });
    },
    joinPrivateMatch(code) {
      void requestOnline({ kind: 'join-private', code, name: profile.name });
    },
    cancelOnlineWaiting() {
      void requestOnline({ kind: 'cancel' });
    },
    resumeOnline() {
      if (onlineAuthenticationRequired && options.onAccountRequired) {
        options.onAccountRequired();
        return;
      }
      void requestOnline({ kind: 'state' });
    },
    openDialog,
    closeDialog,
    showHome: showHomeScreen,
    setHomeView(view) {
      returnToOutcome = false;
      homeView = view;
      render();
    },
    abandon() {
      if (replayCursor !== null && returnToOutcome) {
        closeReplay();
        return;
      }
      showHomeScreen();
    },
    startMatch(config) {
      stopOnline();
      operationEpoch++;
      matchConfig = config;
      gameMode = config.participants.some((participant) => participant.kind === 'machine')
        ? 'machine'
        : 'local';
      currentDialog = null;
      dialogError = null;
      resetGame(true);
      if (isMachineTurn()) void runMachineTurn();
    },
    finishOpeningDraw() {
      if (disposed || currentDialog?.kind !== 'first-turn') return;
      if (gameMode === 'online') {
        if (
          !onlineBusy &&
          onlineState.status === 'playing' &&
          onlineState.opening &&
          !onlineState.opening.ready[onlineState.player] &&
          onlineServerTime() >= onlineState.opening.revealsAt &&
          onlineSecondsRemaining() !== 0
        )
          void requestOnline({ kind: 'ready', matchId: onlineState.matchId });
        return;
      }
      currentDialog = null;
      if (matchController?.record.clock) {
        matchController.resumeClock(Date.now());
        matchRecord = matchController.record;
      }
      persistCurrentMatch();
      announce(
        t('Primer turno: ') +
          participantLabel(
            matchConfig?.participants[state.activePlayer],
            t(PLAYER_NAMES[state.activePlayer]),
            t,
          ) +
          '.',
      );
      if (isMachineTurn()) void runMachineTurn();
    },
    startScenario,
    startTutorial,
    navigateTutorial,
    exitTutorial: showHomeScreen,
    resetGame() {
      if (gameMode === 'online') {
        showHomeScreen();
        return;
      }
      resetGame();
    },
    loadRecord(record) {
      excludeImportedAchievements(record);
      loadRecordIntoMatch(record);
    },
    continueMatch(id) {
      const active = id ? null : loadActiveMatch().record;
      const record = id
        ? resumePendingMatch(id)
        : active &&
            !active.config.definitionId.startsWith('scenario:') &&
            !replayRecord(active).outcome
          ? resumePendingMatch(active.createdAt)
          : active;
      if (record) {
        loadRecordIntoMatch(record);
        if (!state.outcome) persistCurrentMatch();
      } else showToast(t('No hay una partida guardada que continuar.'));
    },
    importMatch: importMatchFile,
    exportMatch: exportCurrentMatch,
    updateProfile(update) {
      const available = (levelProgress(progression.xp).tier + 1) * 2;
      const normalized = normalizeProfile(update, profile);
      if (
        normalized.emblem !== profile.emblem &&
        PROFILE_EMBLEMS.indexOf(normalized.emblem) >= available
      )
        return;
      if (
        normalized.color !== profile.color &&
        PROFILE_COLORS.indexOf(normalized.color) >= available
      )
        return;
      profile = normalized;
      const saved = saveUserProfile(profile);
      if (currentDialog?.kind === 'profile') closeDialog();
      showToast(
        saved
          ? t('Perfil guardado.')
          : t('Perfil actualizado. No se pudo guardar en este navegador.'),
      );
    },
    markStoryChapterRead(chapterId) {
      acceptProgression(
        recordLearning(
          progression,
          'story',
          new Date().toISOString(),
          chapterId,
          STORY_CHAPTERS.map((chapter) => chapter.id),
        ),
      );
    },
    updatePreferences(update) {
      const wasFixed = preferences.fixedBoard;
      Object.assign(preferences, update);
      preferences.boardDepth = false;
      preferences.tacticalThreats = false;
      preferences.contextualHints = false;
      audio.setVolumes(
        preferences.masterVolume,
        preferences.musicVolume,
        preferences.effectsVolume,
      );
      audio.setEnabled(preferences.sound);
      savePreferences();
      if (wasFixed !== preferences.fixedBoard) {
        renderer?.snapToPlayer(viewPlayer());
        announce(
          preferences.fixedBoard
            ? t('Tablero fijo. Cian permanece abajo y Ámbar arriba.')
            : t`Giro por turnos activado. Vista de ${t(PLAYER_NAMES[state.activePlayer])}.`,
        );
      }
      render();
    },
    toggleSound() {
      preferences.sound = audio.toggle();
      savePreferences();
      render();
    },
    selectPiece,
    selectNextPiece(backward) {
      const player = isMachineTurn() || isRemoteTurn() ? viewPlayer() : state.activePlayer;
      const units = state.pieces
        .filter((piece) => piece.owner === player && tutorialAllowsPiece(piece.id))
        .sort((a, b) => a.id.localeCompare(b.id));
      if (!units.length) return;
      const index = units.findIndex((piece) => piece.id === selectedId);
      const next =
        index < 0
          ? backward
            ? units.length - 1
            : 0
          : (index + (backward ? -1 : 1) + units.length) % units.length;
      selectPiece(units[next].id);
    },
    selectHex: handleCell,
    clearSelection,
    cancelDraft,
    prepareAction: setPending,
    commitPending,
    setMode(nextMode) {
      if (isOnlineTurnUnavailable()) return;
      if (animating || state.outcome || isMachineTurn() || replayCursor !== null) return;
      if (tutorial) {
        const step = tutorialStep();
        if (animating || tutorial.completed || !step || !selectedId) return;
        if (
          step.interaction !== 'free' &&
          !(step.id === '11.2' && nextMode.kind === 'transform') &&
          (nextMode.kind !== step.mode ||
            (nextMode.kind === 'transform' &&
              nextMode.facing !== null &&
              nextMode.facing !== step.direction))
        )
          return;
      }
      mode = nextMode;
      pendingAction = null;
      if (nextMode.kind === 'transform' && nextMode.facing !== null && selectedId) {
        pendingAction =
          getLegalActionsForPiece(state, selectedId).find(
            (action) =>
              action.kind === 'transform' &&
              action.facing === nextMode.facing &&
              !action.to &&
              !action.attackAboveId,
          ) ?? null;
        if (pendingAction && !tutorialAllowsAction(pendingAction)) pendingAction = null;
      }
      render();
    },
    hoverHex(hex) {
      if (hex && hoveredHex && equalHex(hex, hoveredHex)) return;
      if (!hex && !hoveredHex) return;
      hoveredHex = hex;
      render();
    },
    focusHex(hex) {
      focusedHex = hex;
      render();
    },
    announceCell,
    announce,
    showToast,
    setLogOpen(open) {
      logOpen = open;
      render();
    },
    undo: undoLastAction,
    redo() {
      navigateLocalHistory('redo');
    },
    openReplay,
    openHistoryReplay,
    setReplayCursor,
    closeReplay,
    resign() {
      if (!canResign()) return;
      if (gameMode === 'online' && onlineState.status === 'playing') {
        void requestOnline({ kind: 'resign', matchId: onlineState.matchId });
        return;
      }
      if (!matchController) return;
      if (matchController.record.clock) matchController.pauseClock(Date.now());
      if (!matchController.store.getState().game.outcome)
        matchController.resign(state.activePlayer);
      matchRecord = matchController.record;
      state = matchController.store.getState().game;
      selectedId = null;
      pendingAction = null;
      mode = { kind: 'default' };
      aiAbortController?.abort();
      render();
      presentOutcome();
    },
    acceptBlockade,
    offerDraw() {
      if (!canOfferDraw()) return;
      if (gameMode === 'online' && onlineState.status === 'playing') {
        const epoch = onlineEpoch;
        currentDialog = null;
        void requestOnline({
          kind: 'offer-draw',
          matchId: onlineState.matchId,
          revision: onlineState.revision,
        }).then(() => {
          if (!disposed && epoch === onlineEpoch && !onlineError)
            showToast(t('Propuesta de tablas enviada al rival.'));
        });
      } else if (matchRecord) {
        localDrawOfferedTurn = {
          match: matchRecord.createdAt,
          turn: state.ply + (state.passedTurnCount ?? 0),
        };
        openDialog({ kind: 'blockade' });
      }
    },
    revealHint,
    readyForTurn() {
      if (currentDialog?.kind === 'first-turn') return;
      closeDialog();
      startActiveTurnClock();
      if (isMachineTurn()) void runMachineTurn();
    },
    zoomBy(factor, x, y) {
      renderer?.zoomBy(factor, x, y);
    },
    resetView() {
      renderer?.resetView();
    },
  };

  function dispose(): void {
    if (disposed) return;
    rankingAbort?.abort();
    stopOnline();
    onlineClient?.dispose?.();
    if (matchRecord && replayCursor === null && !state.outcome) persistCurrentMatch();
    durationRunning = false;
    tutorialWasAnimatingBeforeDispose = Boolean(tutorial && animating);
    clockWasRunningBeforeDispose = matchController?.record.clock?.status === 'running';
    if (clockWasRunningBeforeDispose && matchController) {
      matchController.pauseClock(Date.now());
      matchRecord = matchController.record;
      persistCurrentMatch();
    }
    disposed = true;
    durationRunning = false;
    operationEpoch++;
    lifecycle?.abort();
    lifecycle = null;
    if (clockTimer !== null) clearInterval(clockTimer);
    clockTimer = null;
    stopHomeDemo();
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    achievementQueue = [];
    achievementNotification = null;
    achievementTimer = null;
    for (const finish of pendingDelays) finish();
    aiAbortController?.abort();
    aiStrategy.dispose();
    audio.setEnabled(false);
  }

  reconcileExpiredMatches();

  // Existing tutorial completion is recognized silently, without replaying old notifications.
  const academySync = evaluateAcademyAchievements(
    achievements,
    loadAcademyProgress(),
    loadAcademyRecords()
      .filter((record) => record.completed && record.medal === 'gold')
      .map((record) => record.id),
    new Date().toISOString(),
  );
  if (academySync.progress !== achievements) {
    achievements = academySync.progress;
    saveAchievementProgress(achievements);
  }
  render();
  return {
    getSnapshot: () => snapshot,
    syncProgress() {
      if (disposed) return;
      achievements = loadAchievementProgress();
      progression = loadPlayerProgression(achievements);
      render();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    commands,
    attachRenderer(nextRenderer) {
      renderer = nextRenderer;
      renderer.setDepthMode(false, true);
      renderer.snapToPlayer(viewPlayer());
      syncCanvas();
      return () => {
        if (renderer === nextRenderer) renderer = null;
      };
    },
    start() {
      if (lifecycle && !disposed) return dispose;
      const restarting = disposed;
      disposed = false;
      if (restarting) {
        machineThinking = false;
        animating = false;
        homeDemoBusy = false;
        if (tutorial && tutorialWasAnimatingBeforeDispose)
          enterTutorialStep(tutorial.stepIndex, true);
      }
      tutorialWasAnimatingBeforeDispose = false;
      lifecycle?.abort();
      lifecycle = new AbortController();
      // Defer until the mounted lifecycle survives Strict Mode's effect cleanup.
      later(() => acceptProgression(recordActivity(progression, new Date().toISOString())), 0);
      const activateAudio = (): void => {
        void audio.startMusic();
      };
      const options = { capture: true, signal: lifecycle.signal };
      window.addEventListener('pointerdown', activateAudio, options);
      window.addEventListener('keydown', activateAudio, options);
      const reconnect = (): void => {
        if (onlineState.status !== 'idle' && !state.outcome) void requestOnline({ kind: 'state' });
      };
      window.addEventListener('online', reconnect, options);
      window.addEventListener(
        'visibilitychange',
        () => {
          if (matchRecord && replayCursor === null && !state.outcome) persistCurrentMatch();
          render();
          if (document.visibilityState === 'hidden') {
            if (achievementTimer !== null) {
              clearTimeout(achievementTimer);
              timers.delete(achievementTimer);
              achievementTimer = null;
            }
            if (achievementNotification) {
              achievementQueue.unshift(achievementNotification.achievementId);
              achievementNotification = null;
              render();
            }
          } else if (achievementQueue.length && achievementTimer === null) {
            showNextAchievement();
          }
          if (document.visibilityState !== 'hidden') {
            reconnect();
            acceptProgression(recordActivity(progression, new Date().toISOString()));
          }
        },
        options,
      );
      window.addEventListener(
        'pagehide',
        () => {
          if (matchRecord && replayCursor === null && !state.outcome) persistCurrentMatch();
          durationRunning = false;
        },
        options,
      );
      window.addEventListener('pageshow', () => render(), options);
      audio.setEnabled(preferences.sound);
      if (clockTimer !== null) clearInterval(clockTimer);
      clockTimer = setInterval(() => {
        if (Date.now() - durationPersistAt >= 15_000) {
          durationPersistAt = Date.now();
          if (matchRecord && !state.outcome && replayCursor === null && !isHomeScreenActive())
            persistCurrentMatch();
        }
        tickActiveClock();
        if (document.visibilityState !== 'hidden')
          acceptProgression(recordActivity(progression, new Date().toISOString()));
      }, 250);
      if (achievementQueue.length && achievementTimer === null)
        achievementTimer = later(showNextAchievement, 750);
      if (isHomeScreenActive()) startHomeDemo();
      else {
        if (clockWasRunningBeforeDispose && matchController && !state.outcome) {
          matchController.resumeClock(Date.now());
          matchRecord = matchController.record;
          persistCurrentMatch();
        }
        if (isMachineTurn() && replayCursor === null && currentDialog?.kind !== 'scenario-briefing')
          void runMachineTurn();
      }
      clockWasRunningBeforeDispose = false;
      render();
      return dispose;
    },
    dispose,
  };
}
