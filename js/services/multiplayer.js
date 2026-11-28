import { getSupabaseClient, invokeGameAction } from './supabase.js';
import { fetchRoomPlayers } from './rooms.js';

function extractOnlineIds(presenceState) {
  const online = new Set();
  for (const key of Object.keys(presenceState || {})) {
    online.add(key);
  }
  return online;
}

/**
 * Subscribe to real-time room updates, player list changes, and player online presence.
 * Returns cleanup and inspection helpers.
 * @param {{
 *   roomId: string,
 *   userId: string,
 *   displayName: string,
 *   onRoomUpdate?: (room: object) => void,
 *   onPlayersUpdate?: (players: object[]) => void,
 *   onPresenceChange?: (onlineUserIds: Set<string>) => void,
 *   onReaction?: (payload: { userId: string, colour: string, emoji: string }) => void,
 *   onConnectionStatus?: (status: string) => void
 * }} config
 */
export function subscribeToRoom({
  roomId,
  userId,
  displayName,
  onRoomUpdate,
  onPlayersUpdate,
  onPresenceChange,
  onReaction,
  onConnectionStatus,
}) {
  let onlineUserIds = new Set([userId]);
  let disposed = false;
  let activeChannel = null;
  let activeClient = null;

  (async () => {
    const supabase = await getSupabaseClient();
    if (disposed) return;
    activeClient = supabase;

    const channel = supabase.channel(`ludo-room:${roomId}`, {
      config: {
        presence: { key: userId },
      },
    });
    activeChannel = channel;

    const emitPresence = () => {
      onlineUserIds = extractOnlineIds(channel.presenceState());
      onlineUserIds.add(userId);
      onPresenceChange?.(onlineUserIds);
    };

    channel
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'rooms',
          filter: `id=eq.${roomId}`,
        },
        (payload) => {
          if (payload?.new) {
            onRoomUpdate?.(payload.new);
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'room_players',
          filter: `room_id=eq.${roomId}`,
        },
        async () => {
          try {
            const players = await fetchRoomPlayers(roomId);
            onPlayersUpdate?.(players);
          } catch {
            // Ignore transient reconnect fetch errors; next sync will reconcile.
          }
        }
      )
      .on('presence', { event: 'sync' }, emitPresence)
      .on('presence', { event: 'join' }, emitPresence)
      .on('presence', { event: 'leave' }, emitPresence)
      .on('broadcast', { event: 'reaction' }, (message) => {
        if (message?.payload) {
          onReaction?.(message.payload);
        }
      })
      .subscribe(async (status) => {
        onConnectionStatus?.(status);
        if (status === 'SUBSCRIBED') {
          await channel.track({
            user_id: userId,
            display_name: displayName,
            online_at: new Date().toISOString(),
          });
          emitPresence();
        }
      });
  })().catch(() => {});

  return {
    getOnlineUserIds: () => onlineUserIds,
    async sendReaction({ colour, emoji }) {
      if (!activeChannel) return;
      await activeChannel.send({
        type: 'broadcast',
        event: 'reaction',
        payload: { userId, colour, emoji, ts: Date.now() },
      });
    },
    async unsubscribe() {
      disposed = true;
      if (activeClient && activeChannel) {
        try {
          await activeClient.removeChannel(activeChannel);
        } catch {
          // Ignore teardown errors on navigation.
        }
      }
    },
  };
}

/**
 * Request an authoritative dice roll from the Edge Function.
 * @param {{ roomId: string, expectedVersion: number }} params
 */
export function rollDiceOnline({ roomId, expectedVersion }) {
  return invokeGameAction('roll_dice', { roomId, expectedVersion });
}

/**
 * Request an authoritative token move from the Edge Function.
 * @param {{ roomId: string, tokenIndex: number, expectedVersion: number }} params
 */
export function moveTokenOnline({ roomId, tokenIndex, expectedVersion }) {
  return invokeGameAction('move_token', { roomId, tokenIndex, expectedVersion });
}

/**
 * Claim turn expiration once the server turn deadline has elapsed.
 * @param {{ roomId: string, expectedVersion: number }} params
 */
export function claimTurnTimeoutOnline({ roomId, expectedVersion }) {
  return invokeGameAction('claim_timeout', { roomId, expectedVersion });
}
