import {
  COLOURS,
  FINISH_PROGRESS,
  MAIN_TRACK_COORDS,
  MAIN_TRACK_LENGTH,
  SAFE_TRACK_INDICES,
  defaultColoursForCount,
} from '../js/game/rules.js';
import { rollSixSidedDie } from '../js/game/dice.js';
import { getLegalMoves, getTrackIndex } from '../js/game/movement.js';
import {
  applyMove,
  applyRoll,
  applyTurnTimeout,
  createGameState,
  forfeitPlayer,
  getCurrentPlayer,
} from '../js/game/engine.js';
import { buildInviteUrl, normalizeRoomCode } from '../js/services/rooms.js';

function assert(condition, message) {
  if (!condition) {
    throw new Error(message || 'Assertion failed');
  }
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message || 'Mismatch'}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

const tests = [];

function test(name, fn) {
  tests.push({ name, fn });
}

test('Board geometry has 52 unique main-track cells and 8 safe squares', () => {
  assertEqual(MAIN_TRACK_COORDS.length, MAIN_TRACK_LENGTH, 'Track length');
  const uniqueCoords = new Set(MAIN_TRACK_COORDS.map((c) => `${c.row},${c.col}`));
  assertEqual(uniqueCoords.size, 52, 'Unique track coordinates');
  assertEqual(SAFE_TRACK_INDICES.size, 8, 'Safe square count');
  [0, 8, 13, 21, 26, 34, 39, 47].forEach((idx) => {
    assert(SAFE_TRACK_INDICES.has(idx), `Expected ${idx} to be safe`);
  });
});

test('2-player defaults to opposite corners (Red & Yellow) and sorts clockwise', () => {
  assertEqual(defaultColoursForCount(2).join(','), 'red,yellow', '2p colours');
  const state = createGameState({
    players: [
      { id: 'p2', name: 'Bob', colour: 'yellow' },
      { id: 'p1', name: 'Alice', colour: 'red' },
    ],
  });
  assertEqual(state.players.map((p) => p.colour).join(','), 'red,yellow', 'Clockwise sort');
  assertEqual(getCurrentPlayer(state).id, 'p1', 'Red goes first');
});

test('Token enters yard only on 6 and passes turn on 1-5 with no legal moves', () => {
  let state = createGameState({
    players: [
      { id: 'red', name: 'Red', colour: 'red' },
      { id: 'yellow', name: 'Yellow', colour: 'yellow' },
    ],
  });

  const nonSix = applyRoll(state, 4);
  assertEqual(nonSix.outcome.type, 'NO_MOVES_PASS', 'Non-six in yard passes');
  assertEqual(getCurrentPlayer(nonSix.state).id, 'yellow', 'Turn advances to Yellow');

  const rolledSix = applyRoll(nonSix.state, 6);
  assertEqual(rolledSix.outcome.type, 'ROLLED', 'Six unlocks yard tokens');
  assertEqual(rolledSix.outcome.legalMoves.length, 4, 'All 4 yard tokens movable');
  assertEqual(rolledSix.outcome.autoMoveTokenIndex, null, 'Multiple choices wait for player');

  const moved = applyMove(rolledSix.state, 0);
  assertEqual(moved.state.players[1].tokens[0], 0, 'Yellow token enters at progress 0');
  assertEqual(moved.outcome.bonusRollReason, 'six', 'Rolling 6 grants bonus roll');
  assertEqual(getCurrentPlayer(moved.state).id, 'yellow', 'Yellow retains turn after 6');
});

test('Auto-move triggers when exactly 1 legal move exists', () => {
  let state = createGameState({
    players: [
      { id: 'red', name: 'Red', colour: 'red' },
      { id: 'yellow', name: 'Yellow', colour: 'yellow' },
    ],
  });
  state.players[0].tokens = [10, -1, -1, -1];

  const rolled = applyRoll(state, 3);
  assertEqual(rolled.outcome.type, 'ROLLED', 'Rolled with active token');
  assertEqual(rolled.outcome.legalMoves.length, 1, 'Exactly 1 legal move');
  assertEqual(rolled.outcome.autoMoveTokenIndex, 0, 'Auto-move selects token 0');

  const moved = applyMove(rolled.state, rolled.outcome.autoMoveTokenIndex);
  assertEqual(moved.state.players[0].tokens[0], 13, 'Token moved to 13');
  assertEqual(getCurrentPlayer(moved.state).id, 'yellow', 'Turn passed after auto-move');
});

