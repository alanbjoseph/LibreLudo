import { COLOURS, COLOUR_META } from '../game/rules.js';
import {
  ensureAnonymousSession,
  getSavedDisplayName,
  saveDisplayName,
} from '../services/supabase.js';
import {
  buildInviteUrl,
  changeRoomColour,
  getRoomByCode,
  joinRoom,
  leaveRoom,
  normalizeRoomCode,
  startRoomGame,
} from '../services/rooms.js';
import { subscribeToRoom } from '../services/multiplayer.js';
import { bindRulesModal } from './home-view.js';

/**
 * Initialize the multiplayer waiting lobby (pages/lobby.html?room=CODE).
 */
export async function initLobbyView() {
  bindRulesModal();

  const loadingCard = document.getElementById('lobby-loading-card');
  const errorCard = document.getElementById('lobby-error-card');
  const errorMessage = document.getElementById('lobby-error-message');
  const joinCard = document.getElementById('lobby-join-card');
  const mainCard = document.getElementById('lobby-main-card');

  const inviteHeading = document.getElementById('invite-heading');
  const inviteSummary = document.getElementById('invite-summary');
  const inviteJoinForm = document.getElementById('invite-join-form');
  const inviteNameInput = document.getElementById('invite-display-name');
  const inviteJoinBtn = document.getElementById('invite-join-btn');
  const inviteJoinError = document.getElementById('invite-join-error');

  const roomCodeEl = document.getElementById('lobby-room-code');
  const shareLinkBtn = document.getElementById('share-link-btn');
  const copyCodeBtn = document.getElementById('copy-code-btn');
  const copyLinkBtn = document.getElementById('copy-link-btn');
  const playerCountLabel = document.getElementById('lobby-player-count-label');
  const timerLabel = document.getElementById('lobby-timer-label');
  const playersListEl = document.getElementById('lobby-players-list');
  const colourPickerEl = document.getElementById('lobby-colour-picker');
  const actionErrorEl = document.getElementById('lobby-action-error');
  const leaveBtn = document.getElementById('leave-lobby-btn');
  const hostControlsEl = document.getElementById('lobby-host-controls');
  const startMatchBtn = document.getElementById('start-match-btn');
  const waitingNoteEl = document.getElementById('lobby-waiting-note');

  const code = normalizeRoomCode(new URLSearchParams(window.location.search).get('room'));
  if (code.length !== 6) {
    loadingCard.classList.add('hidden');
    errorMessage.textContent = 'No valid 6-character room code was provided.';
    errorCard.classList.remove('hidden');
    return;
  }

  let session;
  try {
    session = await ensureAnonymousSession();
  } catch (err) {
    loadingCard.classList.add('hidden');
    errorMessage.textContent = err.message || 'Could not start anonymous session.';
    errorCard.classList.remove('hidden');
    return;
  }

  const myUserId = session.user.id;
  let room = null;
  let players = [];
  let onlineUserIds = new Set([myUserId]);
  let subscription = null;

  function showActionError(msg) {
    actionErrorEl.textContent = msg;
    actionErrorEl.classList.remove('hidden');
  }

  function clearActionError() {
    actionErrorEl.textContent = '';
    actionErrorEl.classList.add('hidden');
  }

  function navigateToGame() {
    subscription?.unsubscribe();
    window.location.href = `game.html?mode=online&room=${encodeURIComponent(code)}`;
  }

  function renderLobby() {
    if (!room) return;
    if (room.status === 'playing' || room.status === 'finished') {
      navigateToGame();
      return;
    }

    roomCodeEl.textContent = room.code;
    playerCountLabel.textContent = `Players (${players.length}/${room.max_players})`;
    timerLabel.textContent = room.timer_enabled ? '30s turn timer enabled' : 'Untimed turns';

    const me = players.find((p) => p.user_id === myUserId);
    const isHost = room.host_user_id === myUserId;

    playersListEl.innerHTML = '';
    for (let i = 0; i < room.max_players; i += 1) {
      const player = players[i];
      const row = document.createElement('div');
      if (!player) {
        row.className = 'lobby-player-row empty';
        row.textContent = 'Waiting for friend to join...';
        playersListEl.appendChild(row);
        continue;
      }

      row.className = 'lobby-player-row';
      const left = document.createElement('div');
      left.className = 'podium-left';

      const dot = document.createElement('span');
      dot.className = `colour-dot bg-${player.colour}`;

      const name = document.createElement('strong');
      name.textContent = player.user_id === myUserId ? `${player.display_name} (You)` : player.display_name;

      left.appendChild(dot);
      left.appendChild(name);

      const badges = document.createElement('div');
      badges.className = 'lobby-badges';

      if (player.user_id === room.host_user_id || player.is_host) {
        const hostBadge = document.createElement('span');
        hostBadge.className = 'pill-tag host';
        hostBadge.textContent = 'Host';
        badges.appendChild(hostBadge);
      }

      const isOnline = onlineUserIds.has(player.user_id);
      const presenceBadge = document.createElement('span');
      presenceBadge.className = `pill-tag ${isOnline ? 'online' : 'offline'}`;
      presenceBadge.textContent = isOnline ? 'Online' : 'Offline';
      badges.appendChild(presenceBadge);

      row.appendChild(left);
      row.appendChild(badges);
      playersListEl.appendChild(row);
    }

    // Colour picker buttons
    colourPickerEl.innerHTML = '';
    for (const colour of COLOURS) {
      const owner = players.find((p) => p.colour === colour);
      const isMine = me?.colour === colour;
      const isTaken = Boolean(owner && !isMine);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `colour-choice-btn${isMine ? ' mine' : ''}`;
      btn.disabled = isTaken || isMine;

      const dot = document.createElement('span');
      dot.className = `colour-dot bg-${colour}`;
      const label = document.createElement('span');
      label.textContent = isTaken ? `${COLOUR_META[colour].label} (Taken)` : COLOUR_META[colour].label;

      btn.appendChild(dot);
      btn.appendChild(label);
      btn.addEventListener('click', async () => {
        clearActionError();
        try {
          const res = await changeRoomColour({ roomId: room.id, colour });
          players = res.players;
          renderLobby();
        } catch (err) {
          showActionError(err.message);
        }
      });

      colourPickerEl.appendChild(btn);
    }

    if (isHost) {
      hostControlsEl.classList.remove('hidden');
      waitingNoteEl.classList.add('hidden');
      startMatchBtn.disabled = players.length < 2;
      startMatchBtn.textContent =
        players.length < 2 ? 'Need 2+ Players' : `Start Match (${players.length} Players)`;
    } else {
      hostControlsEl.classList.add('hidden');
      waitingNoteEl.classList.remove('hidden');
    }
  }

  function enterJoinedLobby(initialRoom, initialPlayers) {
    room = initialRoom;
    players = initialPlayers;
    loadingCard.classList.add('hidden');
    joinCard.classList.add('hidden');
    mainCard.classList.remove('hidden');

    const me = players.find((p) => p.user_id === myUserId);
    subscription?.unsubscribe();
    subscription = subscribeToRoom({
      roomId: room.id,
      userId: myUserId,
      displayName: me?.display_name || 'Player',
      onRoomUpdate: (updatedRoom) => {
        room = updatedRoom;
        renderLobby();
      },
      onPlayersUpdate: (updatedPlayers) => {
        players = updatedPlayers;
        renderLobby();
      },
      onPresenceChange: (onlineSet) => {
        onlineUserIds = onlineSet;
        renderLobby();
      },
    });

    renderLobby();
  }

  async function refreshOnResume() {
    if (!room) return;
    try {
      const res = await getRoomByCode(code);
      if (res.isMember) {
        room = res.room;
        players = res.players;
        renderLobby();
      }
    } catch {
      // Ignore transient offline refresh failure.
    }
  }

  async function flashCopied(button, originalText) {
    button.textContent = 'Copied!';
    setTimeout(() => {
      button.textContent = originalText;
    }, 1600);
  }

  copyCodeBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code);
      flashCopied(copyCodeBtn, 'Copy Code');
    } catch {
      showActionError(`Room code: ${code}`);
    }
  });

  copyLinkBtn.addEventListener('click', async () => {
    const url = buildInviteUrl(code);
    try {
      await navigator.clipboard.writeText(url);
      flashCopied(copyLinkBtn, 'Copy Link');
    } catch {
      showActionError(`Invite link: ${url}`);
    }
  });

  shareLinkBtn?.addEventListener('click', async () => {
    const url = buildInviteUrl(code);
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `Join my Ludo room (${code})`,
          text: `Join my Classic Ludo match with room code ${code}:`,
          url,
        });
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      flashCopied(shareLinkBtn, 'Share Link');
    } catch {
      showActionError(`Invite link: ${url}`);
    }
  });

  leaveBtn.addEventListener('click', async () => {
    leaveBtn.disabled = true;
    try {
      if (room) {
        await leaveRoom({ roomId: room.id });
      }
    } finally {
      subscription?.unsubscribe();
      window.location.href = '../index.html';
    }
  });

  startMatchBtn.addEventListener('click', async () => {
    clearActionError();
    startMatchBtn.disabled = true;
    startMatchBtn.textContent = 'Starting...';
    try {
      const res = await startRoomGame({ roomId: room.id });
      room = res.room;
      renderLobby();
    } catch (err) {
      showActionError(err.message);
      renderLobby();
    }
  });

  window.addEventListener('focus', refreshOnResume);
  window.addEventListener('online', refreshOnResume);

  try {
    const res = await getRoomByCode(code);
    loadingCard.classList.add('hidden');

    if (res.isMember) {
      enterJoinedLobby(res.room, res.players);
      return;
    }

    const summary = res.roomSummary;
    if (summary.status !== 'lobby') {
      errorMessage.textContent = 'This match has already started or ended, and you are not a participant.';
      errorCard.classList.remove('hidden');
      return;
    }

    inviteHeading.textContent = `Join Room ${summary.code}`;
    inviteSummary.textContent = `${summary.playerCount}/${summary.max_players} players currently in lobby.`;
    inviteNameInput.value = getSavedDisplayName();
    joinCard.classList.remove('hidden');

    inviteJoinForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      inviteJoinError.classList.add('hidden');
      const displayName = inviteNameInput.value.trim();
      if (!displayName) return;

      saveDisplayName(displayName);
      inviteJoinBtn.disabled = true;
      inviteJoinBtn.textContent = 'Joining...';
      try {
        const joined = await joinRoom({ code: summary.code, displayName });
        enterJoinedLobby(joined.room, joined.players);
      } catch (err) {
        inviteJoinError.textContent = err.message;
        inviteJoinError.classList.remove('hidden');
        inviteJoinBtn.disabled = false;
        inviteJoinBtn.textContent = 'Join Lobby';
      }
    });
  } catch (err) {
    loadingCard.classList.add('hidden');
    errorMessage.textContent = err.message || 'Could not load room.';
    errorCard.classList.remove('hidden');
  }
}
