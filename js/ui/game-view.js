import {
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
    diceBtnLabel: document.getElementById('dice-btn-label'),
    diceReadout: document.getElementById('dice-readout'),
    diceHint: document.getElementById('dice-hint'),
    turnColourDot: document.getElementById('turn-colour-dot'),
    turnPlayerName: document.getElementById('turn-player-name'),
    turnInstruction: document.getElementById('turn-instruction'),
    sixStreakPill: document.getElementById('six-streak-pill'),
    timerRow: document.getElementById('turn-timer-row'),
    timerFill: document.getElementById('turn-timer-fill'),
    timerText: document.getElementById('turn-timer-text'),
    playersPanel: document.getElementById('players-panel'),
    eventLog: document.getElementById('event-log'),
    eventToast: document.getElementById('event-toast'),
    soundToggleBtn: document.getElementById('sound-toggle-btn'),
    restartGameBtn: document.getElementById('restart-game-btn'),
    modeLabel: document.getElementById('match-mode-label'),
    copyRoomBtn: document.getElementById('copy-room-btn'),
    podiumModal: document.getElementById('podium-modal'),
    podiumList: document.getElementById('podium-list'),
    playAgainBtn: document.getElementById('play-again-btn'),
    rulesModal: document.getElementById('rules-modal'),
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
    }, 2400);
  }

  function updateTimerBar(state, secondsLeft) {
    if (!state?.timerEnabled || state.status !== 'playing') {
      dom.timerRow.classList.add('hidden');
      return;
    }

    dom.timerRow.classList.remove('hidden');
    const clamped = Math.max(0, secondsLeft);
    const ratio = clamped / state.turnDurationSeconds;
    dom.timerFill.style.width = `${(ratio * 100).toFixed(1)}%`;
    dom.timerFill.classList.toggle('warn', clamped <= 10 && clamped > 5);
    dom.timerFill.classList.toggle('danger', clamped <= 5);
    dom.timerText.textContent = `${clamped}s`;
  }

  function renderPlayers(state, { myUserId = null, onlineUserIds = null } = {}) {
    const activePlayer = getCurrentPlayer(state);
    dom.playersPanel.innerHTML = '';

    for (const player of state.players) {
      const card = document.createElement('div');
      const isActive = state.status === 'playing' && activePlayer.id === player.id;
      card.className = `player-card${isActive ? ' active' : ''}${player.forfeited ? ' forfeited' : ''}`;

      const left = document.createElement('div');
      left.className = 'player-card-left';

      const dot = document.createElement('span');
      dot.className = `colour-dot bg-${player.colour}`;

      const textBox = document.createElement('div');
      const nameEl = document.createElement('div');
      nameEl.className = 'player-card-name';
      nameEl.textContent = myUserId && player.id === myUserId ? `${player.name} (You)` : player.name;

      if (onlineUserIds) {
        const presenceDot = document.createElement('span');
        const isOnline = onlineUserIds.has(player.id);
        presenceDot.className = `presence-dot ${isOnline ? 'online' : 'offline'}`;
        presenceDot.title = isOnline ? 'Connected' : 'Disconnected';
        nameEl.appendChild(presenceDot);
      }

      const metaEl = document.createElement('div');
      metaEl.className = 'player-card-meta';
      if (player.forfeited) {
        metaEl.textContent = 'Forfeited';
      } else if (player.finished) {
        metaEl.textContent = 'Finished all 4';
      } else if (state.timerEnabled && player.missedTurns > 0) {
        metaEl.textContent = `Missed ${player.missedTurns}/${MAX_MISSED_TURNS}`;
      } else {
        metaEl.textContent = COLOUR_META[player.colour].label;
      }

      textBox.appendChild(nameEl);
      textBox.appendChild(metaEl);
      left.appendChild(dot);
      left.appendChild(textBox);

      const right = document.createElement('div');
      right.className = 'player-card-right';

      if (player.rank !== null) {
        const tag = document.createElement('span');
        tag.className = `rank-tag${player.forfeited ? ' forfeit' : ''}`;
        tag.textContent = player.forfeited ? `${ordinal(player.rank)} · Forfeit` : ordinal(player.rank);
        right.appendChild(tag);
      } else {
        const pips = document.createElement('div');
        pips.className = 'token-pips';
        const finishedCount = player.tokens.filter((p) => p === FINISH_PROGRESS).length;
        for (let i = 0; i < 4; i += 1) {
          const pip = document.createElement('span');
          pip.className = `token-pip${i < finishedCount ? ` done-${player.colour}` : ''}`;
          pips.appendChild(pip);
        }
        right.appendChild(pips);
      }

      card.appendChild(left);
      card.appendChild(right);
      dom.playersPanel.appendChild(card);
    }
  }

  function renderLog(state) {
    dom.eventLog.innerHTML = '';
    for (const entry of state.events.slice(0, 10)) {
      const li = document.createElement('li');
      li.textContent = entry;
      dom.eventLog.appendChild(li);
    }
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

    dom.turnColourDot.style.backgroundColor = meta.hex;
    const isMine = !myUserId || activePlayer.id === myUserId;
    dom.turnPlayerName.textContent =
      state.status === 'finished'
        ? 'Match Finished'
        : myUserId && isMine
          ? 'Your Turn'
          : `${activePlayer.name}'s Turn`;

    if (state.consecutiveSixes > 0 && state.status === 'playing') {
      dom.sixStreakPill.textContent = `6s: ${state.consecutiveSixes}/3`;
      dom.sixStreakPill.classList.remove('hidden');
    } else {
      dom.sixStreakPill.classList.add('hidden');
    }

    if (state.status === 'finished') {
      dom.turnInstruction.textContent = 'All rankings finalized';
      dom.rollDiceBtn.disabled = true;
      dom.diceBtnLabel.textContent = 'Finished';
      dom.diceReadout.textContent = 'Game Over';
      dom.diceHint.textContent = 'Check final standings';
    } else if (state.phase === 'ROLL') {
      if (canAct) {
        dom.turnInstruction.textContent = 'Roll the dice to take your turn';
        dom.rollDiceBtn.disabled = isBusy;
        dom.diceBtnLabel.textContent = 'Roll Dice';
        dom.diceReadout.textContent = isBusy ? 'Rolling...' : 'Ready to roll';
        dom.diceHint.textContent = 'Press Space or tap die';
      } else {
        dom.turnInstruction.textContent = `Waiting for ${activePlayer.name} to roll`;
        dom.rollDiceBtn.disabled = true;
        dom.diceBtnLabel.textContent = 'Wait';
        dom.diceReadout.textContent = `${activePlayer.name}'s roll`;
        dom.diceHint.textContent = 'Synced live via Supabase';
      }
    } else {
      dom.rollDiceBtn.disabled = true;
      dom.diceBtnLabel.textContent = `Rolled ${state.diceValue}`;
      if (canAct) {
        dom.turnInstruction.textContent = `Select a highlighted ${meta.label} token`;
        dom.diceReadout.textContent = `Pick 1 of ${legalMoves.length} moves`;
        dom.diceHint.textContent = 'Tap a glowing token on board';
      } else {
        dom.turnInstruction.textContent = `Waiting for ${activePlayer.name} to move`;
        dom.diceReadout.textContent = `${activePlayer.name} rolled ${state.diceValue}`;
        dom.diceHint.textContent = 'Choosing token...';
      }
    }

    renderDiceFace(dom.diceSvg, state.diceValue, meta.hex);
    renderPlayers(state, { myUserId, onlineUserIds });
    renderLog(state);
    updateTimerBar(state, secondsLeft);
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
      showToast(`${movingPlayer.name} captured an opponent — Bonus roll!`);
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
    await animateDiceRoll(presenter.dom.rollDiceBtn, presenter.dom.diceSvg, rolledValue, meta.hex);

    const { state: nextState, outcome } = applyRoll(state, rolledValue);

    if (outcome.type === 'THREE_SIXES_FORFEIT') {
      playSound('forfeit');
      presenter.showToast(`${currentPlayer.name} rolled three 6s — Turn forfeited!`);
      presenter.dom.diceReadout.textContent = '3rd 6! Turn forfeited';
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
          ? `${currentPlayer.name} rolled 6 (no legal moves) — Bonus roll!`
          : `${currentPlayer.name} rolled ${rolledValue} — No legal moves`
      );
      presenter.dom.diceReadout.textContent = bonus ? 'Rolled 6 · Bonus roll' : `Rolled ${rolledValue} · No moves`;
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
      presenter.dom.diceReadout.textContent = `Rolled ${rolledValue} · Auto-moving`;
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
  presenter.dom.restartGameBtn.textContent = 'Leave Match';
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
    try {
      await navigator.clipboard.writeText(buildInviteUrl(code));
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
        presenter.dom.diceReadout.textContent = `Rolled ${outcome.dice} · Auto-moving`;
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
    presenter.dom.rollDiceBtn.disabled = true;
    presenter.dom.diceReadout.textContent = 'Rolling...';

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

  // Load initial room state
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

  // Server-deadline timer ticker + automatic timeout claim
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