test('Three consecutive 6s immediately forfeit the turn', () => {
  let state = createGameState({
    players: [
      { id: 'red', name: 'Red', colour: 'red' },
      { id: 'yellow', name: 'Yellow', colour: 'yellow' },
    ],
  });
  state.players[0].tokens = [5, -1, -1, -1];

  // 1st six
  let res = applyRoll(state, 6);
  res = applyMove(res.state, 0);
  assertEqual(res.state.consecutiveSixes, 1, 'Streak is 1');
  assertEqual(getCurrentPlayer(res.state).id, 'red', 'Red rolls again');

  // 2nd six
  res = applyRoll(res.state, 6);
  res = applyMove(res.state, 0);
  assertEqual(res.state.consecutiveSixes, 2, 'Streak is 2');
  assertEqual(getCurrentPlayer(res.state).id, 'red', 'Red rolls again');

  // 3rd six -> forfeit turn immediately without moving
  const tokenBeforeThirdSix = res.state.players[0].tokens[0];
  res = applyRoll(res.state, 6);
  assertEqual(res.outcome.type, 'THREE_SIXES_FORFEIT', '3rd six forfeits');
  assertEqual(res.state.consecutiveSixes, 0, 'Streak resets to 0');
  assertEqual(res.state.players[0].tokens[0], tokenBeforeThirdSix, 'Token did not move on 3rd 6');
  assertEqual(getCurrentPlayer(res.state).id, 'yellow', 'Turn passes to Yellow');
});

test('Rolling a non-6 resets the consecutive sixes streak', () => {
  let state = createGameState({
    players: [
      { id: 'red', name: 'Red', colour: 'red' },
      { id: 'yellow', name: 'Yellow', colour: 'yellow' },
    ],
  });
  state.players[0].tokens = [5, -1, -1, -1];
  state.players[1].tokens = [3, -1, -1, -1]; // Yellow progress 3 -> track (26+3)=29

  // Red rolls 6 -> 11, then 6 -> 17, then 4 -> 21 (non-6)
  let res = applyRoll(state, 6);
  res = applyMove(res.state, 0);
  res = applyRoll(res.state, 6);
  res = applyMove(res.state, 0);
  res = applyRoll(res.state, 4);
  res = applyMove(res.state, 0);
  assertEqual(res.state.consecutiveSixes, 0, 'Non-6 resets streak');
  assertEqual(getCurrentPlayer(res.state).id, 'yellow', 'Turn passed');
});

test('Rolling 6 with 0 legal moves does not grant a bonus roll and passes turn', () => {
  let state = createGameState({
    players: [
      { id: 'red', name: 'Red', colour: 'red' },
      { id: 'yellow', name: 'Yellow', colour: 'yellow' },
    ],
  });
  state.players[0].tokens = [54, 56, 56, 56]; // Needs 2 to finish

  const r1 = applyRoll(state, 6);
  assertEqual(r1.outcome.type, 'NO_MOVES_PASS', 'Unplayable 6 passes turn immediately');
  assertEqual(r1.state.consecutiveSixes, 0, 'Consecutive sixes reset on pass');
  assertEqual(getCurrentPlayer(r1.state).id, 'yellow', 'Turn passes to Yellow');
});

test('Token entering winning home grants a bonus roll while tokens remain', () => {
  let state = createGameState({
    players: [
      { id: 'red', name: 'Red', colour: 'red' },
      { id: 'yellow', name: 'Yellow', colour: 'yellow' },
    ],
  });
  state.players[0].tokens = [53, 10, -1, -1]; // Token 0 needs 3 to enter home (56)

  const rolled = applyRoll(state, 3);
  const moved = applyMove(rolled.state, 0);
  assertEqual(moved.state.players[0].tokens[0], FINISH_PROGRESS, 'Token 0 entered winning home');
  assertEqual(moved.outcome.bonusRollReason, 'home', 'Entering winning home grants bonus roll');
  assertEqual(moved.outcome.playerFinished, false, 'Player still has remaining tokens');
  assertEqual(getCurrentPlayer(moved.state).id, 'red', 'Red retains turn for bonus roll');
});

