import {
  COLOURS,
  COLOUR_META,
  FINISH_PROGRESS,
  MAX_CONSECUTIVE_SIXES,
  MAX_MISSED_TURNS,
  TOKENS_PER_PLAYER,
  TURN_DURATION_SECONDS,
} from './rules.js';
import { getLegalMoves, getStepSequence, resolveLanding } from './movement.js';

const MAX_EVENT_LOG = 30;

function cloneState(state) {
  return {
    ...state,
    players: state.players.map((p) => ({
      ...p,
      tokens: [...p.tokens],
    })),
    rankings: state.rankings.map((r) => ({ ...r })),
    forfeitedOrder: state.forfeitedOrder.map((f) => ({ ...f })),
    events: [...state.events],
  };
}

function appendEvent(state, message) {
  state.events.unshift(message);
  if (state.events.length > MAX_EVENT_LOG) {
    state.events.length = MAX_EVENT_LOG;
  }
}

function isPlayerActive(player) {
  return !player.finished && !player.forfeited;
}

function findNextActivePlayerIndex(players, fromIndex) {
  const total = players.length;
  for (let offset = 1; offset <= total; offset += 1) {
    const idx = (fromIndex + offset) % total;
    if (isPlayerActive(players[idx])) {
      return idx;
    }
  }
  return -1;
}

function advanceTurn(state) {
  const nextIndex = findNextActivePlayerIndex(state.players, state.currentTurnIndex);
  state.currentTurnIndex = nextIndex === -1 ? state.currentTurnIndex : nextIndex;
  state.diceValue = null;
  state.consecutiveSixes = 0;
  state.phase = 'ROLL';
}

function finalizeMatchIfReady(state) {
  const activePlayers = state.players.filter(isPlayerActive);
  if (activePlayers.length > 1) {
    return false;
  }

  if (activePlayers.length === 1) {
    const lastActive = activePlayers[0];
    const nextRank = state.rankings.length + 1;
    lastActive.finished = true;
    lastActive.rank = nextRank;
    state.rankings.push({
      playerId: lastActive.id,
      colour: lastActive.colour,
      name: lastActive.name,
      rank: nextRank,
      reason: 'finished',
    });
  }

  // Rank forfeited players below all finished players (later forfeits rank higher).
  const reversedForfeits = [...state.forfeitedOrder].reverse();
  for (const forfeitedEntry of reversedForfeits) {
    const nextRank = state.rankings.length + 1;
    state.rankings.push({
      ...forfeitedEntry,
      rank: nextRank,
      reason: 'forfeited',
    });
    const player = state.players.find((p) => p.id === forfeitedEntry.playerId);
    if (player) {
      player.rank = nextRank;
    }
  }

  state.status = 'finished';
  state.phase = 'GAME_OVER';
  state.diceValue = null;
  state.consecutiveSixes = 0;
  return true;
}

function markPlayerForfeited(state, player, logMessage) {
  player.forfeited = true;
  // Remove unfinished tokens from the active track so they cannot permanently blockade squares.
  player.tokens = player.tokens.map((prog) => (prog === FINISH_PROGRESS ? FINISH_PROGRESS : -1));
  state.forfeitedOrder.push({
    playerId: player.id,
    colour: player.colour,
    name: player.name,
  });
  appendEvent(state, logMessage);
}

/**
 * Create a fresh Classic Ludo match state sorted clockwise around the board.
 * @param {{ players: Array<{ id?: string, name: string, colour: string }>, timerEnabled?: boolean }} config
 */
export function createGameState({ players, timerEnabled = true }) {
  if (!Array.isArray(players) || players.length < 2 || players.length > 4) {
    throw new Error('Ludo requires between 2 and 4 players.');
  }

  const seenColours = new Set();
  const normalized = players.map((p, index) => {
    if (!COLOURS.includes(p.colour)) {
      throw new Error(`Invalid player colour: ${p.colour}`);
    }
    if (seenColours.has(p.colour)) {
      throw new Error(`Duplicate colour selected: ${p.colour}`);
    }
    seenColours.add(p.colour);
    const trimmedName = (p.name || '').trim() || COLOUR_META[p.colour].label;
    return {
      id: p.id || `p${index + 1}`,
      name: trimmedName,
      colour: p.colour,
      tokens: Array(TOKENS_PER_PLAYER).fill(-1),
      finished: false,
      forfeited: false,
      missedTurns: 0,
      rank: null,
    };
  });

  normalized.sort((a, b) => COLOURS.indexOf(a.colour) - COLOURS.indexOf(b.colour));

  const state = {
    version: 1,
    status: 'playing',
    phase: 'ROLL',
    timerEnabled: Boolean(timerEnabled),
    turnDurationSeconds: TURN_DURATION_SECONDS,
    currentTurnIndex: 0,
    diceValue: null,
    consecutiveSixes: 0,
    players: normalized,
    rankings: [],
    forfeitedOrder: [],
    events: [],
  };

  appendEvent(state, `Match started. ${normalized[0].name} rolls first.`);
  return state;
}

