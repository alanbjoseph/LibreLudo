import {
  COLOURS,
  COLOUR_META,
  FINISH_PROGRESS,
  MAX_MISSED_TURNS,
  defaultColoursForCount,
} from '../game/rules.js';
import { rollSixSidedDie } from '../game/dice.js';
import {
  applyMove,
  applyRoll,
  applyTurnTimeout,
  createGameState,
  getCurrentPlayer,
  getLegalMovesForCurrentPlayer,
} from '../game/engine.js';
import { ensureAnonymousSession } from '../services/supabase.js';
import { buildInviteUrl, getRoomByCode, leaveRoom, normalizeRoomCode } from '../services/rooms.js';
import {
  claimTurnTimeoutOnline,
  moveTokenOnline,
  rollDiceOnline,
  subscribeToRoom,
} from '../services/multiplayer.js';
import { highlightActiveYard, renderBoard, renderDiceFace } from './board.js';
import { bindTokenSelection, renderTokens } from './tokens.js';
import {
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
    soundToggleBtn: document.getElementById('sound-toggle-btn'),
    restartGameBtn: document.getElementById('restart-game-btn'),
    modeLabel: document.getElementById('match-mode-label'),
    copyRoomBtn: document.getElementById('copy-room-btn'),
    podiumModal: document.getElementById('podium-modal'),
    podiumList: document.getElementById('podium-list'),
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

    highlightActiveYard(dom.boardSvg, state.status === 'playing' ? activePlayer.colour : null);
    renderTokens(dom.boardSvg, state, {
      currentPlayerId: allowSelection ? activePlayer.id : null,
      movableIndices: allowSelection ? movableIndices : new Set(),
      overrideCoord,
    });

    // Keep the dice full-color & active throughout the active player's turn (ROLL through MOVE),
    // and only fade/disable visually when waiting on another player online or after game over.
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

  function openPodium(state) {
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

    if (!dom.podiumModal.open) {
      dom.podiumModal.showModal();
    }
  }

  function notifyMoveOutcome(movingPlayer, outcome) {
    if (outcome.capturedTokens?.length > 0) {
      playSound('capture');
      showToast(`${movingPlayer.name} captured — Bonus roll!`);
    } else if (outcome.encounteredBlockade) {
      showToast('Protected blockade — no capture');
    } else if (outcome.toProgress === FINISH_PROGRESS) {
      playSound('finish');
      if (outcome.playerFinished) {
        showToast(`${movingPlayer.name} finished all 4 tokens!`);
      } else {
        showToast('Token reached Home!');
      }
    }
  }

  async function playMoveAnimation(preMoveState, playerId, tokenIndex, steps) {
    await animateTokenPath(steps, (progress) => {
      renderTokens(dom.boardSvg, preMoveState, {
        currentPlayerId: null,
        movableIndices: new Set(),
        overrideCoord: { playerId, tokenIndex, progress },
      });
    });
  }

  return {
    dom,
    showToast,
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
      presenter.openPodium(state);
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
    await presenter.playMoveAnimation(state, movingPlayer.id, tokenIndex, outcome.steps);

    state = nextState;
    saveLocalState(state);
    isBusy = false;

    presenter.notifyMoveOutcome(movingPlayer, outcome);
    renderCurrent();

    if (outcome.gameFinished) {
      stopTimerLoop();
      playSound('win');
      presenter.openPodium(state);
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

    if (outcome.type === 'NO_MOVES_BONUS_SIX' || outcome.type === 'NO_MOVES_PASS') {
      const bonus = outcome.type === 'NO_MOVES_BONUS_SIX';
      presenter.showToast(
        bonus
          ? `${currentPlayer.name} rolled 6 (no moves) — Bonus roll!`
          : `${currentPlayer.name} rolled ${rolledValue} — No moves`
      );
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
  bindTokenSelection(presenter.dom.boardSvg, executeMove);
  presenter.dom.restartGameBtn.addEventListener('click', restartMatch);
  presenter.dom.playAgainBtn.addEventListener('click', restartMatch);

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
  presenter.dom.playAgainBtn.textContent = 'New Room';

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
  let onlineUserIds = new Set([myUserId]);
  let subscription = null;
  let updateQueue = Promise.resolve();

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
    if (!newRoom || newRoom.state_version <= highestVersion) return;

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
        await presenter.playMoveAnimation(
          prevState,
          outcome.moveOutcome.playerId,
          outcome.moveOutcome.tokenIndex,
          outcome.moveOutcome.steps
        );
        if (actor) presenter.notifyMoveOutcome(actor, outcome.moveOutcome);
      } else if (outcome.type === 'MOVED') {
        const actor = prevState.players.find((p) => p.id === outcome.playerId);
        await presenter.playMoveAnimation(prevState, outcome.playerId, outcome.tokenIndex, outcome.steps);
        if (actor) presenter.notifyMoveOutcome(actor, outcome);
      } else if (outcome.type === 'THREE_SIXES_FORFEIT') {
        const actor = prevState.players.find((p) => p.id === outcome.playerId);
        const hex = COLOUR_META[actor?.colour || 'red'].hex;
        await animateDiceRoll(presenter.dom.rollDiceBtn, presenter.dom.diceSvg, 6, hex);
        playSound('forfeit');
        presenter.showToast(`${actor?.name || 'Player'} rolled three 6s — Turn forfeited!`);
        await wait(550);
      } else if (outcome.type === 'NO_MOVES_BONUS_SIX' || outcome.type === 'NO_MOVES_PASS') {
        const actor = prevState.players.find((p) => p.id === outcome.playerId);
        const hex = COLOUR_META[actor?.colour || 'red'].hex;
        await animateDiceRoll(presenter.dom.rollDiceBtn, presenter.dom.diceSvg, outcome.dice, hex);
        presenter.showToast(
          outcome.type === 'NO_MOVES_BONUS_SIX'
            ? `${actor?.name || 'Player'} rolled 6 (no moves) — Bonus roll!`
            : `${actor?.name || 'Player'} rolled ${outcome.dice} — No moves`
        );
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
      presenter.openPodium(state);
    }
  }

  function enqueueRoomUpdate(newRoom) {
    updateQueue = updateQueue.then(() => applyIncomingRoom(newRoom)).catch(() => {
      isAnimating = false;
      renderOnlineState();
    });
  }

  async function reconcileFromServer() {
    try {
      const res = await getRoomByCode(code);
      if (res.isMember && res.room?.state) {
        enqueueRoomUpdate(res.room);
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
        window.location.href = `lobby.html?room=${encodeURIComponent(code)}`;
        return;
      }
      presenter.showToast('You are not a participant in this room.');
      return;
    }

    if (initial.room.status === 'lobby') {
      window.location.href = `lobby.html?room=${encodeURIComponent(code)}`;
      return;
    }

    room = initial.room;
    state = initial.room.state;
    highestVersion = initial.room.state_version;
    renderOnlineState();
    if (state.status === 'finished') {
      presenter.openPodium(state);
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
  bindTokenSelection(presenter.dom.boardSvg, handleOnlineMove);

  presenter.dom.restartGameBtn.addEventListener('click', async () => {
    if (state?.status === 'playing') {
      const confirmed = window.confirm('Leave this active match? Leaving counts as a forfeit.');
      if (!confirmed) return;
      try {
        await leaveRoom({ roomId: room.id });
      } catch {
        // Ignore leave errors on exit.
      }
    }
    clearInterval(timerLoop);
    subscription?.unsubscribe();
    window.location.href = '../index.html';
  });

  presenter.dom.playAgainBtn.addEventListener('click', () => {
    clearInterval(timerLoop);
    subscription?.unsubscribe();
    window.location.href = '../index.html';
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