test('Entering home on a 6 preserves consecutive sixes streak', () => {
  let state = createGameState({
    players: [
      { id: 'red', name: 'Red', colour: 'red' },
      { id: 'yellow', name: 'Yellow', colour: 'yellow' },
    ],
  });
  state.players[0].tokens = [50, 10, -1, -1];

  // 1st six enters winning home (50 -> 56), grants bonus roll
  let res = applyRoll(state, 6);
  res = applyMove(res.state, 0);
  assertEqual(res.state.consecutiveSixes, 1, 'Streak is 1 after entering home on 6');
  assertEqual(getCurrentPlayer(res.state).id, 'red', 'Red rolls again');

  // 2nd six moves token 1
  res = applyRoll(res.state, 6);
  res = applyMove(res.state, 1);
  assertEqual(res.state.consecutiveSixes, 2, 'Streak is 2');

  // 3rd six forfeits turn
  res = applyRoll(res.state, 6);
  assertEqual(res.outcome.type, 'THREE_SIXES_FORFEIT', '3rd consecutive 6 forfeits');
  assertEqual(getCurrentPlayer(res.state).id, 'yellow', 'Turn passes to Yellow');
});

test('Capturing single opponent on non-safe square sends it home and grants bonus roll', () => {
  let state = createGameState({
    players: [
      { id: 'red', name: 'Red', colour: 'red' },
      { id: 'yellow', name: 'Yellow', colour: 'yellow' },
    ],
  });
  // Track index 10 is non-safe. Red progress 10 == track 10. Yellow progress 36 == (26+36)%52 = 10.
  state.players[0].tokens = [6, -1, -1, -1];
  state.players[1].tokens = [36, -1, -1, -1];
  assertEqual(getTrackIndex('yellow', 36), 10, 'Yellow sits on track 10');

  const roll = applyRoll(state, 4);
  const moved = applyMove(roll.state, 0);
  assertEqual(moved.outcome.capturedTokens.length, 1, 'Captured 1 token');
  assertEqual(moved.state.players[1].tokens[0], -1, 'Yellow sent back to yard');
  assertEqual(moved.outcome.bonusRollReason, 'capture', 'Capture grants bonus roll');
  assertEqual(getCurrentPlayer(moved.state).id, 'red', 'Red gets bonus roll');
});

test('Safe squares (starts and stars) prevent capture and grant no bonus roll', () => {
  let state = createGameState({
    players: [
      { id: 'red', name: 'Red', colour: 'red' },
      { id: 'yellow', name: 'Yellow', colour: 'yellow' },
    ],
  });
  // Track index 8 is a star square. Yellow progress 34 == (26+34)%52 = 8.
  state.players[0].tokens = [5, -1, -1, -1];
  state.players[1].tokens = [34, -1, -1, -1];

  const roll = applyRoll(state, 3);
  const moved = applyMove(roll.state, 0);
  assertEqual(moved.outcome.capturedTokens.length, 0, 'No capture on star square');
  assertEqual(moved.state.players[1].tokens[0], 34, 'Yellow stays safely on track 8');
  assertEqual(moved.outcome.bonusRollReason, null, 'No bonus roll on safe square');
  assertEqual(getCurrentPlayer(moved.state).id, 'yellow', 'Turn advances');
});

