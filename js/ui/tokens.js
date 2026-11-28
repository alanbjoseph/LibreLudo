import { COLOUR_META, FINISH_PROGRESS, MAIN_TRACK_LAST_PROGRESS } from '../game/rules.js';
import { getBoardCoordForProgress, getTrackIndex } from '../game/movement.js';
import { coordToPixelCenter, createSvgElement } from './board.js';

const CLUSTER_OFFSETS = {
  1: [{ dx: 0, dy: 0 }],
  2: [{ dx: -8, dy: 0 }, { dx: 8, dy: 0 }],
  3: [{ dx: 0, dy: -8 }, { dx: -8, dy: 7 }, { dx: 8, dy: 7 }],
  4: [{ dx: -8, dy: -8 }, { dx: 8, dy: -8 }, { dx: -8, dy: 8 }, { dx: 8, dy: 8 }],
  5: [
    { dx: 0, dy: -9 },
    { dx: -9, dy: -1 },
    { dx: 9, dy: -1 },
    { dx: -6, dy: 9 },
    { dx: 6, dy: 9 },
  ],
  6: [
    { dx: -9, dy: -8 },
    { dx: 0, dy: -8 },
    { dx: 9, dy: -8 },
    { dx: -9, dy: 8 },
    { dx: 0, dy: 8 },
    { dx: 9, dy: 8 },
  ],
};

function getClusterOffset(count, slotIndex) {
  const clamped = Math.min(6, Math.max(1, count));
  const table = CLUSTER_OFFSETS[clamped];
  return table[slotIndex % table.length];
}

function getTokenScale(count) {
  if (count <= 1) return 1;
  if (count <= 4) return 0.74;
  return 0.62;
}

/**
 * Render all non-forfeited player tokens onto #board-tokens-layer with
 * overlap offsets, blockade indicators, and movable-token highlights.
 * @param {SVGSVGElement} svgRoot
 * @param {object} state
 * @param {{ currentPlayerId: string|null, movableIndices: Set<number>, overrideCoord?: { playerId: string, tokenIndex: number, progress: number } | null }} options
 */
