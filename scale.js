// Escala de 5 notas: C, D, Eb, G, Ab (Hirajoshi / Kumoi em Dó)
// 24 notas consecutivas: de C2 (mais grave) até G6 (mais agudo)

const SCALE_INTERVALS = [0, 2, 3, 7, 8];
const NOTE_NAMES = ['C', 'D', 'E♭', 'G', 'A♭'];
// Paleta neon viva: Ciano elétrico, Amarelo-ouro, Magenta choque, Verde-esmeralda, Violeta neon
const NOTE_HUES = [188, 48, 328, 148, 272];

function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export const SCALE_24 = Array.from({ length: 24 }, (_, idx) => {
  const octaveOffset = Math.floor(idx / SCALE_INTERVALS.length);
  const degree = idx % SCALE_INTERVALS.length;
  const octave = 2 + octaveOffset; // C2 até G6
  const midi = 36 + octaveOffset * 12 + SCALE_INTERVALS[degree];
  const freq = midiToFreq(midi);
  const name = `${NOTE_NAMES[degree]}${octave}`;
  const hue = (NOTE_HUES[degree] + octaveOffset * 7) % 360;

  return {
    index: idx,
    name,
    midi,
    freq,
    octave,
    degree,
    hue,
  };
});

/**
 * Converte o comprimento da corda (em pixels) em uma das 24 notas.
 * Mais longo = mais grave (índice 0 = C2).
 * Mais curto = mais agudo (índice 23 = G6).
 * Usa escala logarítmica para seguir a física real de cordas (f ∝ 1/L).
 */
export function lengthToNote(lengthPx, viewportWidth) {
  const minLen = Math.max(70, viewportWidth * 0.08);
  const maxLen = Math.max(minLen + 120, viewportWidth * 0.74);
  const clamped = Math.min(maxLen, Math.max(minLen, lengthPx));

  // t = 0 na corda mais curta, t = 1 na corda mais longa
  const t = Math.log(clamped / minLen) / Math.log(maxLen / minLen);
  const noteIdx = Math.round((1 - t) * (SCALE_24.length - 1));
  return SCALE_24[Math.min(SCALE_24.length - 1, Math.max(0, noteIdx))];
}
