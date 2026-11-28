import { getSupabaseClient, invokeGameAction } from './supabase.js';

/**
 * Normalize a 6-character room code input.
 * @param {string} raw
 * @returns {string}
 */
export function normalizeRoomCode(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/**
 * Build a shareable lobby invite link for the given room code.
 * @param {string} code
 * @returns {string}
 */
export function buildInviteUrl(code) {
  const target = new URL('../pages/lobby.html', import.meta.url);
  target.searchParams.set('room', normalizeRoomCode(code));
  return target.toString();
}

/**
 * Create a new private multiplayer room and join as host.
 * @param {{ displayName: string, maxPlayers?: number, timerEnabled?: boolean }} params
 */
export function createRoom({ displayName, maxPlayers = 4, timerEnabled = true }) {
  return invokeGameAction('create_room', { displayName, maxPlayers, timerEnabled });
}

/**
 * Fetch room details (or join summary if caller is not yet a member) by room code.
 * @param {string} code
 */
export function getRoomByCode(code) {
  return invokeGameAction('get_room', { code: normalizeRoomCode(code) });
}

/**
 * Join an existing room (or reconnect if already a member).
 * @param {{ code: string, displayName: string }} params
 */
export function joinRoom({ code, displayName }) {
  return invokeGameAction('join_room', { code: normalizeRoomCode(code), displayName });
}

/**
 * Update the current player's colour in the lobby.
 * @param {{ roomId: string, colour: string }} params
 */
export function changeRoomColour({ roomId, colour }) {
  return invokeGameAction('change_colour', { roomId, colour });
}

/**
 * Leave the lobby or forfeit an active online match.
 * @param {{ roomId: string }} params
 */
export function leaveRoom({ roomId }) {
  return invokeGameAction('leave_room', { roomId });
}

/**
 * Start the match from the lobby (host only).
 * @param {{ roomId: string }} params
 */
export function startRoomGame({ roomId }) {
  return invokeGameAction('start_game', { roomId });
}

/**
 * Reset a finished room back to the lobby for a rematch with the same players (host only).
 * @param {{ roomId: string }} params
 */
export function requestRematch({ roomId }) {
  return invokeGameAction('rematch', { roomId });
}

/**
 * Fetch the authoritative ordered player list for a room via RLS.
 * @param {string} roomId
 */
export async function fetchRoomPlayers(roomId) {
  const supabase = await getSupabaseClient();
  const { data, error } = await supabase
    .from('room_players')
    .select('*')
    .eq('room_id', roomId)
    .order('seat_order', { ascending: true })
    .order('joined_at', { ascending: true });

  if (error) throw new Error(error.message);
  return data || [];
}

/**
 * Fetch the authoritative room row via RLS.
 * @param {string} roomId
 */
export async function fetchRoomById(roomId) {
  const supabase = await getSupabaseClient();
  const { data, error } = await supabase
    .from('rooms')
    .select('*')
    .eq('id', roomId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return data;
}
