import { COLOUR_META, FINISH_PROGRESS, MAIN_TRACK_LAST_PROGRESS } from '../game/rules.js';
import { getBoardCoordForProgress, getTrackIndex, resolveLanding } from '../game/movement.js';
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

function buildOverrideLookup(overrideCoord, overridePositions) {
  const map = new Map();
  if (overrideCoord) {
    map.set(`${overrideCoord.playerId}:${overrideCoord.tokenIndex}`, overrideCoord);
  }
  if (Array.isArray(overridePositions)) {
    for (const item of overridePositions) {
      map.set(`${item.playerId}:${item.tokenIndex}`, item);
    }
  }
  return map;
}

/**
 * Render destination preview rings (and connector line on hover/focus) onto #board-preview-layer
 * during the MOVE phase so players immediately see landing squares and capture opportunities.
 * @param {SVGSVGElement} svgRoot
 * @param {object} state
 * @param {{ legalMoves: Array<{ tokenIndex: number, fromProgress: number, toProgress: number }>, hoveredTokenIndex?: number | null }} options
 */
export function renderMovePreviews(svgRoot, state, { legalMoves = [], hoveredTokenIndex = null } = {}) {
  const layer = svgRoot.querySelector('#board-preview-layer');
  if (!layer) return;
  layer.innerHTML = '';

  if (state.status !== 'playing' || state.phase !== 'MOVE' || legalMoves.length === 0) {
    return;
  }

  const activePlayer = state.players[state.currentTurnIndex];
  const meta = COLOUR_META[activePlayer.colour];
  const seenTargets = new Set();

  for (const move of legalMoves) {
    const isFocused = hoveredTokenIndex === move.tokenIndex;
    const destCoord = getBoardCoordForProgress(activePlayer.colour, move.tokenIndex, move.toProgress);
    const destCenter = coordToPixelCenter(destCoord);
    const { capturedTokens } = resolveLanding(state, activePlayer.id, move.toProgress);
    const isCapture = capturedTokens.length > 0;
    const isFinish = move.toProgress === FINISH_PROGRESS;
    const ringColour = isCapture ? '#dc2626' : isFinish ? '#eab308' : meta.hex;

    if (isFocused) {
      const fromCoord = getBoardCoordForProgress(activePlayer.colour, move.tokenIndex, move.fromProgress);
      const fromCenter = coordToPixelCenter(fromCoord);
      layer.appendChild(
        createSvgElement('line', {
          x1: fromCenter.x,
          y1: fromCenter.y,
          x2: destCenter.x,
          y2: destCenter.y,
          stroke: ringColour,
          'stroke-width': 3,
          'stroke-dasharray': '6 5',
          'stroke-linecap': 'round',
          opacity: 0.78,
        })
      );
    }

    const targetKey = `${destCoord.row.toFixed(2)},${destCoord.col.toFixed(2)}:${isFocused ? '1' : '0'}`;
    if (seenTargets.has(targetKey)) continue;
    seenTargets.add(targetKey);

    layer.appendChild(
      createSvgElement('circle', {
        class: `preview-ring${isFocused ? ' focused' : ''}${isCapture ? ' capture' : ''}`,
        cx: destCenter.x,
        cy: destCenter.y,
        r: isFocused ? 17 : 14,
        fill: isFocused ? `${ringColour}24` : 'none',
        stroke: ringColour,
        'stroke-width': isFocused ? 3 : 2.2,
        'stroke-dasharray': isFocused ? 'none' : '4 3',
        opacity: isFocused ? 0.96 : 0.72,
      })
    );
  }
}

/**
 * Render all non-forfeited player tokens onto #board-tokens-layer with
 * overlap offsets, blockade indicators, flying return coordinates, and movable highlights.
 * @param {SVGSVGElement} svgRoot
 * @param {object} state
 * @param {{
 *   currentPlayerId?: string|null,
 *   movableIndices?: Set<number>,
 *   overrideCoord?: { playerId: string, tokenIndex: number, progress: number } | null,
 *   overridePositions?: Array<{ playerId: string, tokenIndex: number, progress?: number, coord?: { row: number, col: number } }> | null
 * }} options
 */
