import {
  COLOUR_META,
  FINISH_PROGRESS,
  HOME_PATH_COORDS,
  HOME_PATH_START,
  MAIN_TRACK_COORDS,
  MAIN_TRACK_LAST_PROGRESS,
  MAIN_TRACK_LENGTH,
  YARD_SLOT_COORDS,
  CENTER_FINISH_COORDS,
  isSafeTrackSquare,
} from './rules.js';

/**
 * Convert a player's token progress (0..50) into its shared main-track index (0..51).
 * Returns null when the token is in the home yard (-1), home column (51..55), or finished (56).
 * @param {string} colour
 * @param {number} progress
 * @returns {number|null}
 */
export function getTrackIndex(colour, progress) {
  if (progress < 0 || progress > MAIN_TRACK_LAST_PROGRESS) {
    return null;
  }
  const offset = COLOUR_META[colour].startOffset;
  return (offset + progress) % MAIN_TRACK_LENGTH;
}

/**
 * Calculate the destination progress for a single token given a dice value,
 * or null if the token cannot legally move with that dice value.
 * @param {number} currentProgress
 * @param {number} diceValue
 * @returns {number|null}
 */
export function getTokenProgressAfterMove(currentProgress, diceValue) {
  if (currentProgress === -1) {
    return diceValue === 6 ? 0 : null;
  }
  if (currentProgress >= FINISH_PROGRESS) {
    return null;
  }
  const nextProgress = currentProgress + diceValue;
  return nextProgress <= FINISH_PROGRESS ? nextProgress : null;
}

/**
 * List all legal moves for a player on a given dice value.
 * @param {{ tokens: number[] }} player
 * @param {number} diceValue
 * @returns {Array<{ tokenIndex: number, fromProgress: number, toProgress: number, steps: number }>}
 */
export function getLegalMoves(player, diceValue) {
  const moves = [];
  player.tokens.forEach((fromProgress, tokenIndex) => {
    const toProgress = getTokenProgressAfterMove(fromProgress, diceValue);
    if (toProgress !== null) {
      moves.push({
        tokenIndex,
        fromProgress,
        toProgress,
        steps: fromProgress === -1 ? 1 : toProgress - fromProgress,
      });
    }
  });
  return moves;
}

/**
 * Build the list of intermediate progress values traversed during a move (for hop animation).
 * @param {number} fromProgress
 * @param {number} toProgress
 * @returns {number[]}
 */
export function getStepSequence(fromProgress, toProgress) {
  if (fromProgress === -1) {
    return [0];
  }
  const seq = [];
  for (let p = fromProgress + 1; p <= toProgress; p += 1) {
    seq.push(p);
  }
  return seq;
}

/**
 * Map a token's colour, token index (0..3), and progress (-1..56) to grid coordinates { row, col }.
 * @param {string} colour
 * @param {number} tokenIndex
 * @param {number} progress
 * @returns {{ row: number, col: number }}
 */
export function getBoardCoordForProgress(colour, tokenIndex, progress) {
  if (progress === -1) {
    return YARD_SLOT_COORDS[colour][tokenIndex];
  }
  if (progress <= MAIN_TRACK_LAST_PROGRESS) {
    const trackIndex = getTrackIndex(colour, progress);
    return MAIN_TRACK_COORDS[trackIndex];
  }
  if (progress < FINISH_PROGRESS) {
    return HOME_PATH_COORDS[colour][progress - HOME_PATH_START];
  }
  return CENTER_FINISH_COORDS[colour];
}

/**
 * Evaluate captures and protected same-colour blockades when a token lands at targetProgress.
 * Safe squares never permit captures. Two or more same-colour opponent tokens form a protected
 * blockade: they are not captured, and the mover stays alongside them with no bonus roll.
 * @param {object} state
 * @param {string} movingPlayerId
 * @param {number} targetProgress
 * @returns {{ capturedTokens: Array<{ playerId: string, colour: string, tokenIndex: number }>, encounteredBlockade: boolean }}
 */
export function resolveLanding(state, movingPlayerId, targetProgress) {
  const movingPlayer = state.players.find((p) => p.id === movingPlayerId);
  const trackIndex = getTrackIndex(movingPlayer.colour, targetProgress);

  if (trackIndex === null || isSafeTrackSquare(trackIndex)) {
    return { capturedTokens: [], encounteredBlockade: false };
  }

  const opponentTokensByPlayer = new Map();
  for (const player of state.players) {
    if (player.id === movingPlayerId || player.forfeited || player.finished) {
      continue;
    }
    const matchingIndices = [];
    player.tokens.forEach((prog, idx) => {
      if (getTrackIndex(player.colour, prog) === trackIndex) {
        matchingIndices.push(idx);
      }
    });
    if (matchingIndices.length > 0) {
      opponentTokensByPlayer.set(player, matchingIndices);
    }
  }

  const capturedTokens = [];
  let encounteredBlockade = false;

  for (const [opponent, tokenIndices] of opponentTokensByPlayer.entries()) {
    if (tokenIndices.length >= 2) {
      encounteredBlockade = true;
    } else {
      capturedTokens.push({
        playerId: opponent.id,
        colour: opponent.colour,
        tokenIndex: tokenIndices[0],
      });
    }
  }

  return { capturedTokens, encounteredBlockade };
}