/**
 * Return the player whose turn is currently active.
 * @param {object} state
 */
export function getCurrentPlayer(state) {
  return state.players[state.currentTurnIndex];
}

/**
 * Return legal token moves for the current player during the MOVE phase.
 * @param {object} state
 */
export function getLegalMovesForCurrentPlayer(state) {
  if (state.status !== 'playing' || state.phase !== 'MOVE' || state.diceValue === null) {
    return [];
  }
  return getLegalMoves(getCurrentPlayer(state), state.diceValue);
}

/**
 * Apply a dice roll (1..6) for the current player and resolve consecutive sixes
 * and zero-move scenarios.
 * @param {object} state
 * @param {number} diceValue
 */
export function applyRoll(state, diceValue) {
  if (state.status !== 'playing' || state.phase !== 'ROLL') {
    throw new Error('Cannot roll dice outside the ROLL phase of an active match.');
  }
  if (!Number.isInteger(diceValue) || diceValue < 1 || diceValue > 6) {
    throw new Error(`Invalid dice value: ${diceValue}`);
  }

  const next = cloneState(state);
  const player = getCurrentPlayer(next);
  const nextSixes = diceValue === 6 ? next.consecutiveSixes + 1 : 0;

  if (nextSixes >= MAX_CONSECUTIVE_SIXES) {
    appendEvent(next, `${player.name} rolled a 3rd consecutive 6 — turn forfeited!`);
    advanceTurn(next);
    const nextPlayer = getCurrentPlayer(next);
    return {
      state: next,
      outcome: {
        type: 'THREE_SIXES_FORFEIT',
        dice: diceValue,
        playerId: player.id,
        nextPlayerId: nextPlayer.id,
      },
    };
  }

  const legalMoves = getLegalMoves(player, diceValue);

  if (legalMoves.length === 0) {
    if (diceValue === 6) {
      next.consecutiveSixes = nextSixes;
      next.diceValue = null;
      next.phase = 'ROLL';
      appendEvent(next, `${player.name} rolled 6 with no legal moves — bonus roll!`);
      return {
        state: next,
        outcome: {
          type: 'NO_MOVES_BONUS_SIX',
          dice: diceValue,
          playerId: player.id,
        },
      };
    }

    appendEvent(next, `${player.name} rolled ${diceValue} (no legal moves).`);
    advanceTurn(next);
    const nextPlayer = getCurrentPlayer(next);
    return {
      state: next,
      outcome: {
        type: 'NO_MOVES_PASS',
        dice: diceValue,
        playerId: player.id,
        nextPlayerId: nextPlayer.id,
      },
    };
  }

  next.diceValue = diceValue;
  next.consecutiveSixes = nextSixes;
  next.phase = 'MOVE';

  const autoMoveTokenIndex = legalMoves.length === 1 ? legalMoves[0].tokenIndex : null;
  return {
    state: next,
    outcome: {
      type: 'ROLLED',
      dice: diceValue,
      playerId: player.id,
      legalMoves,
      autoMoveTokenIndex,
    },
  };
}

/**
 * Execute a token move for the current player during the MOVE phase, resolving
 * captures, protected blockades, finishing rankings, and bonus rolls.
 * @param {object} state
 * @param {number} tokenIndex
 */