export function renderTokens(svgRoot, state, options = {}) {
  const layer = svgRoot.querySelector('#board-tokens-layer');
  if (!layer) return;

  const {
    currentPlayerId = null,
    movableIndices = new Set(),
    overrideCoord = null,
    overridePositions = null,
  } = options;

  const overrides = buildOverrideLookup(overrideCoord, overridePositions);

  // Count same-colour tokens per main-track square to mark protected blockades.
  const colourSquareCounts = new Map();
  for (const player of state.players) {
    if (player.forfeited) continue;
    player.tokens.forEach((prog, tokenIndex) => {
      const override = overrides.get(`${player.id}:${tokenIndex}`);
      if (override?.coord) return;
      const effectiveProg = typeof override?.progress === 'number' ? override.progress : prog;
      if (effectiveProg >= 0 && effectiveProg <= MAIN_TRACK_LAST_PROGRESS) {
        const trackIdx = getTrackIndex(player.colour, effectiveProg);
        const key = `${player.colour}:${trackIdx}`;
        colourSquareCounts.set(key, (colourSquareCounts.get(key) || 0) + 1);
      }
    });
  }

  // Group stationary tokens by visual cell so co-located pieces fan out cleanly.
  const buckets = new Map();
  const entries = [];

  for (const player of state.players) {
    if (player.forfeited) continue;
    player.tokens.forEach((prog, tokenIndex) => {
      const override = overrides.get(`${player.id}:${tokenIndex}`);
      const hasCustomCoord = Boolean(override?.coord);
      const effectiveProg = typeof override?.progress === 'number' ? override.progress : prog;

      const coord = hasCustomCoord
        ? override.coord
        : getBoardCoordForProgress(player.colour, tokenIndex, effectiveProg);

      const bucketKey = hasCustomCoord
        ? `flying:${player.id}:${tokenIndex}`
        : effectiveProg === -1
          ? `yard:${player.colour}:${tokenIndex}`
          : `${coord.row.toFixed(2)},${coord.col.toFixed(2)}`;

      const isMovable = player.id === currentPlayerId && movableIndices.has(tokenIndex);
      const trackIdx =
        !hasCustomCoord && effectiveProg >= 0 && effectiveProg <= MAIN_TRACK_LAST_PROGRESS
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
        hasCustomCoord,
      };
      entries.push(entry);

      if (!buckets.has(bucketKey)) {
        buckets.set(bucketKey, []);
      }
      buckets.get(bucketKey).push(entry);
    });
  }

  // Sort movable and flying tokens last so they render on top cleanly.
  entries.sort((a, b) => {
    const rankA = (a.hasCustomCoord ? 2 : 0) + (a.isMovable ? 1 : 0);
    const rankB = (b.hasCustomCoord ? 2 : 0) + (b.isMovable ? 1 : 0);
    return rankA - rankB;
  });

  layer.innerHTML = '';

  for (const entry of entries) {
    const bucket = buckets.get(entry.bucketKey);
    const slotIdx = bucket.indexOf(entry);
    const center = coordToPixelCenter(entry.coord);
    const offset = getClusterOffset(bucket.length, slotIdx);
    const scale =
      !entry.hasCustomCoord && entry.progress === FINISH_PROGRESS
        ? Math.min(0.72, getTokenScale(bucket.length))
        : getTokenScale(bucket.length);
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

    tokenGroup.appendChild(
      createSvgElement('circle', {
        cx: 0,
        cy: 2.2,
        r: 13.5,
        fill: 'rgba(15, 23, 42, 0.34)',
      })
    );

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
 * Attach delegated click, keyboard, and hover/focus preview handlers on #board-tokens-layer.
 * @param {SVGSVGElement} svgRoot
 * @param {(tokenIndex: number) => void} onSelect
 * @param {(tokenIndex: number | null) => void=} onHoverChange
 */
export function bindTokenSelection(svgRoot, onSelect, onHoverChange) {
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

  if (typeof onHoverChange === 'function') {
    let activeHoverIndex = null;
    const updateHover = (nextIndex) => {
      if (nextIndex !== activeHoverIndex) {
        activeHoverIndex = nextIndex;
        onHoverChange(nextIndex);
      }
    };

    svgRoot.addEventListener('pointerover', (event) => {
      const tokenEl = event.target.closest('.ludo-token.movable');
      const idx = tokenEl ? Number(tokenEl.getAttribute('data-token-index')) : null;
      updateHover(Number.isInteger(idx) ? idx : null);
    });

    svgRoot.addEventListener('pointerleave', () => updateHover(null));

    svgRoot.addEventListener('focusin', (event) => {
      const tokenEl = event.target.closest('.ludo-token.movable');
      if (!tokenEl) return;
      const idx = Number(tokenEl.getAttribute('data-token-index'));
      if (Number.isInteger(idx)) updateHover(idx);
    });

    svgRoot.addEventListener('focusout', () => updateHover(null));
  }
}
