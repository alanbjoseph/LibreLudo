import { renderDiceFace } from './board.js';

let soundEnabled = true;
let audioCtx = null;

function getAudioContext() {
  if (audioCtx) return audioCtx;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  audioCtx = new Ctor();
  return audioCtx;
}

/**
 * Toggle synthesized tabletop sound effects.
 * @param {boolean} enabled
 */
export function setSoundEnabled(enabled) {
  soundEnabled = Boolean(enabled);
}

/**
 * Play a subtle Web Audio API tone for tabletop feedback without external assets.
 * @param {'roll' | 'hop' | 'capture' | 'finish' | 'forfeit' | 'win'} kind
 */
export function playSound(kind) {
  if (!soundEnabled) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    const presets = {
      roll: { freq: 320, endFreq: 480, dur: 0.08, type: 'triangle', vol: 0.06 },
      hop: { freq: 520, endFreq: 640, dur: 0.06, type: 'sine', vol: 0.05 },
      capture: { freq: 240, endFreq: 720, dur: 0.18, type: 'sawtooth', vol: 0.07 },
      finish: { freq: 587, endFreq: 880, dur: 0.22, type: 'triangle', vol: 0.08 },
      forfeit: { freq: 300, endFreq: 160, dur: 0.22, type: 'sine', vol: 0.07 },
      win: { freq: 523, endFreq: 1046, dur: 0.32, type: 'triangle', vol: 0.09 },
    };

    const preset = presets[kind] || presets.hop;
    osc.type = preset.type;
    osc.frequency.setValueAtTime(preset.freq, now);
    osc.frequency.exponentialRampToValueAtTime(preset.endFreq, now + preset.dur);

    gain.gain.setValueAtTime(preset.vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + preset.dur);

    osc.start(now);
    osc.stop(now + preset.dur + 0.01);
  } catch {
    // Ignore audio context errors in restricted or headless browsers.
  }
}

export function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Animate a short dice tumble before landing on finalValue.
 * @param {HTMLButtonElement} diceBtn
 * @param {SVGSVGElement} diceSvg
 * @param {number} finalValue
 * @param {string} accentHex
 */
export async function animateDiceRoll(diceBtn, diceSvg, finalValue, accentHex) {
  diceBtn.classList.add('rolling');
  playSound('roll');

  for (let frame = 0; frame < 4; frame += 1) {
    const face = ((finalValue + frame) % 6) + 1;
    renderDiceFace(diceSvg, face, accentHex);
    await wait(65);
  }

  diceBtn.classList.remove('rolling');
  renderDiceFace(diceSvg, finalValue, accentHex);
}

/**
 * Animate a token stepping square-by-square along its path.
 * @param {number[]} steps
 * @param {(progress: number) => void} onStep
 */
export async function animateTokenPath(steps, onStep) {
  const stepDelayMs = steps.length === 1 ? 220 : 185;
  for (const progress of steps) {
    onStep(progress);
    playSound('hop');
    await wait(stepDelayMs);
  }
}

/**
 * Smoothly glide captured tokens from the capture square back to their home yard slots.
 * @param {Array<{ playerId: string, tokenIndex: number, fromCoord: { row: number, col: number }, toCoord: { row: number, col: number } }>} flights
 * @param {(positions: Array<{ playerId: string, tokenIndex: number, coord: { row: number, col: number } }>) => void} onFrame
 * @param {number=} durationMs
 */
export function animateCaptureReturn(flights, onFrame, durationMs = 340) {
  if (!Array.isArray(flights) || flights.length === 0) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const startTime = performance.now();

    function step(now) {
      const rawT = Math.min(1, (now - startTime) / durationMs);
      // Ease-in-out cubic for a snappy return flight back to home base.
      const eased = rawT < 0.5 ? 4 * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 3) / 2;

      const positions = flights.map((flight) => ({
        playerId: flight.playerId,
        tokenIndex: flight.tokenIndex,
        coord: {
          row: flight.fromCoord.row + (flight.toCoord.row - flight.fromCoord.row) * eased,
          col: flight.fromCoord.col + (flight.toCoord.col - flight.fromCoord.col) * eased,
        },
      }));

      onFrame(positions);

      if (rawT < 1) {
        requestAnimationFrame(step);
      } else {
        resolve();
      }
    }

    requestAnimationFrame(step);
  });
}