test('Stacked same-colour tokens form a protected blockade with coexistence and no bonus roll', () => {
  let state = createGameState({
    players: [
      { id: 'red', name: 'Red', colour: 'red' },
      { id: 'yellow', name: 'Yellow', colour: 'yellow' },
    ],
  });
  // Yellow stacks 2 tokens on non-safe track 10 (progress 36)
  state.players[0].tokens = [6, -1, -1, -1];
  state.players[1].tokens = [36, 36, -1, -1];

  const roll = applyRoll(state, 4);
  const moved = applyMove(roll.state, 0);
  assertEqual(moved.outcome.encounteredBlockade, true, 'Blockade detected');
  assertEqual(moved.outcome.capturedTokens.length, 0, 'Stacked tokens protected');
  assertEqual(moved.state.players[0].tokens[0], 10, 'Red stays on track 10 with Yellow stack');
  assertEqual(moved.state.players[1].tokens[0], 36, 'Yellow token 0 remains');
  assertEqual(moved.state.players[1].tokens[1], 36, 'Yellow token 1 remains');
  assertEqual(moved.outcome.bonusRollReason, null, 'No bonus roll when landing on blockade');
  assertEqual(getCurrentPlayer(moved.state).id, 'yellow', 'Turn passes to Yellow');
});

test('No prior capture required for home path and exact roll required to finish', () => {
  let state = createGameState({
    players: [
      { id: 'red', name: 'Red', colour: 'red' },
      { id: 'yellow', name: 'Yellow', colour: 'yellow' },
    ],
  });
  state.players[0].tokens = [49, -1, -1, -1];

  // Move from 49 -> 52 (into Red home path) with zero captures
  let res = applyRoll(state, 3);
  res = applyMove(res.state, 0);
  assertEqual(res.state.players[0].tokens[0], 52, 'Entered home column directly');

  // Set back to Red turn and verify 52 + 5 (57 > 56) is illegal, while 52 + 4 = 56 is legal
  res.state.currentTurnIndex = 0;
  assertEqual(getLegalMoves(res.state.players[0], 5).length, 0, 'Roll 5 overshoots finish');
  assertEqual(getLegalMoves(res.state.players[0], 4).length, 1, 'Roll 4 lands exactly on 56');
});

test('3-player match continues after 1st place until all places are finalized', () => {
  let state = createGameState({
    players: [
      { id: 'red', name: 'Red', colour: 'red' },
      { id: 'green', name: 'Green', colour: 'green' },
      { id: 'yellow', name: 'Yellow', colour: 'yellow' },
    ],
  });
  state.players[0].tokens = [50, 56, 56, 56]; // Red 1 token left at 50 (needs 6 to finish!)
  state.players[1].tokens = [55, 56, 56, 56]; // Green 1 token left at 55 (needs 1 to finish!)
  state.players[2].tokens = [10, -1, -1, -1];

  // Red rolls 6 and finishes 4th token -> 1st place, but match continues (and Red loses bonus roll!)
  let res = applyRoll(state, 6);
  res = applyMove(res.state, 0);
  assertEqual(res.outcome.playerFinished, true, 'Red finished all 4');
  assertEqual(res.outcome.gameFinished, false, '3p match continues after 1st place');
  assertEqual(res.state.status, 'playing', 'Still playing');
  assertEqual(res.state.players[0].rank, 1, 'Red holds 1st place');
  assertEqual(getCurrentPlayer(res.state).id, 'green', 'Turn moves to Green');

  // Green rolls 1 and finishes -> 2nd place, Yellow auto-finalized as 3rd!
  res = applyRoll(res.state, 1);
  res = applyMove(res.state, 0);
  assertEqual(res.outcome.gameFinished, true, 'All places finalized');
  assertEqual(res.state.status, 'finished', 'Match finished');
  assertEqual(
    res.state.rankings.map((r) => `${r.rank}:${r.playerId}`).join(','),
    '1:red,2:green,3:yellow',
    'All 3 ranks finalized'
  );
});

