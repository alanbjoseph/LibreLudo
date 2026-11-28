/**
 * Classic Ludo board geometry, colour definitions, and frozen V1 rule constants.
 * Pure ESM module shared between browser clients and Supabase Edge Functions.
 */

export const COLOURS = ['red', 'green', 'yellow', 'blue'];

export const COLOUR_META = {
  red: {
    label: 'Red',
    startOffset: 0,
    hex: '#e11d48',
    darkHex: '#9f1239',
    softHex: '#ffe4e6',
    textOnColour: '#ffffff',
  },
  green: {
    label: 'Green',
    startOffset: 13,
    hex: '#16a34a',
    darkHex: '#166534',
    softHex: '#dcfce7',
    textOnColour: '#ffffff',
  },
  yellow: {
    label: 'Yellow',
    startOffset: 26,
    hex: '#eab308',
    darkHex: '#a16207',
    softHex: '#fef9c3',
    textOnColour: '#1e293b',
  },
  blue: {
    label: 'Blue',
    startOffset: 39,
    hex: '#2563eb',
    darkHex: '#1e40af',
    softHex: '#dbeafe',
    textOnColour: '#ffffff',
  },
};

export const MAIN_TRACK_LENGTH = 52;
export const MAIN_TRACK_LAST_PROGRESS = 50;
export const HOME_PATH_START = 51;
export const FINISH_PROGRESS = 56;
export const TOKENS_PER_PLAYER = 4;
export const MAX_CONSECUTIVE_SIXES = 3;
export const TURN_DURATION_SECONDS = 30;
export const MAX_MISSED_TURNS = 4;

/** 8 safe squares on the 52-cell main track: 4 coloured starts + 4 star squares. */
export const START_TRACK_INDICES = {
  red: 0,
  green: 13,
  yellow: 26,
  blue: 39,
};

export const STAR_TRACK_INDICES = [8, 21, 34, 47];

export const SAFE_TRACK_INDICES = new Set([
  ...Object.values(START_TRACK_INDICES),
  ...STAR_TRACK_INDICES,
]);

/**
 * Clockwise 52-square main track in 15x15 grid coordinates (row 0..14, col 0..14).
 * Index 0 is Red's start at (6, 1).
 */
export const MAIN_TRACK_COORDS = [
  { row: 6, col: 1 },
  { row: 6, col: 2 },
  { row: 6, col: 3 },
  { row: 6, col: 4 },
  { row: 6, col: 5 },
  { row: 5, col: 6 },
  { row: 4, col: 6 },
  { row: 3, col: 6 },
  { row: 2, col: 6 },
  { row: 1, col: 6 },
  { row: 0, col: 6 },
  { row: 0, col: 7 },
  { row: 0, col: 8 },
  { row: 1, col: 8 },
  { row: 2, col: 8 },
  { row: 3, col: 8 },
  { row: 4, col: 8 },
  { row: 5, col: 8 },
  { row: 6, col: 9 },
  { row: 6, col: 10 },
  { row: 6, col: 11 },
  { row: 6, col: 12 },
  { row: 6, col: 13 },
  { row: 6, col: 14 },
  { row: 7, col: 14 },
  { row: 8, col: 14 },
  { row: 8, col: 13 },
  { row: 8, col: 12 },
  { row: 8, col: 11 },
  { row: 8, col: 10 },
  { row: 8, col: 9 },
  { row: 9, col: 8 },
  { row: 10, col: 8 },
  { row: 11, col: 8 },
  { row: 12, col: 8 },
  { row: 13, col: 8 },
  { row: 14, col: 8 },
  { row: 14, col: 7 },
  { row: 14, col: 6 },
  { row: 13, col: 6 },
  { row: 12, col: 6 },
  { row: 11, col: 6 },
  { row: 10, col: 6 },
  { row: 9, col: 6 },
  { row: 8, col: 5 },
  { row: 8, col: 4 },
  { row: 8, col: 3 },
  { row: 8, col: 2 },
  { row: 8, col: 1 },
  { row: 8, col: 0 },
  { row: 7, col: 0 },
  { row: 6, col: 0 },
];

/** Five private home-column coordinates (progress 51..55) for each colour. */
export const HOME_PATH_COORDS = {
  red: [
    { row: 7, col: 1 },
    { row: 7, col: 2 },
    { row: 7, col: 3 },
    { row: 7, col: 4 },
    { row: 7, col: 5 },
  ],
  green: [
    { row: 1, col: 7 },
    { row: 2, col: 7 },
    { row: 3, col: 7 },
    { row: 4, col: 7 },
    { row: 5, col: 7 },
  ],
  yellow: [
    { row: 7, col: 13 },
    { row: 7, col: 12 },
    { row: 7, col: 11 },
    { row: 7, col: 10 },
    { row: 7, col: 9 },
  ],
  blue: [
    { row: 13, col: 7 },
    { row: 12, col: 7 },
    { row: 11, col: 7 },
    { row: 10, col: 7 },
    { row: 9, col: 7 },
  ],
};

/** Four home yard slot positions (in grid cell units, fractional allowed) for tokens 0..3. */
export const YARD_SLOT_COORDS = {
  red: [
    { row: 1.5, col: 1.5 },
    { row: 1.5, col: 3.5 },
    { row: 3.5, col: 1.5 },
    { row: 3.5, col: 3.5 },
  ],
  green: [
    { row: 1.5, col: 10.5 },
    { row: 1.5, col: 12.5 },
    { row: 3.5, col: 10.5 },
    { row: 3.5, col: 12.5 },
  ],
  yellow: [
    { row: 10.5, col: 10.5 },
    { row: 10.5, col: 12.5 },
    { row: 12.5, col: 10.5 },
    { row: 12.5, col: 12.5 },
  ],
  blue: [
    { row: 10.5, col: 1.5 },
    { row: 10.5, col: 3.5 },
    { row: 12.5, col: 1.5 },
    { row: 12.5, col: 3.5 },
  ],
};

/** Center triangle focal coordinates (progress 56) in grid cell units. */
export const CENTER_FINISH_COORDS = {
  red: { row: 7, col: 6.2 },
  green: { row: 6.2, col: 7 },
  yellow: { row: 7, col: 7.8 },
  blue: { row: 7.8, col: 7 },
};

/**
 * Return recommended default colours for a given player count.
 * 2-player matches receive diagonally opposite corners (Red vs Yellow).
 * @param {number} count
 * @returns {string[]}
 */
export function defaultColoursForCount(count) {
  if (count === 2) return ['red', 'yellow'];
  if (count === 3) return ['red', 'green', 'yellow'];
  return ['red', 'green', 'yellow', 'blue'];
}

/**
 * Check whether a main-track square index (0..51) is protected from captures.
 * @param {number|null} trackIndex
 * @returns {boolean}
 */
export function isSafeTrackSquare(trackIndex) {
  return trackIndex !== null && SAFE_TRACK_INDICES.has(trackIndex);
}