export function renderTokens(svgRoot, state, options = {}) {
  const layer = svgRoot.querySelector('#board-tokens-layer');
  if (!layer) return;

  const {
    currentPlayerId = null,
    movableIndices = new Set(),
    overrideCoord = null,
  } = options;

  // Count same-colour tokens per main-track square to mark protected blockades.
  const colourSquareCounts = new Map();
  for (const player of state.players) {
    if (player.forfeited) continue;
    player.tokens.forEach((prog, tokenIndex) => {
      const effectiveProg =
        overrideCoord && overrideCoord.playerId === player.id && overrideCoord.tokenIndex === tokenIndex
          ? overrideCoord.progress
          : prog;
      if (effectiveProg >= 0 && effectiveProg <= MAIN_TRACK_LAST_PROGRESS) {
        const trackIdx = getTrackIndex(player.colour, effectiveProg);
        const key = `${player.colour}:${trackIdx}`;
        colourSquareCounts.set(key, (colourSquareCounts.get(key) || 0) + 1);
      }
    });
  }

  // Group tokens by visual cell so co-located pieces fan out cleanly.
  const buckets = new Map();
  const entries = [];

  for (const player of state.players) {
    if (player.forfeited) continue;
    player.tokens.forEach((prog, tokenIndex) => {
      const effectiveProg =
        overrideCoord && overrideCoord.playerId === player.id && overrideCoord.tokenIndex === tokenIndex
          ? overrideCoord.progress
          : prog;

      const coord = getBoardCoordForProgress(player.colour, tokenIndex, effectiveProg);
      const bucketKey =
        effectiveProg === -1
          ? `yard:${player.colour}:${tokenIndex}`
          : `${coord.row.toFixed(2)},${coord.col.toFixed(2)}`;

      const isMovable = player.id === currentPlayerId && movableIndices.has(tokenIndex);
      const trackIdx =
        effectiveProg >= 0 && effectiveProg <= MAIN_TRACK_LAST_PROGRESS
          ? getTrackIndex(player.colour, effectiveProg)
          : null;
      const inBlockade =
        trackIdx !== null && (colourSquareCounts.get(`${player.colour}:${trackIdx}`) || 0) >= 2;

      const entry = {
        player,
        tokenIndex,
        progress: effectiveProg,
        coord,
        bucketKey,
        isMovable,
        inBlockade,
      };
      entries.push(entry);

      if (!buckets.has(bucketKey)) {
        buckets.set(bucketKey, []);
      }
      buckets.get(bucketKey).push(entry);
    });
  }

  // Sort movable tokens last so they render on top and receive clicks cleanly.
  entries.sort((a, b) => Number(a.isMovable) - Number(b.isMovable));

  layer.innerHTML = '';

  for (const entry of entries) {
    const bucket = buckets.get(entry.bucketKey);
    const slotIdx = bucket.indexOf(entry);
    const center = coordToPixelCenter(entry.coord);
    const offset = getClusterOffset(bucket.length, slotIdx);
    const scale = entry.progress === FINISH_PROGRESS ? Math.min(0.72, getTokenScale(bucket.length)) : getTokenScale(bucket.length);
    const meta = COLOUR_META[entry.player.colour];

    const cx = center.x + offset.dx;
    const cy = center.y + offset.dy;

    const groupAttrs = {
      class: `ludo-token${entry.isMovable ? ' movable' : ''}`,
      'data-player-id': entry.player.id,
      'data-token-index': entry.tokenIndex,
      transform: `translate(${cx.toFixed(1)} ${cy.toFixed(1)}) scale(${scale})`,
    };

    if (entry.isMovable) {
      groupAttrs.tabindex = '0';
      groupAttrs.role = 'button';
      groupAttrs['aria-label'] = `Move ${meta.label} token ${entry.tokenIndex + 1}`;
    }

    const tokenGroup = createSvgElement('g', groupAttrs);

    if (entry.isMovable) {
      tokenGroup.appendChild(
        createSvgElement('circle', {
          class: 'token-pulse',
          cx: 0,
          cy: 0,
          r: 18,
          fill: 'none',
          stroke: '#0f172a',
          'stroke-width': 3,
        })
      );
    }

    // Soft drop shadow
    tokenGroup.appendChild(
      createSvgElement('circle', {
        cx: 0,
        cy: 2.2,
        r: 13.5,
        fill: 'rgba(15, 23, 42, 0.34)',
      })
    );

    // Outer token disc
    tokenGroup.appendChild(
      createSvgElement('circle', {
        cx: 0,
        cy: 0,
        r: 13.5,
        fill: meta.hex,
        stroke: entry.inBlockade ? '#0f172a' : '#ffffff',
        'stroke-width': entry.inBlockade ? 2.8 : 2.4,
      })
    );

    // Inner token ring
    tokenGroup.appendChild(
      createSvgElement('circle', {
        cx: 0,
        cy: 0,
        r: 7.4,
        fill: meta.softHex,
        stroke: meta.darkHex,
        'stroke-width': 1.4,
      })
    );

    if (entry.inBlockade) {
      tokenGroup.appendChild(
        createSvgElement('circle', {
          cx: 0,
          cy: 0,
          r: 2.8,
          fill: '#0f172a',
        })
      );
    }

    layer.appendChild(tokenGroup);
  }
}

/**
 * Attach delegated click and keyboard handlers on #board-tokens-layer for movable tokens.
 * @param {SVGSVGElement} svgRoot
 * @param {(tokenIndex: number) => void} onSelect
 */
export function bindTokenSelection(svgRoot, onSelect) {
  svgRoot.addEventListener('click', (event) => {
    const tokenEl = event.target.closest('.ludo-token.movable');
    if (!tokenEl) return;
    const tokenIndex = Number(tokenEl.getAttribute('data-token-index'));
    if (Number.isInteger(tokenIndex)) {
      onSelect(tokenIndex);
    }
  });

  svgRoot.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const tokenEl = event.target.closest('.ludo-token.movable');
    if (!tokenEl) return;
    event.preventDefault();
    const tokenIndex = Number(tokenEl.getAttribute('data-token-index'));
    if (Number.isInteger(tokenIndex)) {
      onSelect(tokenIndex);
    }
  });
}