test('4 missed turns forfeits player and ranks finishers above forfeited players', () => {
  let state = createGameState({
    players: [
      { id: 'red', name: 'Red', colour: 'red' },
      { id: 'green', name: 'Green', colour: 'green' },
      { id: 'yellow', name: 'Yellow', colour: 'yellow' },
    ],
  });
  state.players[0].tokens = [12, -1, -1, -1];

  // Miss 4 turns for Red by cycling through Green and Yellow turns
  for (let miss = 1; miss <= 4; miss += 1) {
    assertEqual(getCurrentPlayer(state).id, 'red', `Red turn before miss ${miss}`);
    const timeoutRes = applyTurnTimeout(state);
    state = timeoutRes.state;
    if (miss < 4) {
      assertEqual(timeoutRes.outcome.forfeited, false, `Not forfeited at ${miss}`);
      // Pass Green and Yellow turns
      state = applyRoll(state, 1).state;
      state = applyRoll(state, 1).state;
    } else {
      assertEqual(timeoutRes.outcome.forfeited, true, 'Forfeited on 4th miss');
      assertEqual(state.players[0].tokens[0], -1, 'Forfeited tokens cleared from track');
      assertEqual(state.status, 'playing', '2 active players still remain');
    }
  }

  // Green finishes all 4 -> Green 1st, Yellow auto 2nd, Red 3rd (forfeited)
  state.players[1].tokens = [55, 56, 56, 56];
  state.currentTurnIndex = 1;
  let res = applyRoll(state, 1);
  res = applyMove(res.state, 0);
  assertEqual(res.state.status, 'finished', 'Match ends');
  assertEqual(
    res.state.rankings.map((r) => `${r.rank}:${r.playerId}:${r.reason}`).join(','),
    '1:green:finished,2:yellow:finished,3:red:forfeited',
    'Rankings place finishers above forfeited player'
  );
});

test('Fair dice generator always produces integers 1..6', () => {
  const counts = new Map();
  for (let i = 0; i < 600; i += 1) {
    const val = rollSixSidedDie();
    assert(Number.isInteger(val) && val >= 1 && val <= 6, `Invalid die value: ${val}`);
    counts.set(val, (counts.get(val) || 0) + 1);
  }
  assertEqual(counts.size, 6, 'All 6 faces appeared across 600 rolls');
  assertEqual(COLOURS.length, 4, 'Four classic colours defined');
});

test('Explicit leave forfeits active player, advances turn, and finalizes 2-player match', () => {
  let state = createGameState({
    players: [
      { id: 'red', name: 'Red', colour: 'red' },
      { id: 'yellow', name: 'Yellow', colour: 'yellow' },
    ],
  });
  state.players[0].tokens = [15, -1, -1, -1];
  const res = forfeitPlayer(state, 'red');
  assertEqual(res.outcome.type, 'PLAYER_FORFEITED_LEAVE', 'Leave triggers forfeit outcome');
  assertEqual(res.outcome.gameFinished, true, '2p game finishes immediately on forfeit');
  assertEqual(res.state.players[0].tokens[0], -1, 'Forfeited tokens cleared');
  assertEqual(
    res.state.rankings.map((r) => `${r.rank}:${r.playerId}:${r.reason}`).join(','),
    '1:yellow:finished,2:red:forfeited',
    'Remaining player wins 1st, leaver takes 2nd'
  );
});

test('Room code normalization and invite URL builder handle formatting', () => {
  assertEqual(normalizeRoomCode(' ab-9k2z '), 'AB9K2Z', 'Normalizes room code');
  if (typeof window !== 'undefined') {
    const url = buildInviteUrl('ab9k2z');
    assert(url.includes('pages/lobby.html?room=AB9K2Z'), `Unexpected invite URL: ${url}`);
  }
});

export function runAllTests() {
  const results = [];
  for (const t of tests) {
    try {
      t.fn();
      results.push({ name: t.name, passed: true });
    } catch (err) {
      results.push({ name: t.name, passed: false, error: err.message });
    }
  }
  return results;
}

if (typeof document !== 'undefined') {
  const results = runAllTests();
  const passed = results.filter((r) => r.passed).length;
  const failed = results.length - passed;
  const summaryEl = document.getElementById('summary');
  const listEl = document.getElementById('results');

  document.title = `Ludo Tests: ${passed}/${results.length} Passed`;
  summaryEl.textContent = `${passed} passed, ${failed} failed (out of ${results.length})`;
  summaryEl.dataset.status = failed === 0 ? 'pass' : 'fail';

  results.forEach((r) => {
    const li = document.createElement('li');
    li.className = r.passed ? 'pass' : 'fail';
    li.textContent = r.passed ? `PASS: ${r.name}` : `FAIL: ${r.name} — ${r.error}`;
    listEl.appendChild(li);
  });
}
