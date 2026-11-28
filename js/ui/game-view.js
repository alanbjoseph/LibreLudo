import {
  COLOURS,
  COLOUR_META,
  FINISH_PROGRESS,
  MAX_MISSED_TURNS,
  YARD_SLOT_COORDS,
  defaultColoursForCount,
} from '../game/rules.js';
import { rollSixSidedDie } from '../game/dice.js';
import { getBoardCoordForProgress } from '../game/movement.js';
import {
  applyMove,
  applyRoll,
  applyTurnTimeout,
  createGameState,
  getCurrentPlayer,
  getLegalMovesForCurrentPlayer,
} from '../game/engine.js';
import { ensureAnonymousSession } from '../services/supabase.js';
import {
  buildInviteUrl,
  getRoomByCode,
  leaveRoom,
  normalizeRoomCode,
  requestRematch,
} from '../services/rooms.js';
import {
  claimTurnTimeoutOnline,
  moveTokenOnline,
  rollDiceOnline,
  subscribeToRoom,
} from '../services/multiplayer.js';
import { highlightActiveYard, renderBoard, renderDiceFace } from './board.js';
import { bindTokenSelection, renderMovePreviews, renderTokens } from './tokens.js';
import {
  animateCaptureReturn,
  animateDiceRoll,
  animateTokenPath,
  playSound,
  setSoundEnabled,
  wait,
} from './animations.js';
import { LOCAL_CONFIG_KEY, LOCAL_STATE_KEY, bindRulesModal } from './home-view.js';

function loadMatchConfig() {
  try {
    const raw = localStorage.getItem(LOCAL_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.players) && parsed.players.length >= 2) {
        return parsed;
      }
    }
  } catch {
    // Fallback to default 2-player local match.
  }

  return {
    timerEnabled: true,
    players: defaultColoursForCount(2).map((colour, index) => ({
      id: `p${index + 1}`,
      name: COLOUR_META[colour].label,
      colour,
    })),
  };
}

function loadOrCreateLocalState() {
  try {
    const raw = localStorage.getItem(LOCAL_STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.status === 'playing' && Array.isArray(parsed?.players)) {
        return parsed;
      }
    }
  } catch {
    // Ignore malformed cached state.
  }
  return createGameState(loadMatchConfig());
}

function saveLocalState(state) {
  if (state.status === 'finished') {
    localStorage.removeItem(LOCAL_STATE_KEY);
  } else {
    localStorage.setItem(LOCAL_STATE_KEY, JSON.stringify(state));
  }
}

function ordinal(rank) {
  const suffixes = ['th', 'st', 'nd', 'rd'];
  const mod100 = rank % 100;
  return `${rank}${suffixes[(mod100 - 20) % 10] || suffixes[mod100] || suffixes[0]}`;
}