export function applyMove(state, tokenIndex) {
  if (state.status !== 'playing' || state.phase !== 'MOVE' || state.diceValue === null) {
    throw new Error('Cannot move a token outside the MOVE phase.');
  }

  const legalMoves = getLegalMovesForCurrentPlayer(state);
  const chosenMove = legalMoves.find((m) => m.tokenIndex === tokenIndex);
  if (!chosenMove) {
    throw new Error(`Illegal move for token ${tokenIndex} with roll ${state.diceValue}.`);
  }

  const next = cloneState(state);
  const player = getCurrentPlayer(next);
  const rolledSix = next.diceValue === 6;
  const steps = getStepSequence(chosenMove.fromProgress, chosenMove.toProgress);

  player.tokens[tokenIndex] = chosenMove.toProgress;

  const { capturedTokens, encounteredBlockade } = resolveLanding(
    next,
    player.id,
    chosenMove.toProgress
  );

  for (const cap of capturedTokens) {
    const victim = next.players.find((p) => p.id === cap.playerId);
    if (victim) {
      victim.tokens[cap.tokenIndex] = -1;
    }
  }

  let playerFinished = false;
  if (player.tokens.every((prog) => prog === FINISH_PROGRESS)) {
    const nextRank = next.rankings.length + 1;
    player.finished = true;
    player.rank = nextRank;
    playerFinished = true;
    next.rankings.push({
      playerId: player.id,
      colour: player.colour,
      name: player.name,
      rank: nextRank,
      reason: 'finished',
    });
  }

  const gameFinished = finalizeMatchIfReady(next);

  let bonusRollReason = null;
  if (!gameFinished) {
    if (playerFinished) {
      appendEvent(next, `${player.name} finished all 4 tokens (#${next.rankings.length})!`);
      advanceTurn(next);
    } else if (capturedTokens.length > 0 || rolledSix) {
      bonusRollReason = capturedTokens.length > 0 ? 'capture' : 'six';
      next.diceValue = null;
      next.phase = 'ROLL';
      if (capturedTokens.length > 0) {
        const victimNames = capturedTokens
          .map((c) => next.players.find((p) => p.id === c.playerId)?.name)
          .filter(Boolean)
          .join(', ');
        appendEvent(next, `${player.name} captured ${victimNames} — bonus roll!`);
      } else {
        appendEvent(next, `${player.name} rolled 6 — bonus roll!`);
      }
    } else {
      if (encounteredBlockade) {
        appendEvent(next, `${player.name} landed on a protected blockade (no capture).`);
      } else if (chosenMove.toProgress === FINISH_PROGRESS) {
        appendEvent(next, `${player.name} moved a token home!`);
      } else {
        appendEvent(next, `${player.name} moved ${chosenMove.steps} spaces.`);
      }
      advanceTurn(next);
    }
  } else {
    appendEvent(next, `Match complete! ${next.rankings[0].name} takes 1st place.`);
  }

  const nextPlayer = next.status === 'playing' ? getCurrentPlayer(next) : null;

  return {
    state: next,
    outcome: {
      type: 'MOVED',
      playerId: player.id,
      colour: player.colour,
      tokenIndex,
      fromProgress: chosenMove.fromProgress,
      toProgress: chosenMove.toProgress,
      steps,
      capturedTokens,
      encounteredBlockade,
      bonusRollReason,
      playerFinished,
      gameFinished,
      nextPlayerId: nextPlayer?.id || null,
    },
  };
}

/**
 * Handle expiration of the 30-second turn timer: increments missedTurns,
 * forfeits the player at 4 missed turns, and advances or concludes the match.
 * @param {object} state
 */
export function applyTurnTimeout(state) {
  if (state.status !== 'playing') {
    return { state, outcome: { type: 'IGNORED' } };
  }

  const next = cloneState(state);
  const player = getCurrentPlayer(next);
  player.missedTurns += 1;

  let forfeited = false;
  if (player.missedTurns >= MAX_MISSED_TURNS) {
    forfeited = true;
    markPlayerForfeited(next, player, `${player.name} missed ${MAX_MISSED_TURNS} turns and forfeited!`);
  } else {
    appendEvent(
      next,
      `${player.name} timed out (${player.missedTurns}/${MAX_MISSED_TURNS} missed turns).`
    );
  }

  const gameFinished = finalizeMatchIfReady(next);
  if (!gameFinished) {
    advanceTurn(next);
  }

  const nextPlayer = next.status === 'playing' ? getCurrentPlayer(next) : null;
  return {
    state: next,
    outcome: {
      type: 'TURN_TIMEOUT',
      playerId: player.id,
      missedTurns: player.missedTurns,
      forfeited,
      gameFinished,
      nextPlayerId: nextPlayer?.id || null,
    },
  };
}

/**
 * Forfeit a specific player immediately (e.g., when explicitly leaving an active online match).
 * @param {object} state
 * @param {string} playerId
 */
export function forfeitPlayer(state, playerId) {
  if (state.status !== 'playing') {
    return { state, outcome: { type: 'IGNORED' } };
  }

  const next = cloneState(state);
  const targetIndex = next.players.findIndex((p) => p.id === playerId);
  if (targetIndex === -1) {
    return { state, outcome: { type: 'IGNORED' } };
  }

  const player = next.players[targetIndex];
  if (!isPlayerActive(player)) {
    return { state, outcome: { type: 'IGNORED' } };
  }

  const wasCurrentTurn = targetIndex === next.currentTurnIndex;
  markPlayerForfeited(next, player, `${player.name} left the match and forfeited.`);

  const gameFinished = finalizeMatchIfReady(next);
  if (!gameFinished && wasCurrentTurn) {
    advanceTurn(next);
  }

  const nextPlayer = next.status === 'playing' ? getCurrentPlayer(next) : null;
  return {
    state: next,
    outcome: {
      type: 'PLAYER_FORFEITED_LEAVE',
      playerId: player.id,
      gameFinished,
      nextPlayerId: nextPlayer?.id || null,
    },
  };
}
