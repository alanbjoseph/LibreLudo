import { COLOURS, COLOUR_META, defaultColoursForCount } from '../game/rules.js';
import { getSavedDisplayName, saveDisplayName } from '../services/supabase.js';
import { createRoom, joinRoom, normalizeRoomCode } from '../services/rooms.js';

export const LOCAL_CONFIG_KEY = 'ludo_local_config_v1';
export const LOCAL_STATE_KEY = 'ludo_local_state_v1';

function loadSavedConfig() {
  try {
    const raw = localStorage.getItem(LOCAL_CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.players) && parsed.players.length >= 2 && parsed.players.length <= 4) {
      return parsed;
    }
  } catch {
    // Ignore malformed localStorage entries.
  }
  return null;
}

function loadSavedMatch() {
  try {
    const raw = localStorage.getItem(LOCAL_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.status === 'playing' && Array.isArray(parsed?.players)) {
      return parsed;
    }
  } catch {
    // Ignore malformed localStorage entries.
  }
  return null;
}

function extractRoomCodeInput(rawValue) {
  const trimmed = String(rawValue || '').trim();
  if (trimmed.includes('room=')) {
    try {
      const parsed = new URL(trimmed);
      const fromUrl = parsed.searchParams.get('room');
      if (fromUrl) return normalizeRoomCode(fromUrl).slice(0, 6);
    } catch {
      // Fall through to regex extraction for partial pasted links.
      const match = trimmed.match(/room=([A-Za-z0-9]+)/i);
      if (match) return normalizeRoomCode(match[1]).slice(0, 6);
    }
  }
  return normalizeRoomCode(trimmed).slice(0, 6);
}

/**
 * Bind click and backdrop close handlers for the Rules dialog if present.
 */
export function bindRulesModal() {
  const modal = document.getElementById('rules-modal');
  const openBtn = document.getElementById('open-rules-btn');
  if (!modal || !openBtn) return;

  openBtn.addEventListener('click', () => modal.showModal());
  modal.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => modal.close());
  });
  modal.addEventListener('click', (event) => {
    if (event.target === modal) modal.close();
  });
}

function showInlineError(el, message) {
  el.textContent = message;
  el.classList.remove('hidden');
}

function clearInlineError(el) {
  el.textContent = '';
  el.classList.add('hidden');
}

/**
 * Initialize the home wizard screen (Mode selection -> Pass & Play or Online Create/Join).
 */