function createMatchPresenter() {
  const dom = {
    boardSvg: document.getElementById('ludo-board'),
    diceSvg: document.getElementById('dice-svg'),
    rollDiceBtn: document.getElementById('roll-dice-btn'),
    eventToast: document.getElementById('event-toast'),
    backHomeBtn: document.getElementById('back-home-btn'),
    soundToggleBtn: document.getElementById('sound-toggle-btn'),
    reactionToggleBtn: document.getElementById('reaction-toggle-btn'),
    reactionBar: document.getElementById('reaction-bar'),
    restartGameBtn: document.getElementById('restart-game-btn'),
    modeLabel: document.getElementById('match-mode-label'),
    copyRoomBtn: document.getElementById('copy-room-btn'),
    podiumModal: document.getElementById('podium-modal'),
    podiumList: document.getElementById('podium-list'),
    podiumWaitNote: document.getElementById('podium-wait-note'),
    podiumExitBtn: document.getElementById('podium-exit-btn'),
    playAgainBtn: document.getElementById('play-again-btn'),
    rulesModal: document.getElementById('rules-modal'),
    corners: {
      red: document.getElementById('corner-red'),
      green: document.getElementById('corner-green'),
      yellow: document.getElementById('corner-yellow'),
      blue: document.getElementById('corner-blue'),
    },
  };

  renderBoard(dom.boardSvg);

  let toastTimeoutId = null;
  let soundOn = true;
  let hoveredTokenIndex = null;
  let latestPreviewContext = { state: null, legalMoves: [] };

  dom.soundToggleBtn.addEventListener('click', () => {
    soundOn = !soundOn;
    setSoundEnabled(soundOn);
    dom.soundToggleBtn.textContent = `Sound: ${soundOn ? 'On' : 'Off'}`;
    dom.soundToggleBtn.setAttribute('aria-pressed', String(soundOn));
  });

  function showToast(message) {
    dom.eventToast.textContent = message;
    dom.eventToast.classList.remove('hidden');
    clearTimeout(toastTimeoutId);
    toastTimeoutId = setTimeout(() => {
      dom.eventToast.classList.add('hidden');
    }, 2200);
  }

  function showCornerReaction(colour, emoji) {
    const slot = dom.corners[colour];
    if (!slot || slot.classList.contains('empty')) return;

    slot.querySelectorAll('.reaction-bubble').forEach((existing) => existing.remove());
    const bubble = document.createElement('div');
    bubble.className = 'reaction-bubble';
    bubble.style.borderColor = COLOUR_META[colour]?.hex || 'var(--accent)';
    bubble.textContent = emoji;
    slot.appendChild(bubble);

    setTimeout(() => {
      bubble.remove();
    }, 1850);
  }

  function setHoveredToken(tokenIndex) {
    hoveredTokenIndex = tokenIndex;
    if (latestPreviewContext.state) {
      renderMovePreviews(dom.boardSvg, latestPreviewContext.state, {
        legalMoves: latestPreviewContext.legalMoves,
        hoveredTokenIndex,
      });
    }
  }

  function bindReactionPicker(onReact) {
    const closePicker = () => {
      dom.reactionBar.classList.add('hidden');
      dom.reactionToggleBtn.setAttribute('aria-expanded', 'false');
    };

    dom.reactionToggleBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      const willOpen = dom.reactionBar.classList.contains('hidden');
      dom.reactionBar.classList.toggle('hidden', !willOpen);
      dom.reactionToggleBtn.setAttribute('aria-expanded', String(willOpen));
    });

    dom.reactionBar.addEventListener('click', (event) => {
      const chip = event.target.closest('.reaction-chip');
      if (!chip) return;
      const emoji = chip.dataset.emoji;
      closePicker();
      if (emoji) onReact(emoji);
    });

    document.addEventListener('click', (event) => {
      if (
        !dom.reactionBar.classList.contains('hidden') &&
        !event.target.closest('#reaction-bar') &&
        !event.target.closest('#reaction-toggle-btn')
      ) {
        closePicker();
      }
    });
  }

  function updateTimerBar(state, secondsLeft) {
    const activeTimerFill = document.getElementById('active-corner-timer-fill');
    const activeTimerLabel = document.getElementById('active-corner-timer-text');
    if (!activeTimerFill || !state?.timerEnabled || state.status !== 'playing') {
      return;
    }

    const clamped = Math.max(0, secondsLeft);
    const ratio = clamped / state.turnDurationSeconds;
    activeTimerFill.style.width = `${(ratio * 100).toFixed(1)}%`;
    activeTimerFill.classList.toggle('warn', clamped <= 10 && clamped > 5);
    activeTimerFill.classList.toggle('danger', clamped <= 5);

    if (activeTimerLabel) {
      activeTimerLabel.textContent = `${clamped}s`;
      activeTimerLabel.classList.toggle('warn', clamped <= 10 && clamped > 5);
      activeTimerLabel.classList.toggle('danger', clamped <= 5);
    }
  }

  function renderCornerCards(state, { myUserId = null, onlineUserIds = null, secondsLeft } = {}) {
    const activePlayer = getCurrentPlayer(state);
    const playersByColour = new Map(state.players.map((p) => [p.colour, p]));

    for (const colour of COLOURS) {
      const slot = dom.corners[colour];
      if (!slot) continue;

      const player = playersByColour.get(colour);
      if (!player) {
        slot.className = 'corner-slot empty';
        slot.innerHTML = '';
        continue;
      }

      slot.className = 'corner-slot';
      slot.innerHTML = '';

      const meta = COLOUR_META[colour];
      const isActive = state.status === 'playing' && activePlayer.id === player.id;

      const card = document.createElement('div');
      card.className = `corner-card${isActive ? ' active' : ''}${player.forfeited ? ' forfeited' : ''}`;
      card.style.setProperty('--corner-accent', meta.hex);

      const topLine = document.createElement('div');
      topLine.className = 'corner-top-line';

      const identity = document.createElement('div');
      identity.className = 'corner-identity';

      const dot = document.createElement('span');
      dot.className = `colour-dot bg-${colour}`;

      const nameEl = document.createElement('span');
      nameEl.className = 'corner-name';
      nameEl.textContent = myUserId && player.id === myUserId ? `${player.name} (You)` : player.name;

      identity.appendChild(dot);
      identity.appendChild(nameEl);

      if (onlineUserIds) {
        const presenceDot = document.createElement('span');
        const isOnline = onlineUserIds.has(player.id);
        presenceDot.className = `presence-dot ${isOnline ? 'online' : 'offline'}`;
        presenceDot.title = isOnline ? 'Connected' : 'Disconnected';
        identity.appendChild(presenceDot);
      }

      const badges = document.createElement('div');
      badges.className = 'corner-badges';

      if (isActive && state.consecutiveSixes > 0) {
        const sixChip = document.createElement('span');
        sixChip.className = 'streak-chip';
        sixChip.textContent = `6×${state.consecutiveSixes}`;
        badges.appendChild(sixChip);
      }

      if (player.rank !== null) {
        const rankTag = document.createElement('span');
        rankTag.className = `rank-tag${player.forfeited ? ' forfeit' : ''}`;
        rankTag.textContent = player.forfeited ? `${ordinal(player.rank)} · Out` : ordinal(player.rank);
        badges.appendChild(rankTag);
      } else if (isActive && state.timerEnabled) {
        const timerText = document.createElement('span');
        timerText.id = 'active-corner-timer-text';
        timerText.className = 'corner-meta';
        timerText.textContent = `${Math.max(0, secondsLeft)}s`;
        badges.appendChild(timerText);
      }

      topLine.appendChild(identity);
      topLine.appendChild(badges);

      const bottomLine = document.createElement('div');
      bottomLine.className = 'corner-bottom-line';

      const pips = document.createElement('div');
      pips.className = 'token-pips';
      const finishedCount = player.tokens.filter((p) => p === FINISH_PROGRESS).length;
      for (let i = 0; i < 4; i += 1) {
        const pip = document.createElement('span');
        pip.className = `token-pip${i < finishedCount ? ` done-${colour}` : ''}`;
        pips.appendChild(pip);
      }

      const subMeta = document.createElement('span');
      subMeta.className = 'corner-meta';
      if (player.forfeited) {
        subMeta.textContent = 'Forfeited';
      } else if (player.finished) {
        subMeta.textContent = 'Finished';
      } else if (state.timerEnabled && player.missedTurns > 0) {
        subMeta.textContent = `Miss ${player.missedTurns}/${MAX_MISSED_TURNS}`;
      }

      bottomLine.appendChild(pips);
      bottomLine.appendChild(subMeta);

      card.appendChild(topLine);
      card.appendChild(bottomLine);

      if (isActive && state.timerEnabled) {
        const track = document.createElement('div');
        track.className = 'corner-timer-track';
        const fill = document.createElement('div');
        fill.id = 'active-corner-timer-fill';
        fill.className = 'corner-timer-fill';
        track.appendChild(fill);
        card.appendChild(track);
      }

      slot.appendChild(card);
    }

    updateTimerBar(state, secondsLeft);
  }

  function render(state, {
    isBusy = false,
    canAct = true,
    myUserId = null,
    onlineUserIds = null,
    secondsLeft = state.turnDurationSeconds,
    overrideCoord = null,
  } = {}) {
    const activePlayer = getCurrentPlayer(state);
    const meta = COLOUR_META[activePlayer.colour];
    const legalMoves = getLegalMovesForCurrentPlayer(state);
    const movableIndices = new Set(legalMoves.map((m) => m.tokenIndex));
    const allowSelection = state.status === 'playing' && !isBusy && canAct;

    if (!allowSelection) {
      hoveredTokenIndex = null;
    }

    latestPreviewContext = {
      state,
      legalMoves: allowSelection ? legalMoves : [],
    };

    highlightActiveYard(dom.boardSvg, state.status === 'playing' ? activePlayer.colour : null);
    renderMovePreviews(dom.boardSvg, state, {
      legalMoves: allowSelection ? legalMoves : [],
      hoveredTokenIndex,
    });
    renderTokens(dom.boardSvg, state, {
      currentPlayerId: allowSelection ? activePlayer.id : null,
      movableIndices: allowSelection ? movableIndices : new Set(),
      overrideCoord,
    });

    const isTurnActive = state.status === 'playing' && canAct;
    const isClickable = isTurnActive && state.phase === 'ROLL' && !isBusy;

    dom.rollDiceBtn.style.setProperty('--dice-accent', meta.hex);
    dom.rollDiceBtn.disabled = !isClickable;
    dom.rollDiceBtn.classList.toggle('is-turn-active', isTurnActive);
    dom.rollDiceBtn.classList.toggle('is-clickable', isClickable);
    dom.rollDiceBtn.classList.toggle('is-waiting', !isTurnActive);
    dom.rollDiceBtn.setAttribute(
      'aria-label',
      isClickable
        ? `${activePlayer.name}'s turn — Roll Dice`
        : state.diceValue
          ? `${activePlayer.name} rolled ${state.diceValue}`
          : `${activePlayer.name}'s turn`
    );

    renderDiceFace(dom.diceSvg, state.diceValue, meta.hex);
    renderCornerCards(state, { myUserId, onlineUserIds, secondsLeft });
  }

  function openPodium(state, { isOnline = false, isHost = true } = {}) {
    dom.podiumList.innerHTML = '';
    for (const entry of state.rankings) {
      const li = document.createElement('li');
      li.className = 'podium-item';

      const left = document.createElement('div');
      left.className = 'podium-left';

      const dot = document.createElement('span');
      dot.className = `colour-dot bg-${entry.colour}`;

      const label = document.createElement('strong');
      label.textContent = `${ordinal(entry.rank)} · ${entry.name}`;

      left.appendChild(dot);
      left.appendChild(label);

      const status = document.createElement('span');
      status.className = `rank-tag${entry.reason === 'forfeited' ? ' forfeit' : ''}`;
      status.textContent = entry.reason === 'forfeited' ? 'Forfeited' : 'Finished';

      li.appendChild(left);
      li.appendChild(status);
      dom.podiumList.appendChild(li);
    }

    if (isOnline) {
      dom.podiumExitBtn.textContent = 'Leave Room';
      dom.playAgainBtn.textContent = 'Rematch (Same Room)';
      dom.playAgainBtn.classList.toggle('hidden', !isHost);
      dom.podiumWaitNote.classList.toggle('hidden', isHost);
    } else {
      dom.podiumExitBtn.textContent = 'Setup Screen';
      dom.playAgainBtn.textContent = 'Play Again';
      dom.playAgainBtn.classList.remove('hidden');
      dom.podiumWaitNote.classList.add('hidden');
    }

    if (!dom.podiumModal.open) {
      dom.podiumModal.showModal();
    }
  }

  function notifyMoveOutcome(movingPlayer, outcome, { skipCapture = false } = {}) {
    if (outcome.capturedTokens?.length > 0 && !skipCapture) {
      playSound('capture');
      showToast(`${movingPlayer.name} captured — Bonus roll!`);
    } else if (outcome.encounteredBlockade) {
      showToast('Protected blockade — no capture');
    } else if (outcome.toProgress === FINISH_PROGRESS) {
      playSound('finish');
      if (outcome.playerFinished) {
        showToast(`${movingPlayer.name} finished all 4 tokens!`);
      } else {
        showToast('Token reached Home — Bonus roll!');
      }
    }
  }

  async function playMoveAnimation(preMoveState, movingPlayer, tokenIndex, outcome) {
    renderMovePreviews(dom.boardSvg, preMoveState, { legalMoves: [] });

    await animateTokenPath(outcome.steps, (progress) => {
      renderTokens(dom.boardSvg, preMoveState, {
        currentPlayerId: null,
        movableIndices: new Set(),
        overrideCoord: { playerId: movingPlayer.id, tokenIndex, progress },
      });
    });

    if (outcome.capturedTokens?.length > 0) {
      playSound('capture');
      showToast(`${movingPlayer.name} captured — Bonus roll!`);
      await wait(70);

      const flights = outcome.capturedTokens
        .map((cap) => {
          const victim = preMoveState.players.find((p) => p.id === cap.playerId);
          if (!victim) return null;
          const fromProg = victim.tokens[cap.tokenIndex];
          return {
            playerId: cap.playerId,
            tokenIndex: cap.tokenIndex,
            fromCoord: getBoardCoordForProgress(cap.colour, cap.tokenIndex, fromProg),
            toCoord: YARD_SLOT_COORDS[cap.colour][cap.tokenIndex],
          };
        })
        .filter(Boolean);

      await animateCaptureReturn(flights, (flightPositions) => {
        renderTokens(dom.boardSvg, preMoveState, {
          currentPlayerId: null,
          movableIndices: new Set(),
          overridePositions: [
            { playerId: movingPlayer.id, tokenIndex, progress: outcome.toProgress },
            ...flightPositions,
          ],
        });
      });
    }
  }

  return {
    dom,
    showToast,
    showCornerReaction,
    setHoveredToken,
    bindReactionPicker,
    updateTimerBar,
    render,
    openPodium,
    notifyMoveOutcome,
    playMoveAnimation,
  };
}

