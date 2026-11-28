import {
  COLOURS,
  COLOUR_META,
  HOME_PATH_COORDS,
  MAIN_TRACK_COORDS,
  STAR_TRACK_INDICES,
  START_TRACK_INDICES,
  YARD_SLOT_COORDS,
} from '../game/rules.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
export const CELL_SIZE = 40;

/**
 * Create an SVG namespaced element with attributes.
 * @param {string} tag
 * @param {Record<string, string | number>=} attrs
 * @returns {SVGElement}
 */
export function createSvgElement(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    el.setAttribute(key, String(value));
  }
  return el;
}

/**
 * Convert 15x15 grid coordinates { row, col } to SVG pixel center { x, y }.
 * @param {{ row: number, col: number }} coord
 * @returns {{ x: number, y: number }}
 */
export function coordToPixelCenter(coord) {
  return {
    x: (coord.col + 0.5) * CELL_SIZE,
    y: (coord.row + 0.5) * CELL_SIZE,
  };
}

function buildStarPath(cx, cy, outerRadius, innerRadius) {
  const points = [];
  for (let i = 0; i < 10; i += 1) {
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    const radius = i % 2 === 0 ? outerRadius : innerRadius;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return `M${points.join(' L')} Z`;
}

function renderMainTrack(layer) {
  const startColourByIndex = new Map(
    Object.entries(START_TRACK_INDICES).map(([colour, idx]) => [idx, colour])
  );
  const starSet = new Set(STAR_TRACK_INDICES);

  MAIN_TRACK_COORDS.forEach((coord, idx) => {
    const x = coord.col * CELL_SIZE;
    const y = coord.row * CELL_SIZE;
    const startColour = startColourByIndex.get(idx);
    const isStar = starSet.has(idx);

    const fill = startColour
      ? COLOUR_META[startColour].hex
      : isStar
        ? '#e2e8f0'
        : '#fafaf9';

    layer.appendChild(
      createSvgElement('rect', {
        x,
        y,
        width: CELL_SIZE,
        height: CELL_SIZE,
        fill,
        stroke: '#cbd5e1',
        'stroke-width': 1.2,
      })
    );

    if (startColour || isStar) {
      const center = coordToPixelCenter(coord);
      layer.appendChild(
        createSvgElement('path', {
          d: buildStarPath(center.x, center.y, 11.5, 5),
          fill: startColour ? '#ffffff' : '#64748b',
          opacity: startColour ? 0.92 : 0.78,
        })
      );
    }
  });
}

function renderHomePaths(layer) {
  for (const colour of COLOURS) {
    const meta = COLOUR_META[colour];
    HOME_PATH_COORDS[colour].forEach((coord) => {
      layer.appendChild(
        createSvgElement('rect', {
          x: coord.col * CELL_SIZE,
          y: coord.row * CELL_SIZE,
          width: CELL_SIZE,
          height: CELL_SIZE,
          fill: meta.hex,
          stroke: '#f8fafc',
          'stroke-width': 1.2,
        })
      );
    });
  }
}

function renderHomeYards(layer) {
  const yardOrigins = {
    red: { x: 0, y: 0 },
    green: { x: 9 * CELL_SIZE, y: 0 },
    yellow: { x: 9 * CELL_SIZE, y: 9 * CELL_SIZE },
    blue: { x: 0, y: 9 * CELL_SIZE },
  };

  for (const colour of COLOURS) {
    const origin = yardOrigins[colour];
    const meta = COLOUR_META[colour];
    const yardSize = 6 * CELL_SIZE;

    const yardGroup = createSvgElement('g', {
      id: `yard-${colour}`,
      class: 'home-yard',
    });

    yardGroup.appendChild(
      createSvgElement('rect', {
        x: origin.x,
        y: origin.y,
        width: yardSize,
        height: yardSize,
        rx: 10,
        fill: meta.hex,
        stroke: '#e2e8f0',
        'stroke-width': 1.5,
      })
    );

    yardGroup.appendChild(
      createSvgElement('rect', {
        x: origin.x + 36,
        y: origin.y + 36,
        width: yardSize - 72,
        height: yardSize - 72,
        rx: 18,
        fill: '#fafaf9',
        stroke: meta.darkHex,
        'stroke-width': 2,
      })
    );

    YARD_SLOT_COORDS[colour].forEach((slot) => {
      const center = coordToPixelCenter(slot);
      yardGroup.appendChild(
        createSvgElement('circle', {
          cx: center.x,
          cy: center.y,
          r: 18,
          fill: meta.softHex,
          stroke: meta.hex,
          'stroke-width': 2.5,
        })
      );
    });

    // Subtle turn highlight border toggled by updateYardHighlights
    yardGroup.appendChild(
      createSvgElement('rect', {
        class: 'yard-active-ring',
        x: origin.x + 4,
        y: origin.y + 4,
        width: yardSize - 8,
        height: yardSize - 8,
        rx: 8,
        fill: 'none',
        stroke: '#ffffff',
        'stroke-width': 4,
        opacity: 0,
      })
    );

    layer.appendChild(yardGroup);
  }
}

function renderCenterHome(layer) {
  const triangles = [
    { colour: 'red', points: '240,240 300,300 240,360' },
    { colour: 'green', points: '240,240 360,240 300,300' },
    { colour: 'yellow', points: '360,240 360,360 300,300' },
    { colour: 'blue', points: '240,360 300,300 360,360' },
  ];

  for (const tri of triangles) {
    layer.appendChild(
      createSvgElement('polygon', {
        points: tri.points,
        fill: COLOUR_META[tri.colour].hex,
        stroke: '#fafaf9',
        'stroke-width': 2,
      })
    );
  }

  layer.appendChild(
    createSvgElement('circle', {
      cx: 300,
      cy: 300,
      r: 13,
      fill: '#fafaf9',
      stroke: '#334155',
      'stroke-width': 2,
    })
  );

  layer.appendChild(
    createSvgElement('path', {
      d: buildStarPath(300, 300, 8, 3.8),
      fill: '#eab308',
    })
  );
}

/**
 * Render the static 15x15 Classic Ludo SVG board and create the dynamic tokens layer.
 * @param {SVGSVGElement} svgRoot
 */
export function renderBoard(svgRoot) {
  svgRoot.innerHTML = '';

  svgRoot.appendChild(
    createSvgElement('rect', {
      x: 0,
      y: 0,
      width: 600,
      height: 600,
      rx: 12,
      fill: '#fafaf9',
    })
  );

  const trackLayer = createSvgElement('g', { id: 'board-track-layer' });
  const yardsLayer = createSvgElement('g', { id: 'board-yards-layer' });
  const centerLayer = createSvgElement('g', { id: 'board-center-layer' });
  const previewLayer = createSvgElement('g', {
    id: 'board-preview-layer',
    style: 'pointer-events: none;',
  });
  const tokensLayer = createSvgElement('g', { id: 'board-tokens-layer' });

  renderMainTrack(trackLayer);
  renderHomePaths(trackLayer);
  renderHomeYards(yardsLayer);
  renderCenterHome(centerLayer);

  svgRoot.appendChild(trackLayer);
  svgRoot.appendChild(yardsLayer);
  svgRoot.appendChild(centerLayer);
  svgRoot.appendChild(previewLayer);
  svgRoot.appendChild(tokensLayer);
}

/**
 * Highlight the home yard of the active player.
 * @param {SVGSVGElement} svgRoot
 * @param {string|null} activeColour
 */
export function highlightActiveYard(svgRoot, activeColour) {
  for (const colour of COLOURS) {
    const ring = svgRoot.querySelector(`#yard-${colour} .yard-active-ring`);
    if (ring) {
      ring.setAttribute('opacity', colour === activeColour ? '0.9' : '0');
    }
  }
}

const DICE_PIPS = {
  1: [[32, 32]],
  2: [[20, 20], [44, 44]],
  3: [[20, 20], [32, 32], [44, 44]],
  4: [[20, 20], [44, 20], [20, 44], [44, 44]],
  5: [[20, 20], [44, 20], [32, 32], [20, 44], [44, 44]],
  6: [[20, 18], [44, 18], [20, 32], [44, 32], [20, 46], [44, 46]],
};

/**
 * Render an SVG 6-sided die face inside the given SVG element.
 * @param {SVGSVGElement} svgEl
 * @param {number|null} value
 * @param {string} accentHex
 */
export function renderDiceFace(svgEl, value, accentHex = '#38bdf8') {
  svgEl.innerHTML = '';

  svgEl.appendChild(
    createSvgElement('rect', {
      x: 3,
      y: 3,
      width: 58,
      height: 58,
      rx: 13,
      fill: '#f8fafc',
      stroke: accentHex,
      'stroke-width': 3.5,
    })
  );

  if (!value || !DICE_PIPS[value]) {
    const text = createSvgElement('text', {
      x: 32,
      y: 42,
      'text-anchor': 'middle',
      fill: accentHex,
      'font-size': 28,
      'font-weight': 800,
    });
    text.textContent = '?';
    svgEl.appendChild(text);
    return;
  }

  for (const [cx, cy] of DICE_PIPS[value]) {
    svgEl.appendChild(
      createSvgElement('circle', {
        cx,
        cy,
        r: value === 1 ? 7.2 : 5.2,
        fill: value === 6 || value === 1 ? accentHex : '#0f172a',
      })
    );
  }
}
