// Escalas musicais de 24 notas + mapeamento logarítmico de comprimento da corda

function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

const SCALE_DEFS = {
  hirajoshi: {
    id: 'hirajoshi',
    label: 'Hirajoshi (C D E♭ G A♭)',
    intervals: [0, 2, 3, 7, 8],
    names: ['C', 'D', 'E♭', 'G', 'A♭'],
    hues: [188, 48, 328, 148, 272],
    baseMidi: 36, // C2
    baseOctave: 2,
  },
  pentatonic_major: {
    id: 'pentatonic_major',
    label: 'Pentatônica Maior (C D E G A)',
    intervals: [0, 2, 4, 7, 9],
    names: ['C', 'D', 'E', 'G', 'A'],
    hues: [195, 42, 338, 142, 265],
    baseMidi: 36,
    baseOctave: 2,
  },
  pentatonic_minor: {
    id: 'pentatonic_minor',
    label: 'Pentatônica Menor (C E♭ F G B♭)',
    intervals: [0, 3, 5, 7, 10],
    names: ['C', 'E♭', 'F', 'G', 'B♭'],
    hues: [186, 320, 32, 152, 278],
    baseMidi: 36,
    baseOctave: 2,
  },
  lydian: {
    id: 'lydian',
    label: 'Lídia Espacial (C D E F♯ G A B)',
    intervals: [0, 2, 4, 6, 7, 9, 11],
    names: ['C', 'D', 'E', 'F♯', 'G', 'A', 'B'],
    hues: [190, 48, 332, 24, 146, 268, 212],
    baseMidi: 36,
    baseOctave: 2,
  },
};

function buildScale24(def) {
  const len = def.intervals.length;
  return Array.from({ length: 24 }, (_, idx) => {
    const octaveOffset = Math.floor(idx / len);
    const degree = idx % len;
    const octave = def.baseOctave + octaveOffset;
    const midi = def.baseMidi + octaveOffset * 12 + def.intervals[degree];
    const freq = midiToFreq(midi);
    const name = `${def.names[degree]}${octave}`;
    const hue = (def.hues[degree] + octaveOffset * 6) % 360;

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
}

export const SCALES = Object.fromEntries(
  Object.entries(SCALE_DEFS).map(([key, def]) => [
    key,
    {
      ...def,
      notes: buildScale24(def),
    },
  ])
);

export const SCALE_24 = SCALES.hirajoshi.notes;

// Afinação padrão exata de violão/guitarra 6 cordas (A4 = 440 Hz), da 6ª (mais grave) à 1ª (mais aguda)
export const GUITAR_STANDARD_TUNING = [
  { stringNumber: 6, name: 'E2 (6ª)', shortName: 'E2', midi: 40, freq: midiToFreq(40), hue: 34, thickness: 1.35, index: 2 },
  { stringNumber: 5, name: 'A2 (5ª)', shortName: 'A2', midi: 45, freq: midiToFreq(45), hue: 40, thickness: 1.22, index: 5 },
  { stringNumber: 4, name: 'D3 (4ª)', shortName: 'D3', midi: 50, freq: midiToFreq(50), hue: 46, thickness: 1.10, index: 8 },
  { stringNumber: 3, name: 'G3 (3ª)', shortName: 'G3', midi: 55, freq: midiToFreq(55), hue: 192, thickness: 0.98, index: 11 },
  { stringNumber: 2, name: 'B3 (2ª)', shortName: 'B3', midi: 59, freq: midiToFreq(59), hue: 204, thickness: 0.88, index: 14 },
  { stringNumber: 1, name: 'E4 (1ª)', shortName: 'E4', midi: 64, freq: midiToFreq(64), hue: 218, thickness: 0.78, index: 17 },
];

const CHROMATIC_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

function buildGuitarChord(id, label, midis) {
  return {
    id,
    label,
    strings: midis.map((midi, i) => {
      const base = GUITAR_STANDARD_TUNING[i];
      const octave = Math.floor(midi / 12) - 1;
      const shortName = `${CHROMATIC_NAMES[midi % 12]}${octave}`;
      return {
        ...base,
        midi,
        freq: midiToFreq(midi),
        shortName,
        name: `${shortName} (${base.stringNumber}ª)`,
      };
    }),
  };
}

// Acordes reais de guitarra (6ª até 1ª corda)
export const GUITAR_CHORDS = {
  open: buildGuitarChord('open', 'Soltas', [40, 45, 50, 55, 59, 64]),
  Em: buildGuitarChord('Em', 'Em', [40, 47, 52, 55, 59, 64]),
  G: buildGuitarChord('G', 'G', [43, 47, 50, 55, 59, 67]),
  C: buildGuitarChord('C', 'C', [40, 48, 52, 55, 60, 64]),
  D: buildGuitarChord('D', 'D', [42, 45, 50, 57, 62, 66]),
  Am: buildGuitarChord('Am', 'Am', [40, 45, 52, 57, 60, 64]),
  E5: buildGuitarChord('E5', 'E5 Rock', [40, 47, 52, 52, 59, 64]),
};

/**
 * Retorna a posição normalizada t ∈ [0, 1] onde 0 = mais grave (corda longa) e 1 = mais agudo (corda curta).
 */
export function lengthToPitchT(lengthPx, viewportWidth) {
  const minLen = Math.max(68, viewportWidth * 0.08);
  const maxLen = Math.max(minLen + 120, viewportWidth * 0.74);
  const clamped = Math.min(maxLen, Math.max(minLen, lengthPx));

  // logLen = 0 na corda mais curta, 1 na corda mais longa
  const logLen = Math.log(clamped / minLen) / Math.log(maxLen / minLen);
  return Math.max(0, Math.min(1, 1 - logLen));
}

/**
 * Converte o comprimento da corda (em pixels) em uma das 24 notas da escala escolhida.
 * Mais longo = mais grave (índice 0). Mais curto = mais agudo (índice 23).
 */
export function lengthToNote(lengthPx, viewportWidth, scaleId = 'hirajoshi') {
  const scale = SCALES[scaleId] || SCALES.hirajoshi;
  const notes = scale.notes;
  const pitchT = lengthToPitchT(lengthPx, viewportWidth);
  const noteIdx = Math.round(pitchT * (notes.length - 1));
  const note = notes[Math.min(notes.length - 1, Math.max(0, noteIdx))];
  return {
    ...note,
    pitchT,
  };
}

/**
 * Retorna a frequência contínua logarítmica correspondente ao comprimento da corda
 * (usado no modo Slide / Pitch Bend contínuo enquanto você estica ou encurta a corda).
 */
export function lengthToContinuousFreq(lengthPx, viewportWidth, scaleId = 'hirajoshi') {
  const scale = SCALES[scaleId] || SCALES.hirajoshi;
  const notes = scale.notes;
  const minFreq = notes[0].freq;
  const maxFreq = notes[notes.length - 1].freq;
  const pitchT = lengthToPitchT(lengthPx, viewportWidth);
  return minFreq * Math.pow(maxFreq / minFreq, pitchT);
}
