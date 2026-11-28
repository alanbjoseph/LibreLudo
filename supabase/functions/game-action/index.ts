import { createClient } from 'npm:@supabase/supabase-js@2';
import { COLOURS } from '../_shared/game/rules.js';
import { rollSixSidedDie } from '../_shared/game/dice.js';
import {
  applyMove,
  applyRoll,
  applyTurnTimeout,
  createGameState,
  forfeitPlayer,
  getCurrentPlayer,
} from '../_shared/game/engine.js';

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 6;
const JOIN_COLOUR_PRIORITY = ['red', 'yellow', 'green', 'blue'];

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json',
    },
  });
}

function addMinutesIso(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

function addSecondsIso(seconds: number): string {
  return new Date(Date.now() + seconds * 1_000).toISOString();
}

function normalizeDisplayName(raw: unknown, fallback = 'Player'): string {
  const cleaned = String(raw ?? '').trim().slice(0, 20);
  return cleaned || fallback;
}

function normalizeRoomCode(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function generateRoomCode(): string {
  const bytes = new Uint32Array(ROOM_CODE_LENGTH);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
    out += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return out;
}

function isRoomExpired(room: { expires_at: string }): boolean {
  return new Date(room.expires_at).getTime() <= Date.now();
}

async function cleanupExpiredRoomsBestEffort(admin: ReturnType<typeof createClient>) {
  try {
    await admin.rpc('cleanup_expired_rooms');
  } catch {
    // Non-fatal if cleanup function has not run or returns transient error.
  }
}

async function fetchRoomByCode(admin: ReturnType<typeof createClient>, code: string) {
  const { data, error } = await admin
    .from('rooms')
    .select('*')
    .eq('code', code)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

async function fetchRoomById(admin: ReturnType<typeof createClient>, roomId: string) {
  const { data, error } = await admin
    .from('rooms')
    .select('*')
    .eq('id', roomId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

async function fetchPlayers(admin: ReturnType<typeof createClient>, roomId: string) {
  const { data, error } = await admin
    .from('room_players')
    .select('*')
    .eq('room_id', roomId)
    .order('seat_order', { ascending: true })
    .order('joined_at', { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

async function atomicUpdateRoom(
  admin: ReturnType<typeof createClient>,
  roomId: string,
  expectedVersion: number,
  updates: Record<string, unknown>
) {
  const { data, error } = await admin
    .from('rooms')
    .update({
      ...updates,
      state_version: expectedVersion + 1,
    })
    .eq('id', roomId)
    .eq('state_version', expectedVersion)
    .select('*')
    .maybeSingle();

  if (error) throw new Error(error.message);
  return data;
}

async function handleCreateRoom(
  admin: ReturnType<typeof createClient>,
  userId: string,
  body: Record<string, unknown>
) {
  await cleanupExpiredRoomsBestEffort(admin);

  const displayName = normalizeDisplayName(body.displayName, 'Host');
  const maxPlayers = Number(body.maxPlayers ?? 4);
  if (!Number.isInteger(maxPlayers) || maxPlayers < 2 || maxPlayers > 4) {
    return jsonResponse({ error: 'Max players must be between 2 and 4.' }, 400);
  }
  const timerEnabled = body.timerEnabled !== false;

  let room = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = generateRoomCode();
    const { data, error } = await admin
      .from('rooms')
      .insert({
        code,
        host_user_id: userId,
        status: 'lobby',
        max_players: maxPlayers,
        timer_enabled: timerEnabled,
        expires_at: addMinutesIso(30),
      })
      .select('*')
      .single();

    if (!error && data) {
      room = data;
      break;
    }
    if (error?.code !== '23505') {
      return jsonResponse({ error: error?.message || 'Failed to create room.' }, 500);
    }
  }

  if (!room) {
    return jsonResponse({ error: 'Could not allocate unique room code. Please retry.' }, 500);
  }

  const { data: hostPlayer, error: playerErr } = await admin
    .from('room_players')
    .insert({
      room_id: room.id,
      user_id: userId,
      display_name: displayName,
      colour: 'red',
      seat_order: 0,
      is_host: true,
    })
    .select('*')
    .single();

  if (playerErr || !hostPlayer) {
    await admin.from('rooms').delete().eq('id', room.id);
    return jsonResponse({ error: playerErr?.message || 'Failed to join created room.' }, 500);
  }

  return jsonResponse({ room, players: [hostPlayer] });
}

async function handleGetRoom(
  admin: ReturnType<typeof createClient>,
  userId: string,
  body: Record<string, unknown>
) {
  const code = normalizeRoomCode(body.code);
  if (code.length !== ROOM_CODE_LENGTH) {
    return jsonResponse({ error: 'Please enter a valid 6-character room code.' }, 400);
  }

  const room = await fetchRoomByCode(admin, code);
  if (!room || isRoomExpired(room)) {
    return jsonResponse({ error: 'Room not found or has expired.' }, 404);
  }

  const players = await fetchPlayers(admin, room.id);
  const isMember = players.some((p) => p.user_id === userId);

  if (!isMember) {
    return jsonResponse({
      isMember: false,
      roomSummary: {
        id: room.id,
        code: room.code,
        status: room.status,
        max_players: room.max_players,
        timer_enabled: room.timer_enabled,
        playerCount: players.length,
      },
    });
  }

  return jsonResponse({ isMember: true, room, players });
}

async function handleJoinRoom(
  admin: ReturnType<typeof createClient>,
  userId: string,
  body: Record<string, unknown>
) {
  await cleanupExpiredRoomsBestEffort(admin);

  const code = normalizeRoomCode(body.code);
  if (code.length !== ROOM_CODE_LENGTH) {
    return jsonResponse({ error: 'Please enter a valid 6-character room code.' }, 400);
  }

  const room = await fetchRoomByCode(admin, code);
  if (!room || isRoomExpired(room)) {
    return jsonResponse({ error: 'Room not found or has expired.' }, 404);
  }

  const players = await fetchPlayers(admin, room.id);
  const existingMember = players.find((p) => p.user_id === userId);

  if (existingMember) {
    const requestedName = String(body.displayName ?? '').trim().slice(0, 20);
    if (room.status === 'lobby' && requestedName && requestedName !== existingMember.display_name) {
      await admin
        .from('room_players')
        .update({ display_name: requestedName })
        .eq('id', existingMember.id);
    }
    const updatedPlayers = await fetchPlayers(admin, room.id);
    return jsonResponse({ room, players: updatedPlayers, reconnected: true });
  }

  if (room.status !== 'lobby') {
    return jsonResponse({ error: 'This match has already started.' }, 409);
  }

  if (players.length >= room.max_players) {
    return jsonResponse({ error: 'This room is already full.' }, 409);
  }

  const displayName = normalizeDisplayName(body.displayName, `Player ${players.length + 1}`);
  const nextSeat = players.reduce((max, p) => Math.max(max, Number(p.seat_order) || 0), -1) + 1;

  let joined = false;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const currentPlayers = attempt === 0 ? players : await fetchPlayers(admin, room.id);
    if (currentPlayers.length >= room.max_players) {
      return jsonResponse({ error: 'This room is already full.' }, 409);
    }

    const takenColours = new Set(currentPlayers.map((p) => p.colour));
    const availableColour = JOIN_COLOUR_PRIORITY.find((c) => !takenColours.has(c));
    if (!availableColour) {
      return jsonResponse({ error: 'No colours left in this room.' }, 409);
    }

    const { error } = await admin.from('room_players').insert({
      room_id: room.id,
      user_id: userId,
      display_name: displayName,
      colour: availableColour,
      seat_order: nextSeat,
      is_host: false,
    });

    if (!error) {
      joined = true;
      break;
    }
    if (error.code !== '23505') {
      return jsonResponse({ error: error.message }, 500);
    }
  }

  if (!joined) {
    return jsonResponse({ error: 'Could not join room due to concurrent update. Try again.' }, 409);
  }

  await admin
    .from('rooms')
    .update({ expires_at: addMinutesIso(30) })
    .eq('id', room.id);

  const refreshedRoom = await fetchRoomById(admin, room.id);
  const refreshedPlayers = await fetchPlayers(admin, room.id);
  return jsonResponse({ room: refreshedRoom, players: refreshedPlayers, reconnected: false });
}

async function handleChangeColour(
  admin: ReturnType<typeof createClient>,
  userId: string,
  body: Record<string, unknown>
) {
  const roomId = String(body.roomId ?? '');
  const colour = String(body.colour ?? '');
  if (!roomId || !COLOURS.includes(colour)) {
    return jsonResponse({ error: 'Invalid room or colour selection.' }, 400);
  }

  const room = await fetchRoomById(admin, roomId);
  if (!room || isRoomExpired(room)) {
    return jsonResponse({ error: 'Room not found or expired.' }, 404);
  }
  if (room.status !== 'lobby') {
    return jsonResponse({ error: 'Cannot change colour after match starts.' }, 409);
  }

  const players = await fetchPlayers(admin, roomId);
  const caller = players.find((p) => p.user_id === userId);
  if (!caller) {
    return jsonResponse({ error: 'You are not a member of this room.' }, 403);
  }

  const takenByOther = players.some((p) => p.user_id !== userId && p.colour === colour);
  if (takenByOther) {
    return jsonResponse({ error: 'That colour is already taken.' }, 409);
  }

  if (caller.colour !== colour) {
    const { error } = await admin
      .from('room_players')
      .update({ colour })
      .eq('id', caller.id);
    if (error) {
      return jsonResponse({ error: error.code === '23505' ? 'Colour already taken.' : error.message }, 409);
    }
  }

  const updatedPlayers = await fetchPlayers(admin, roomId);
  return jsonResponse({ players: updatedPlayers });
}

async function handleLeaveRoom(
  admin: ReturnType<typeof createClient>,
  userId: string,
  body: Record<string, unknown>
) {
  const roomId = String(body.roomId ?? '');
  if (!roomId) return jsonResponse({ error: 'Missing roomId.' }, 400);

  const room = await fetchRoomById(admin, roomId);
  if (!room) return jsonResponse({ left: true });

  const players = await fetchPlayers(admin, roomId);
  const caller = players.find((p) => p.user_id === userId);
  if (!caller) return jsonResponse({ left: true });

  if (room.status === 'lobby' || room.status === 'finished') {
    await admin.from('room_players').delete().eq('id', caller.id);
    const remaining = await fetchPlayers(admin, roomId);
    if (remaining.length === 0) {
      await admin.from('rooms').delete().eq('id', roomId);
    } else if (room.host_user_id === userId) {
      const nextHost = remaining[0];
      await admin.from('room_players').update({ is_host: true }).eq('id', nextHost.id);
      await admin
        .from('rooms')
        .update({ host_user_id: nextHost.user_id, expires_at: addMinutesIso(30) })
        .eq('id', roomId);
    }
    return jsonResponse({ left: true });
  }

  if (room.status === 'playing' && room.state) {
    const res = forfeitPlayer(room.state, userId);
    if (res.outcome.type !== 'IGNORED') {
      const finished = res.state.status === 'finished';
      const nextDeadline =
        !finished && res.state.timerEnabled ? addSecondsIso(res.state.turnDurationSeconds) : null;
      const updated = await atomicUpdateRoom(admin, roomId, room.state_version, {
        state: res.state,
        status: finished ? 'finished' : 'playing',
        turn_deadline_at: nextDeadline,
        last_outcome: { ...res.outcome, actionId: crypto.randomUUID() },
        expires_at: addMinutesIso(finished ? 30 : 120),
      });
      return jsonResponse({ left: true, room: updated });
    }
  }

  return jsonResponse({ left: true });
}

async function handleStartGame(
  admin: ReturnType<typeof createClient>,
  userId: string,
  body: Record<string, unknown>
) {
  const roomId = String(body.roomId ?? '');
  if (!roomId) return jsonResponse({ error: 'Missing roomId.' }, 400);

  const room = await fetchRoomById(admin, roomId);
  if (!room || isRoomExpired(room)) {
    return jsonResponse({ error: 'Room not found or expired.' }, 404);
  }
  if (room.status !== 'lobby') {
    return jsonResponse({ error: 'Match has already started.' }, 409);
  }
  if (room.host_user_id !== userId) {
    return jsonResponse({ error: 'Only the host can start the match.' }, 403);
  }

  const players = await fetchPlayers(admin, roomId);
  if (players.length < 2 || players.length > room.max_players) {
    return jsonResponse({ error: 'Need between 2 and max players to start.' }, 409);
  }

  const gameState = createGameState({
    players: players.map((p) => ({
      id: p.user_id,
      name: p.display_name,
      colour: p.colour,
    })),
    timerEnabled: Boolean(room.timer_enabled),
  });

  const turnDeadlineAt = gameState.timerEnabled
    ? addSecondsIso(gameState.turnDurationSeconds)
    : null;

  const updated = await atomicUpdateRoom(admin, roomId, room.state_version, {
    status: 'playing',
    state: gameState,
    turn_deadline_at: turnDeadlineAt,
    last_outcome: { type: 'GAME_STARTED', actionId: crypto.randomUUID() },
    expires_at: addMinutesIso(120),
  });

  if (!updated) {
    return jsonResponse({ error: 'Concurrent lobby update. Please retry.' }, 409);
  }

  return jsonResponse({ room: updated });
}

async function handleRollDice(
  admin: ReturnType<typeof createClient>,
  userId: string,
  body: Record<string, unknown>
) {
  const roomId = String(body.roomId ?? '');
  const expectedVersion = body.expectedVersion;
  if (!roomId) return jsonResponse({ error: 'Missing roomId.' }, 400);

  const room = await fetchRoomById(admin, roomId);
  if (!room || isRoomExpired(room)) {
    return jsonResponse({ error: 'Room not found or expired.' }, 404);
  }
  if (room.status !== 'playing' || !room.state) {
    return jsonResponse({ error: 'Match is not active.' }, 409);
  }

  const players = await fetchPlayers(admin, roomId);
  if (!players.some((p) => p.user_id === userId)) {
    return jsonResponse({ error: 'You are not a participant in this room.' }, 403);
  }

  if (typeof expectedVersion === 'number' && expectedVersion !== room.state_version) {
    return jsonResponse({ error: 'Game state updated concurrently.', room }, 409);
  }

  const currentPlayer = getCurrentPlayer(room.state);
  if (currentPlayer.id !== userId) {
    return jsonResponse({ error: 'It is not your turn.' }, 403);
  }
  if (room.state.phase !== 'ROLL') {
    return jsonResponse({ error: 'Dice has already been rolled for this turn.' }, 409);
  }

  const dice = rollSixSidedDie();
  const rollRes = applyRoll(room.state, dice);

  let finalState = rollRes.state;
  let lastOutcome: Record<string, unknown> = {
    ...rollRes.outcome,
    actionId: crypto.randomUUID(),
  };

  // Auto-play single legal move atomically on the server.
  if (rollRes.outcome.type === 'ROLLED' && rollRes.outcome.autoMoveTokenIndex !== null) {
    const moveRes = applyMove(rollRes.state, rollRes.outcome.autoMoveTokenIndex);
    finalState = moveRes.state;
    lastOutcome = {
      type: 'ROLL_AND_AUTO_MOVE',
      actionId: crypto.randomUUID(),
      dice,
      rollOutcome: rollRes.outcome,
      moveOutcome: moveRes.outcome,
    };
  }

  const finished = finalState.status === 'finished';
  let nextDeadline = room.turn_deadline_at;
  if (finished || !finalState.timerEnabled) {
    nextDeadline = null;
  } else if (finalState.phase === 'ROLL') {
    nextDeadline = addSecondsIso(finalState.turnDurationSeconds);
  }

  const updated = await atomicUpdateRoom(admin, roomId, room.state_version, {
    status: finished ? 'finished' : 'playing',
    state: finalState,
    turn_deadline_at: nextDeadline,
    last_outcome: lastOutcome,
    expires_at: addMinutesIso(finished ? 30 : 120),
  });

  if (!updated) {
    return jsonResponse({ error: 'Concurrent state change. Please retry.' }, 409);
  }

  return jsonResponse({ room: updated });
}

async function handleMoveToken(
  admin: ReturnType<typeof createClient>,
  userId: string,
  body: Record<string, unknown>
) {
  const roomId = String(body.roomId ?? '');
  const tokenIndex = Number(body.tokenIndex);
  const expectedVersion = body.expectedVersion;

  if (!roomId || !Number.isInteger(tokenIndex) || tokenIndex < 0 || tokenIndex > 3) {
    return jsonResponse({ error: 'Invalid roomId or tokenIndex.' }, 400);
  }

  const room = await fetchRoomById(admin, roomId);
  if (!room || isRoomExpired(room)) {
    return jsonResponse({ error: 'Room not found or expired.' }, 404);
  }
  if (room.status !== 'playing' || !room.state) {
    return jsonResponse({ error: 'Match is not active.' }, 409);
  }

  const players = await fetchPlayers(admin, roomId);
  if (!players.some((p) => p.user_id === userId)) {
    return jsonResponse({ error: 'You are not a participant in this room.' }, 403);
  }

  if (typeof expectedVersion === 'number' && expectedVersion !== room.state_version) {
    return jsonResponse({ error: 'Game state updated concurrently.', room }, 409);
  }

  const currentPlayer = getCurrentPlayer(room.state);
  if (currentPlayer.id !== userId) {
    return jsonResponse({ error: 'It is not your turn.' }, 403);
  }
  if (room.state.phase !== 'MOVE') {
    return jsonResponse({ error: 'Roll the dice before moving a token.' }, 409);
  }

  let moveRes;
  try {
    moveRes = applyMove(room.state, tokenIndex);
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : 'Illegal move.' }, 400);
  }

  const finished = moveRes.state.status === 'finished';
  const nextDeadline =
    !finished && moveRes.state.timerEnabled
      ? addSecondsIso(moveRes.state.turnDurationSeconds)
      : null;

  const updated = await atomicUpdateRoom(admin, roomId, room.state_version, {
    status: finished ? 'finished' : 'playing',
    state: moveRes.state,
    turn_deadline_at: nextDeadline,
    last_outcome: { ...moveRes.outcome, actionId: crypto.randomUUID() },
    expires_at: addMinutesIso(finished ? 30 : 120),
  });

  if (!updated) {
    return jsonResponse({ error: 'Concurrent state change. Please retry.' }, 409);
  }

  return jsonResponse({ room: updated });
}

async function handleClaimTimeout(
  admin: ReturnType<typeof createClient>,
  userId: string,
  body: Record<string, unknown>
) {
  const roomId = String(body.roomId ?? '');
  const expectedVersion = body.expectedVersion;
  if (!roomId) return jsonResponse({ error: 'Missing roomId.' }, 400);

  const room = await fetchRoomById(admin, roomId);
  if (!room || isRoomExpired(room)) {
    return jsonResponse({ error: 'Room not found or expired.' }, 404);
  }

  const players = await fetchPlayers(admin, roomId);
  if (!players.some((p) => p.user_id === userId)) {
    return jsonResponse({ error: 'You are not a participant in this room.' }, 403);
  }

  if (
    room.status !== 'playing' ||
    !room.state ||
    !room.state.timerEnabled ||
    !room.turn_deadline_at
  ) {
    return jsonResponse({ ignored: true, room });
  }

  if (typeof expectedVersion === 'number' && expectedVersion !== room.state_version) {
    return jsonResponse({ ignored: true, room });
  }

  if (Date.now() < new Date(room.turn_deadline_at).getTime()) {
    return jsonResponse({ ignored: true, room });
  }

  const timeoutRes = applyTurnTimeout(room.state);
  const finished = timeoutRes.state.status === 'finished';
  const nextDeadline =
    !finished && timeoutRes.state.timerEnabled
      ? addSecondsIso(timeoutRes.state.turnDurationSeconds)
      : null;

  const updated = await atomicUpdateRoom(admin, roomId, room.state_version, {
    status: finished ? 'finished' : 'playing',
    state: timeoutRes.state,
    turn_deadline_at: nextDeadline,
    last_outcome: { ...timeoutRes.outcome, actionId: crypto.randomUUID() },
    expires_at: addMinutesIso(finished ? 30 : 120),
  });

  if (!updated) {
    return jsonResponse({ ignored: true });
  }

  return jsonResponse({ room: updated });
}

async function handleRematch(
  admin: ReturnType<typeof createClient>,
  userId: string,
  body: Record<string, unknown>
) {
  const roomId = String(body.roomId ?? '');
  if (!roomId) return jsonResponse({ error: 'Missing roomId.' }, 400);

  const room = await fetchRoomById(admin, roomId);
  if (!room || isRoomExpired(room)) {
    return jsonResponse({ error: 'Room not found or expired.' }, 404);
  }

  const players = await fetchPlayers(admin, roomId);
  if (!players.some((p) => p.user_id === userId)) {
    return jsonResponse({ error: 'You are not a member of this room.' }, 403);
  }

  if (room.status === 'lobby') {
    return jsonResponse({ room });
  }
  if (room.status !== 'finished') {
    return jsonResponse({ error: 'Rematch is only available once the match finishes.' }, 409);
  }
  if (room.host_user_id !== userId) {
    return jsonResponse({ error: 'Only the host can start a rematch.' }, 403);
  }

  const updated = await atomicUpdateRoom(admin, roomId, room.state_version, {
    status: 'lobby',
    state: null,
    turn_deadline_at: null,
    last_outcome: { type: 'REMATCH_LOBBY', actionId: crypto.randomUUID() },
    expires_at: addMinutesIso(30),
  });

  if (!updated) {
    return jsonResponse({ error: 'Concurrent room update. Please retry.' }, 409);
  }

  return jsonResponse({ room: updated });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed.' }, 405);
  }

  try {
    const authHeader = req.headers.get('Authorization') || '';
    const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!jwt) {
      return jsonResponse({ error: 'Missing authorization bearer token.' }, 401);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse({ error: 'Server environment is misconfigured.' }, 500);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey);
    const {
      data: { user },
      error: authError,
    } = await admin.auth.getUser(jwt);

    if (authError || !user) {
      return jsonResponse({ error: 'Unauthorized or expired anonymous session.' }, 401);
    }

    const body = (await req.json()) as Record<string, unknown>;
    const action = String(body.action ?? '');

    switch (action) {
      case 'create_room':
        return await handleCreateRoom(admin, user.id, body);
      case 'get_room':
        return await handleGetRoom(admin, user.id, body);
      case 'join_room':
        return await handleJoinRoom(admin, user.id, body);
      case 'change_colour':
        return await handleChangeColour(admin, user.id, body);
      case 'leave_room':
        return await handleLeaveRoom(admin, user.id, body);
      case 'start_game':
        return await handleStartGame(admin, user.id, body);
      case 'roll_dice':
        return await handleRollDice(admin, user.id, body);
      case 'move_token':
        return await handleMoveToken(admin, user.id, body);
      case 'claim_timeout':
        return await handleClaimTimeout(admin, user.id, body);
      case 'rematch':
        return await handleRematch(admin, user.id, body);
      default:
        return jsonResponse({ error: `Unknown action: ${action}` }, 400);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Internal server error.';
    return jsonResponse({ error: message }, 500);
  }
});