function initLocalMode(presenter) {
  let state = loadOrCreateLocalState();
  let isBusy = false;
  let secondsLeft = state.turnDurationSeconds;
  let timerIntervalId = null;

  function renderCurrent() {
    presenter.render(state, { isBusy, canAct: true, secondsLeft });
  }

  function resetTimer() {
    secondsLeft = state.turnDurationSeconds;
    presenter.updateTimerBar(state, secondsLeft);
  }

  function stopTimerLoop() {
    if (timerIntervalId !== null) {
      clearInterval(timerIntervalId);
      timerIntervalId = null;
    }
  }

  function handleTurnTimeout() {
    if (isBusy || state.status !== 'playing') return;
    const timedOutPlayer = getCurrentPlayer(state);
    const { state: nextState, outcome } = applyTurnTimeout(state);
    state = nextState;
    saveLocalState(state);

    playSound('forfeit');
    if (outcome.forfeited) {
      presenter.showToast(`${timedOutPlayer.name} missed ${MAX_MISSED_TURNS} turns — Forfeited!`);
    } else {
      presenter.showToast(`${timedOutPlayer.name} timed out (${outcome.missedTurns}/${MAX_MISSED_TURNS})`);
    }

    renderCurrent();
    if (outcome.gameFinished) {
      stopTimerLoop();
      playSound('win');
      presenter.openPodium(state, { isOnline: false });
    } else {
      resetTimer();
    }
  }

  function startTimerLoop() {
    stopTimerLoop();
    if (!state.timerEnabled) {
      presenter.updateTimerBar(state, secondsLeft);
      return;
    }
    resetTimer();
    timerIntervalId = setInterval(() => {
      if (isBusy || state.status !== 'playing') return;
      secondsLeft -= 1;
      presenter.updateTimerBar(state, secondsLeft);
      if (secondsLeft <= 0) handleTurnTimeout();
    }, 1000);
  }

  async function executeMove(tokenIndex) {
    if (isBusy || state.status !== 'playing' || state.phase !== 'MOVE') return;
    isBusy = true;
    renderCurrent();

    const movingPlayer = getCurrentPlayer(state);
    const { state: nextState, outcome } = applyMove(state, tokenIndex);
    await presenter.playMoveAnimation(state, movingPlayer, tokenIndex, outcome);

    state = nextState;
    saveLocalState(state);
    isBusy = false;

    presenter.notifyMoveOutcome(movingPlayer, outcome, { skipCapture: true });
    renderCurrent();

    if (outcome.gameFinished) {
      stopTimerLoop();
      playSound('win');
      presenter.openPodium(state, { isOnline: false });
    } else {
      resetTimer();
    }
  }

  async function handleRoll() {
    if (isBusy || state.status !== 'playing' || state.phase !== 'ROLL') return;
    isBusy = true;

    const currentPlayer = getCurrentPlayer(state);
    const meta = COLOUR_META[currentPlayer.colour];
    const rolledValue = rollSixSidedDie();

    presenter.dom.rollDiceBtn.disabled = true;
    presenter.dom.rollDiceBtn.classList.remove('is-clickable');
    await animateDiceRoll(presenter.dom.rollDiceBtn, presenter.dom.diceSvg, rolledValue, meta.hex);

    const { state: nextState, outcome } = applyRoll(state, rolledValue);

    if (outcome.type === 'THREE_SIXES_FORFEIT') {
      playSound('forfeit');
      presenter.showToast(`${currentPlayer.name} rolled three 6s — Turn forfeited!`);
      await wait(700);
      state = nextState;
      saveLocalState(state);
      isBusy = false;
      renderCurrent();
      resetTimer();
      return;
    }

    if (outcome.type === 'NO_MOVES_PASS') {
      presenter.showToast(`${currentPlayer.name} rolled ${rolledValue} — No moves`);
      await wait(550);
      state = nextState;
      saveLocalState(state);
      isBusy = false;
      renderCurrent();
      resetTimer();
      return;
    }

    state = nextState;
    saveLocalState(state);
    renderCurrent();

    if (outcome.autoMoveTokenIndex !== null) {
      await wait(380);
      isBusy = false;
      await executeMove(outcome.autoMoveTokenIndex);
      return;
    }

    isBusy = false;
    renderCurrent();
  }

  function restartMatch() {
    if (presenter.dom.podiumModal.open) presenter.dom.podiumModal.close();
    isBusy = false;
    state = createGameState(loadMatchConfig());
    saveLocalState(state);
    renderCurrent();
    startTimerLoop();
    presenter.showToast('New match started!');
  }

  presenter.dom.rollDiceBtn.addEventListener('click', handleRoll);
  bindTokenSelection(presenter.dom.boardSvg, executeMove, presenter.setHoveredToken);
  presenter.dom.restartGameBtn.addEventListener('click', restartMatch);
  presenter.dom.playAgainBtn.addEventListener('click', restartMatch);
  presenter.bindReactionPicker((emoji) => {
    const active = getCurrentPlayer(state);
    if (active) presenter.showCornerReaction(active.colour, emoji);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    if (presenter.dom.rulesModal.open || presenter.dom.podiumModal.open) return;
    if (event.target.closest('button, a, input, [role="button"]')) return;
    if (state.phase === 'ROLL' && !isBusy && state.status === 'playing') {
      event.preventDefault();
      handleRoll();
    }
  });

  renderCurrent();
  startTimerLoop();
}