export function initHomeView() {
  bindRulesModal();

  const modeStep = document.getElementById('home-mode-step');
  const localStep = document.getElementById('local-setup-step');
  const onlineStep = document.getElementById('online-step');

  const chooseLocalBtn = document.getElementById('choose-local-btn');
  const chooseOnlineBtn = document.getElementById('choose-online-btn');
  const localBackBtn = document.getElementById('local-back-btn');
  const onlineBackBtn = document.getElementById('online-back-btn');

  const onlineSubtitle = document.getElementById('online-subtitle');
  const onlineChoiceView = document.getElementById('online-choice-view');
  const createRoomForm = document.getElementById('create-room-form');
  const joinRoomForm = document.getElementById('join-room-form');
  const chooseCreateBtn = document.getElementById('choose-create-btn');
  const chooseJoinBtn = document.getElementById('choose-join-btn');

  const createNameInput = document.getElementById('create-display-name');
  const onlineMaxGroup = document.getElementById('online-max-group');
  const createRoomBtn = document.getElementById('create-room-btn');
  const createErrorEl = document.getElementById('create-room-error');

  const joinNameInput = document.getElementById('join-display-name');
  const joinCodeInput = document.getElementById('join-room-code');
  const joinRoomBtn = document.getElementById('join-room-btn');
  const joinErrorEl = document.getElementById('join-room-error');

  let onlineSubStep = 'choice'; // 'choice' | 'create' | 'join'
  let onlineMaxPlayers = 4;

  function setScreen(viewName) {
    modeStep.classList.toggle('hidden', viewName !== 'mode');
    localStep.classList.toggle('hidden', viewName !== 'local');
    onlineStep.classList.toggle('hidden', !viewName.startsWith('online'));

    if (viewName.startsWith('online')) {
      onlineSubStep = viewName.replace('online-', '');
      onlineChoiceView.classList.toggle('hidden', onlineSubStep !== 'choice');
      createRoomForm.classList.toggle('hidden', onlineSubStep !== 'create');
      joinRoomForm.classList.toggle('hidden', onlineSubStep !== 'join');

      const subtitles = {
        choice: 'Create a new room or join an existing one.',
        create: 'Enter your name to create a room and share the invite link.',
        join: 'Enter your name and room code to join the lobby.',
      };
      onlineSubtitle.textContent = subtitles[onlineSubStep] || subtitles.choice;
    }
  }

  chooseLocalBtn.addEventListener('click', () => setScreen('local'));
  chooseOnlineBtn.addEventListener('click', () => setScreen('online-choice'));
  localBackBtn.addEventListener('click', () => setScreen('mode'));

  onlineBackBtn.addEventListener('click', () => {
    clearInlineError(createErrorEl);
    clearInlineError(joinErrorEl);
    if (onlineSubStep === 'choice') {
      setScreen('mode');
    } else {
      setScreen('online-choice');
    }
  });

  chooseCreateBtn.addEventListener('click', () => {
    clearInlineError(createErrorEl);
    createNameInput.value = createNameInput.value || getSavedDisplayName();
    setScreen('online-create');
    createNameInput.focus();
  });

  chooseJoinBtn.addEventListener('click', () => {
    clearInlineError(joinErrorEl);
    joinNameInput.value = joinNameInput.value || getSavedDisplayName();
    setScreen('online-join');
    joinNameInput.focus();
  });

  onlineMaxGroup.addEventListener('click', (event) => {
    const btn = event.target.closest('.seg-btn');
    if (!btn) return;
    const count = Number(btn.dataset.count);
    if (count < 2 || count > 4) return;
    onlineMaxPlayers = count;
    onlineMaxGroup.querySelectorAll('.seg-btn').forEach((item) => {
      const active = Number(item.dataset.count) === count;
      item.classList.toggle('active', active);
      item.setAttribute('aria-pressed', String(active));
    });
  });

  createRoomForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearInlineError(createErrorEl);

    const displayName = createNameInput.value.trim();
    if (!displayName) {
      showInlineError(createErrorEl, 'Please enter your name first.');
      createNameInput.focus();
      return;
    }
    saveDisplayName(displayName);

    createRoomBtn.disabled = true;
    createRoomBtn.textContent = 'Creating Room...';
    try {
      const { room } = await createRoom({
        displayName,
        maxPlayers: onlineMaxPlayers,
        timerEnabled: true,
      });
      window.location.href = `pages/lobby.html?room=${encodeURIComponent(room.code)}`;
    } catch (err) {
      showInlineError(createErrorEl, err.message || 'Could not create room.');
      createRoomBtn.disabled = false;
      createRoomBtn.textContent = 'Create Room & Get Share Link';
    }
  });

  joinCodeInput.addEventListener('input', () => {
    const raw = joinCodeInput.value;
    if (!raw.includes('http') && !raw.includes('room=')) {
      joinCodeInput.value = normalizeRoomCode(raw).slice(0, 6);
    }
  });

  joinRoomForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearInlineError(joinErrorEl);

    const displayName = joinNameInput.value.trim();
    if (!displayName) {
      showInlineError(joinErrorEl, 'Please enter your name first.');
      joinNameInput.focus();
      return;
    }

    const code = extractRoomCodeInput(joinCodeInput.value);
    joinCodeInput.value = code;
    if (code.length !== 6) {
      showInlineError(joinErrorEl, 'Enter a valid 6-character room code or invite link.');
      joinCodeInput.focus();
      return;
    }

    saveDisplayName(displayName);
    joinRoomBtn.disabled = true;
    joinRoomBtn.textContent = 'Joining Lobby...';
    try {
      const res = await joinRoom({ code, displayName });
      if (res.room.status === 'playing' || res.room.status === 'finished') {
        window.location.href = `pages/game.html?mode=online&room=${encodeURIComponent(res.room.code)}`;
      } else {
        window.location.href = `pages/lobby.html?room=${encodeURIComponent(res.room.code)}`;
      }
    } catch (err) {
      showInlineError(joinErrorEl, err.message || 'Could not join room.');
      joinRoomBtn.disabled = false;
      joinRoomBtn.textContent = 'Join Game Lobby';
    }
  });

  // If arriving via ?room=CODE, jump directly to Join Room with code pre-filled.
  const urlCode = normalizeRoomCode(new URLSearchParams(window.location.search).get('room'));
  if (urlCode) {
    joinNameInput.value = getSavedDisplayName();
    joinCodeInput.value = urlCode.slice(0, 6);
    setScreen('online-join');
  } else {
    setScreen('mode');
  }

  // Pass & Play setup initialization
  const savedConfig = loadSavedConfig();
  let playerCount = savedConfig ? savedConfig.players.length : 4;
  const timerEnabled = savedConfig ? Boolean(savedConfig.timerEnabled) : true;
  let slots = savedConfig
    ? savedConfig.players.map((p) => ({ name: p.name, colour: p.colour }))
    : defaultColoursForCount(4).map((colour, idx) => ({
        name: `Player ${idx + 1}`,
        colour,
      }));

  const countGroup = document.getElementById('player-count-group');
  const slotsContainer = document.getElementById('player-slots');
  const timerToggle = document.getElementById('timer-toggle');
  const setupForm = document.getElementById('local-setup-form');

  const resumeBanner = document.getElementById('resume-banner');
  const resumeSummary = document.getElementById('resume-summary');
  const resumeBtn = document.getElementById('resume-game-btn');
  const discardBtn = document.getElementById('discard-game-btn');

  const activeMatch = loadSavedMatch();
  if (activeMatch && resumeBanner) {
    const current = activeMatch.players[activeMatch.currentTurnIndex];
    resumeSummary.textContent = `${activeMatch.players.length} players · ${current?.name || 'Active'}'s turn`;
    resumeBanner.classList.remove('hidden');

    resumeBtn.addEventListener('click', () => {
      window.location.href = 'pages/game.html?mode=local';
    });
    discardBtn.addEventListener('click', () => {
      localStorage.removeItem(LOCAL_STATE_KEY);
      resumeBanner.classList.add('hidden');
    });
  }

  timerToggle.checked = timerEnabled;

  function syncSlotCount(newCount) {
    playerCount = newCount;
    const defaults = defaultColoursForCount(newCount);
    const nextSlots = [];

    for (let i = 0; i < newCount; i += 1) {
      const existing = slots[i];
      nextSlots.push({
        name: existing?.name || `Player ${i + 1}`,
        colour: defaults[i],
      });
    }
    slots = nextSlots;
    renderCountButtons();
    renderSlots();
  }

  function cycleSlotColour(slotIndex) {
    const currentColour = slots[slotIndex].colour;
    const nextColour = COLOURS[(COLOURS.indexOf(currentColour) + 1) % COLOURS.length];
    const conflictingSlot = slots.findIndex((s, idx) => idx !== slotIndex && s.colour === nextColour);
    if (conflictingSlot !== -1) {
      slots[conflictingSlot].colour = currentColour;
    }
    slots[slotIndex].colour = nextColour;
    renderSlots();
  }

  function renderCountButtons() {
    countGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      const count = Number(btn.dataset.count);
      const active = count === playerCount;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  function renderSlots() {
    slotsContainer.innerHTML = '';
    slots.forEach((slot, index) => {
      const row = document.createElement('div');
      row.className = 'player-slot';

      const swatch = document.createElement('button');
      swatch.type = 'button';
      swatch.className = 'colour-swatch-btn';
      swatch.style.backgroundColor = COLOUR_META[slot.colour].hex;
      swatch.title = `${COLOUR_META[slot.colour].label} — click to swap colour`;
      swatch.setAttribute('aria-label', `Player ${index + 1} colour ${COLOUR_META[slot.colour].label}`);
      swatch.addEventListener('click', () => cycleSlotColour(index));

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'slot-name-input';
      input.maxLength = 18;
      input.value = slot.name;
      input.placeholder = `Player ${index + 1}`;
      input.setAttribute('aria-label', `Player ${index + 1} name`);
      input.addEventListener('input', (event) => {
        slots[index].name = event.target.value;
      });

      row.appendChild(swatch);
      row.appendChild(input);
      slotsContainer.appendChild(row);
    });
  }

  countGroup.addEventListener('click', (event) => {
    const btn = event.target.closest('.seg-btn');
    if (!btn) return;
    const count = Number(btn.dataset.count);
    if (count >= 2 && count <= 4 && count !== playerCount) {
      syncSlotCount(count);
    }
  });

  setupForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const config = {
      timerEnabled: timerToggle.checked,
      players: slots.map((slot, index) => ({
        id: `p${index + 1}`,
        name: slot.name.trim() || `Player ${index + 1}`,
        colour: slot.colour,
      })),
    };
    localStorage.setItem(LOCAL_CONFIG_KEY, JSON.stringify(config));
    localStorage.removeItem(LOCAL_STATE_KEY);
    window.location.href = 'pages/game.html?mode=local';
  });

  renderCountButtons();
  renderSlots();
}