async function initOnlineMode(presenter, code) {
  presenter.dom.modeLabel.textContent = `Room: ${code}`;
  presenter.dom.restartGameBtn.textContent = 'Leave';
  presenter.dom.copyRoomBtn.classList.remove('hidden');

  let session;
  try {
    session = await ensureAnonymousSession();
  } catch (err) {
    presenter.showToast(err.message || 'Authentication failed.');
    return;
  }

  const myUserId = session.user.id;
  let room = null;
  let state = null;
  let highestVersion = 0;
  let isAnimating = false;
  let isRequestPending = false;
  let timeoutClaimedVersion = null;
  let lastReactionTs = 0;
  let onlineUserIds = new Set([myUserId]);
  let subscription = null;
  let updateQueue = Promise.resolve();

  function returnToLobbyForRematch() {
    subscription?.unsubscribe();
    window.location.href = `lobby.html?room=${encodeURIComponent(code)}`;
  }

  presenter.dom.copyRoomBtn.addEventListener('click', async () => {
    const url = buildInviteUrl(code);
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: `Ludo Room ${code}`, url });
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      presenter.showToast('Invite link copied!');
    } catch {
      presenter.showToast(`Room code: ${code}`);
    }
  });

  function computeSecondsLeft() {
    if (!room?.turn_deadline_at || !state?.timerEnabled) {
      return state?.turnDurationSeconds ?? 30;
    }
    return Math.max(0, Math.ceil((Date.parse(room.turn_deadline_at) - Date.now()) / 1000));
  }

  function renderOnlineState() {
    if (!state) return;
    const isMyTurn = state.status === 'playing' && getCurrentPlayer(state).id === myUserId;
    presenter.render(state, {
      isBusy: isAnimating || isRequestPending,
      canAct: isMyTurn,
      myUserId,
      onlineUserIds,
      secondsLeft: computeSecondsLeft(),
    });
  }

  async function applyIncomingRoom(newRoom) {
    if (!newRoom) return;
    if (newRoom.status === 'lobby') {
      returnToLobbyForRematch();
      return;
    }
    if (newRoom.state_version <= highestVersion) return;

    const prevVersion = highestVersion;
    const prevState = state;
    highestVersion = newRoom.state_version;
    room = newRoom;
    const nextState = newRoom.state;
    const outcome = newRoom.last_outcome;

    // On initial load or multi-version catch-up after reconnect, snap directly to latest state.
    const shouldAnimate = prevState && newRoom.state_version === prevVersion + 1 && outcome;
    if (shouldAnimate) {
      isAnimating = true;
      renderOnlineState();

      if (outcome.type === 'ROLLED') {
        const actor = prevState.players.find((p) => p.id === outcome.playerId);
        const hex = COLOUR_META[actor?.colour || 'red'].hex;
        await animateDiceRoll(presenter.dom.rollDiceBtn, presenter.dom.diceSvg, outcome.dice, hex);
      } else if (outcome.type === 'ROLL_AND_AUTO_MOVE') {
        const actor = prevState.players.find((p) => p.id === outcome.moveOutcome.playerId);
        const hex = COLOUR_META[actor?.colour || 'red'].hex;
        await animateDiceRoll(presenter.dom.rollDiceBtn, presenter.dom.diceSvg, outcome.dice, hex);
        await wait(380);
        if (actor) {
          await presenter.playMoveAnimation(
            prevState,
            actor,
            outcome.moveOutcome.tokenIndex,
            outcome.moveOutcome
          );
          presenter.notifyMoveOutcome(actor, outcome.moveOutcome, { skipCapture: true });
        }
      } else if (outcome.type === 'MOVED') {
        const actor = prevState.players.find((p) => p.id === outcome.playerId);
        if (actor) {
          await presenter.playMoveAnimation(prevState, actor, outcome.tokenIndex, outcome);
          presenter.notifyMoveOutcome(actor, outcome, { skipCapture: true });
        }
      } else if (outcome.type === 'THREE_SIXES_FORFEIT') {
        const actor = prevState.players.find((p) => p.id === outcome.playerId);
        const hex = COLOUR_META[actor?.colour || 'red'].hex;
        await animateDiceRoll(presenter.dom.rollDiceBtn, presenter.dom.diceSvg, 6, hex);
        playSound('forfeit');
        presenter.showToast(`${actor?.name || 'Player'} rolled three 6s — Turn forfeited!`);
        await wait(550);
      } else if (outcome.type === 'NO_MOVES_PASS') {
        const actor = prevState.players.find((p) => p.id === outcome.playerId);
        const hex = COLOUR_META[actor?.colour || 'red'].hex;
        await animateDiceRoll(presenter.dom.rollDiceBtn, presenter.dom.diceSvg, outcome.dice, hex);
        presenter.showToast(`${actor?.name || 'Player'} rolled ${outcome.dice} — No moves`);
        await wait(450);
      } else if (outcome.type === 'TURN_TIMEOUT') {
        playSound('forfeit');
        const actor = prevState.players.find((p) => p.id === outcome.playerId);
        presenter.showToast(
          outcome.forfeited
            ? `${actor?.name || 'Player'} missed 4 turns — Forfeited!`
            : `${actor?.name || 'Player'} timed out (${outcome.missedTurns}/${MAX_MISSED_TURNS})`
        );
      } else if (outcome.type === 'PLAYER_FORFEITED_LEAVE') {
        playSound('forfeit');
        const actor = prevState.players.find((p) => p.id === outcome.playerId);
        presenter.showToast(`${actor?.name || 'Player'} left the match.`);
      }
    }

    state = nextState;
    isAnimating = false;
    renderOnlineState();

    if (state.status === 'finished') {
      playSound('win');
      presenter.openPodium(state, {
        isOnline: true,
        isHost: room.host_user_id === myUserId,
      });
    }
  }

  function enqueueRoomUpdate(newRoom) {
    if (newRoom?.status === 'lobby') {
      returnToLobbyForRematch();
      return;
    }
    updateQueue = updateQueue.then(() => applyIncomingRoom(newRoom)).catch(() => {
      isAnimating = false;
      renderOnlineState();
    });
  }

  async function reconcileFromServer() {
    try {
      const res = await getRoomByCode(code);
      if (res.isMember && res.room) {
        if (res.room.status === 'lobby') {
          returnToLobbyForRematch();
          return;
        }
        if (res.room.state) {
          enqueueRoomUpdate(res.room);
        }
      }
    } catch {
      // Ignore transient network errors while offline.
    }
  }

  async function handleOnlineRoll() {
    if (isAnimating || isRequestPending || !state || state.status !== 'playing' || state.phase !== 'ROLL') return;
    if (getCurrentPlayer(state).id !== myUserId) return;

    isRequestPending = true;
    presenter.dom.rollDiceBtn.classList.add('rolling');
    presenter.dom.rollDiceBtn.classList.remove('is-clickable');
    presenter.dom.rollDiceBtn.disabled = true;

    try {
      const res = await rollDiceOnline({ roomId: room.id, expectedVersion: room.state_version });
      if (res.room) enqueueRoomUpdate(res.room);
    } catch (err) {
      presenter.showToast(err.message);
      await reconcileFromServer();
    } finally {
      presenter.dom.rollDiceBtn.classList.remove('rolling');
      isRequestPending = false;
      renderOnlineState();
    }
  }

  async function handleOnlineMove(tokenIndex) {
    if (isAnimating || isRequestPending || !state || state.status !== 'playing' || state.phase !== 'MOVE') return;
    if (getCurrentPlayer(state).id !== myUserId) return;

    isRequestPending = true;
    renderOnlineState();
    try {
      const res = await moveTokenOnline({
        roomId: room.id,
        tokenIndex,
        expectedVersion: room.state_version,
      });
      if (res.room) enqueueRoomUpdate(res.room);
    } catch (err) {
      presenter.showToast(err.message);
      await reconcileFromServer();
    } finally {
      isRequestPending = false;
      renderOnlineState();
    }
  }

  try {
    const initial = await getRoomByCode(code);
    if (!initial.isMember) {
      if (initial.roomSummary?.status === 'lobby') {
        returnToLobbyForRematch();
        return;
      }
      presenter.showToast('You are not a participant in this room.');
      return;
    }

    if (initial.room.status === 'lobby') {
      returnToLobbyForRematch();
      return;
    }

    room = initial.room;
    state = initial.room.state;
    highestVersion = initial.room.state_version;
    renderOnlineState();
    if (state.status === 'finished') {
      presenter.openPodium(state, {
        isOnline: true,
        isHost: room.host_user_id === myUserId,
      });
    }
  } catch (err) {
    presenter.showToast(err.message || 'Could not load online match.');
    return;
  }

  const me = state.players.find((p) => p.id === myUserId);
  subscription = subscribeToRoom({
    roomId: room.id,
    userId: myUserId,
    displayName: me?.name || 'Player',
    onRoomUpdate: enqueueRoomUpdate,
    onPresenceChange: (onlineSet) => {
      onlineUserIds = onlineSet;
      renderOnlineState();
    },
    onReaction: (payload) => {
      const sender = state?.players.find((p) => p.id === payload.userId);
      const colour = sender?.colour || payload.colour;
      if (colour && payload.emoji) {
        presenter.showCornerReaction(colour, payload.emoji);
      }
    },
  });

  presenter.bindReactionPicker(async (emoji) => {
    const now = Date.now();
    if (now - lastReactionTs < 1000) return;
    lastReactionTs = now;

    const myPlayer = state?.players.find((p) => p.id === myUserId);
    if (!myPlayer) return;
    presenter.showCornerReaction(myPlayer.colour, emoji);
    try {
      await subscription?.sendReaction({ colour: myPlayer.colour, emoji });
    } catch {
      // Ignore transient broadcast failures.
    }
  });

  const timerLoop = setInterval(async () => {
    if (!state || state.status !== 'playing' || !state.timerEnabled || !room?.turn_deadline_at) {
      return;
    }
    const left = computeSecondsLeft();
    presenter.updateTimerBar(state, left);

    if (left <= 0 && !isAnimating && !isRequestPending && timeoutClaimedVersion !== room.state_version) {
      timeoutClaimedVersion = room.state_version;
      try {
        const res = await claimTurnTimeoutOnline({
          roomId: room.id,
          expectedVersion: room.state_version,
        });
        if (res?.room) {
          enqueueRoomUpdate(res.room);
        }
      } catch {
        timeoutClaimedVersion = null;
      }
    }
  }, 500);

  presenter.dom.rollDiceBtn.addEventListener('click', handleOnlineRoll);
  bindTokenSelection(presenter.dom.boardSvg, handleOnlineMove, presenter.setHoveredToken);

  async function exitOnlineMatch(confirmIfActive) {
    if (confirmIfActive && state?.status === 'playing') {
      const confirmed = window.confirm('Leave this active match? Leaving counts as a forfeit.');
      if (!confirmed) return;
    }
    try {
      await leaveRoom({ roomId: room.id });
    } catch {
      // Ignore leave errors on exit.
    }
    clearInterval(timerLoop);
    subscription?.unsubscribe();
    window.location.href = '../index.html';
  }

  presenter.dom.restartGameBtn.addEventListener('click', () => exitOnlineMatch(true));

  presenter.dom.podiumExitBtn.addEventListener('click', (event) => {
    event.preventDefault();
    exitOnlineMatch(false);
  });

  presenter.dom.backHomeBtn.addEventListener('click', (event) => {
    if (state?.status === 'finished') {
      event.preventDefault();
      exitOnlineMatch(false);
    }
  });

  presenter.dom.playAgainBtn.addEventListener('click', async () => {
    presenter.dom.playAgainBtn.disabled = true;
    presenter.dom.playAgainBtn.textContent = 'Returning to Lobby...';
    try {
      await requestRematch({ roomId: room.id });
      returnToLobbyForRematch();
    } catch (err) {
      presenter.showToast(err.message || 'Could not start rematch.');
      presenter.dom.playAgainBtn.disabled = false;
      presenter.dom.playAgainBtn.textContent = 'Rematch (Same Room)';
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    if (presenter.dom.rulesModal.open || presenter.dom.podiumModal.open) return;
    if (event.target.closest('button, a, input, [role="button"]')) return;
    if (
      state?.status === 'playing' &&
      state.phase === 'ROLL' &&
      !isAnimating &&
      !isRequestPending &&
      getCurrentPlayer(state).id === myUserId
    ) {
      event.preventDefault();
      handleOnlineRoll();
    }
  });

  window.addEventListener('focus', reconcileFromServer);
  window.addEventListener('online', reconcileFromServer);
}

/**
 * Initialize the match view in either Pass & Play (?mode=local) or Online (?mode=online&room=CODE).
 */
export function initGameView() {
  bindRulesModal();
  const presenter = createMatchPresenter();
  const params = new URLSearchParams(window.location.search);
  const mode = params.get('mode');
  const roomCode = normalizeRoomCode(params.get('room'));

  if (mode === 'online' && roomCode) {
    initOnlineMode(presenter, roomCode);
  } else {
    initLocalMode(presenter);
  }
}
