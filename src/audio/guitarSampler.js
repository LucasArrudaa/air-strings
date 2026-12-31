/**
 * Motor híbrido de áudio:
 * - Samples reais gravados de guitarra elétrica e violão (MusyngKite / FluidR3_GM via CDN)
 *   com detecção automática de silêncio inicial de MP3 para latência zero no ataque,
 *   cadeia de amplificador (Overdrive + Gabinete + Tone) e pitch bend (slide) ao vivo.
 * - Fallback automático e instantâneo para síntese física Karplus-Strong (offline ou durante download).
 */

import { KarplusStrongSynth, TIMBRES as SYNTH_TIMBRES } from './karplusStrong.js';

const SOUNDFONT_BASES = [
  'https://gleitz.github.io/midi-js-soundfonts/MusyngKite',
  'https://gleitz.github.io/midi-js-soundfonts/FluidR3_GM',
];

const NOTE_NAMES_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

export const SAMPLED_TIMBRES = {
  electric_clean: {
    id: 'electric_clean',
    label: 'Guitarra Limpa (Real)',
    soundfont: 'electric_guitar_clean',
    fallbackSynth: 'koto',
    defaultDrive: 0.08,
    defaultTone: 0.72,
    gainBoost: 1.25,
    isSampled: true,
  },
  electric_overdrive: {
    id: 'electric_overdrive',
    label: 'Guitarra Overdrive / Rock (Real)',
    soundfont: 'overdriven_guitar',
    fallbackSynth: 'koto',
    defaultDrive: 0.42,
    defaultTone: 0.68,
    gainBoost: 1.15,
    isSampled: true,
  },
  electric_distortion: {
    id: 'electric_distortion',
    label: 'Guitarra Distorção / Metal (Real)',
    soundfont: 'distortion_guitar',
    fallbackSynth: 'koto',
    defaultDrive: 0.68,
    defaultTone: 0.64,
    gainBoost: 1.05,
    isSampled: true,
  },
  acoustic_steel: {
    id: 'acoustic_steel',
    label: 'Violão Aço (Real)',
    soundfont: 'acoustic_guitar_steel',
    fallbackSynth: 'nylon',
    defaultDrive: 0,
    defaultTone: 0.76,
    gainBoost: 1.3,
    isSampled: true,
  },
  acoustic_nylon: {
    id: 'acoustic_nylon',
    label: 'Violão Nylon (Real)',
    soundfont: 'acoustic_guitar_nylon',
    fallbackSynth: 'nylon',
    defaultDrive: 0,
    defaultTone: 0.62,
    gainBoost: 1.35,
    isSampled: true,
  },
};

export const ALL_TIMBRES = {
  ...SAMPLED_TIMBRES,
  ...SYNTH_TIMBRES,
};

function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function freqToMidi(freq) {
  return Math.round(69 + 12 * Math.log2(Math.max(20, freq) / 440));
}

function midiToSoundfontName(midi) {
  const clamped = Math.max(24, Math.min(96, Math.round(midi)));
  const octave = Math.floor(clamped / 12) - 1;
  const name = NOTE_NAMES_FLAT[clamped % 12];
  return `${name}${octave}`;
}

/**
 * Encontra o deslocamento inicial (em segundos) para pular o silêncio de padding do MP3,
 * deixando o ataque do dedilhado imediato.
 */
function findTrimOffsetSec(audioBuffer) {
  const data = audioBuffer.getChannelData(0);
  const maxScan = Math.min(data.length, Math.floor(audioBuffer.sampleRate * 0.12));
  const threshold = 0.0045;
  for (let i = 0; i < maxScan; i++) {
    if (Math.abs(data[i]) >= threshold) {
      // Recua 1.5ms para não cortar o transiente da palhetada
      return Math.max(0, (i / audioBuffer.sampleRate) - 0.0015);
    }
  }
  return 0;
}

/**
 * Gera curva de saturação suave (estilo amplificador valvulado) para o WaveShaperNode.
 */
function makeDriveCurve(amount) {
  const samples = 2048;
  const curve = new Float32Array(samples);
  const k = 1 + amount * 38;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = Math.tanh(k * x) / Math.tanh(k);
  }
  return curve;
}

// Notas padrão de guitarra (6 cordas soltas + acordes comuns) para pré-carregamento rápido
export const GUITAR_PRELOAD_MIDIS = [
  40, 43, 45, 47, 48, 50, 52, 54, 55, 57, 59, 60, 62, 64, 66, 67,
];

export class GuitarAudioEngine {
  constructor() {
    this.ks = new KarplusStrongSynth();
    this.timbreId = 'electric_clean';
    this.drive = SAMPLED_TIMBRES.electric_clean.defaultDrive;
    this.tone = SAMPLED_TIMBRES.electric_clean.defaultTone;
    this.sampleCache = new Map();     // `${soundfont}_${midi}` -> { buffer, trimOffsetSec }
    this.pendingLoads = new Map();    // `${soundfont}_${midi}` -> Promise
    this.driveCurveCache = new Map(); // roundedDrive -> Float32Array
    this.onSampleStatus = null;       // (msg, loadedCount, totalCount) => void
    this.activeVoices = new Set();
    this.maxPolyphony = 16;
  }

  stopAll() {
    for (const v of [...this.activeVoices]) v.stop();
    for (const v of [...this.ks.activeVoices]) v.stop();
  }

  get state() {
    return this.ks.state;
  }

  get isRunning() {
    return this.ks.isRunning;
  }

  set onStateChange(fn) {
    this.ks.onStateChange = fn;
  }

  get onStateChange() {
    return this.ks.onStateChange;
  }

  init() {
    this.ks.init();
  }

  async unlock() {
    return this.ks.unlock();
  }

  setReverbMix(value) {
    this.ks.setReverbMix(value);
  }

  setDrive(value) {
    this.drive = Math.max(0, Math.min(1, value));
  }

  setTone(value) {
    this.tone = Math.max(0, Math.min(1, value));
  }

  setTimbre(timbreId, applyDefaults = true) {
    if (!ALL_TIMBRES[timbreId]) return;
    this.timbreId = timbreId;

    const sampled = SAMPLED_TIMBRES[timbreId];
    if (sampled) {
      if (applyDefaults) {
        this.drive = sampled.defaultDrive;
        this.tone = sampled.defaultTone;
      }
      this.preloadInstrument(timbreId, GUITAR_PRELOAD_MIDIS);
    } else {
      this.ks.setTimbre(timbreId);
    }
  }

  _getDriveCurve(driveAmount) {
    const key = Math.round(driveAmount * 50);
    let curve = this.driveCurveCache.get(key);
    if (!curve) {
      curve = makeDriveCurve(key / 50);
      this.driveCurveCache.set(key, curve);
    }
    return curve;
  }

  async _loadSample(soundfont, midi) {
    const key = `${soundfont}_${midi}`;
    if (this.sampleCache.has(key)) return this.sampleCache.get(key);
    if (this.pendingLoads.has(key)) return this.pendingLoads.get(key);

    this.init();
    const noteName = midiToSoundfontName(midi);

    const promise = (async () => {
      for (const base of SOUNDFONT_BASES) {
        const url = `${base}/${soundfont}-mp3/${noteName}.mp3`;
        try {
          const resp = await fetch(url, { mode: 'cors' });
          if (!resp.ok) continue;
          const arrayBuf = await resp.arrayBuffer();
          const audioBuf = await this.ks.ctx.decodeAudioData(arrayBuf.slice(0));
          const entry = {
            buffer: audioBuf,
            trimOffsetSec: findTrimOffsetSec(audioBuf),
          };
          this.sampleCache.set(key, entry);
          return entry;
        } catch {
          // Tenta o próximo espelho ou cai para Karplus-Strong
        }
      }
      return null;
    })();

    this.pendingLoads.set(key, promise);
    try {
      return await promise;
    } finally {
      this.pendingLoads.delete(key);
    }
  }

  async preloadInstrument(timbreId = this.timbreId, midiList = GUITAR_PRELOAD_MIDIS) {
    const cfg = SAMPLED_TIMBRES[timbreId];
    if (!cfg) return;

    this.init();
    const uniqueMidis = [...new Set(midiList)];
    const missing = uniqueMidis.filter(
      (m) => !this.sampleCache.has(`${cfg.soundfont}_${m}`)
    );
    if (missing.length === 0) return;

    let loaded = uniqueMidis.length - missing.length;
    this.onSampleStatus?.(
      `Carregando samples: ${cfg.label}...`,
      loaded,
      uniqueMidis.length
    );

    await Promise.all(
      missing.map(async (m) => {
        const res = await this._loadSample(cfg.soundfont, m);
        if (res) loaded++;
      })
    );

    this.onSampleStatus?.(
      loaded > 0 ? `${cfg.label} pronto` : `Modo offline (síntese física)`,
      loaded,
      uniqueMidis.length
    );
  }

  _findNearestCachedSample(soundfont, targetMidi) {
    const exact = this.sampleCache.get(`${soundfont}_${targetMidi}`);
    if (exact) return { midi: targetMidi, entry: exact };

    // Procura o sample mais próximo até ±7 semitons para tocar imediatamente sem silêncio
    for (let delta = 1; delta <= 7; delta++) {
      const lower = this.sampleCache.get(`${soundfont}_${targetMidi - delta}`);
      if (lower) return { midi: targetMidi - delta, entry: lower };
      const upper = this.sampleCache.get(`${soundfont}_${targetMidi + delta}`);
      if (upper) return { midi: targetMidi + delta, entry: upper };
    }
    return null;
  }

  /**
   * Toca uma corda usando sample real (se o timbre for amostrado e disponível) ou Karplus-Strong.
   * Mantém suporte completo a pitch bend (slide) ao vivo, dinâmica por velocidade,
   * posição do dedilhado (ponte vs. braço) e efeitos de amplificador.
   */
  pluck(
    freq,
    {
      velocity = 0.7,
      pluckPos = 0.5,
      pan = 0,
      timbreId = this.timbreId,
      midi = null,
      stringNumber = null,
    } = {}
  ) {
    this.init();
    if (this.ks.ctx.state !== 'running') {
      this.ks.ctx.resume().catch(() => {});
    }

    const sampledCfg = SAMPLED_TIMBRES[timbreId];
    if (!sampledCfg) {
      return this.ks.pluck(freq, { velocity, pluckPos, pan, timbreId });
    }

    const targetMidi = midi != null ? Math.round(midi) : freqToMidi(freq);
    const cached = this._findNearestCachedSample(sampledCfg.soundfont, targetMidi);

    // Se ainda não temos o sample exato, dispara o download em segundo plano
    if (!this.sampleCache.has(`${sampledCfg.soundfont}_${targetMidi}`)) {
      this._loadSample(sampledCfg.soundfont, targetMidi);
    }

    // Se nenhum sample desse instrumento carregou ainda, cai instantaneamente para Karplus-Strong
    if (!cached) {
      return this.ks.pluck(freq, {
        velocity,
        pluckPos,
        pan,
        timbreId: sampledCfg.fallbackSynth || 'nylon',
      });
    }

    const ctx = this.ks.ctx;
    const now = ctx.currentTime;
    const vel = Math.max(0.1, Math.min(1, velocity));
    const sampleFreq = midiToFreq(cached.midi);
    const initialRate = Math.max(0.25, Math.min(4.0, freq / sampleFreq));

    // Limite global de polifonia para evitar sobrecarga no thread de áudio
    while (this.activeVoices.size >= this.maxPolyphony) {
      const oldest = this.activeVoices.values().next().value;
      if (!oldest) break;
      oldest.stop();
    }

    const src = ctx.createBufferSource();
    src.buffer = cached.entry.buffer;
    src.playbackRate.setValueAtTime(initialRate, now);

    // Filtro de timbre/palhetada: tocar perto da ponte (pluckPos < 0.25 ou > 0.75) fica mais brilhante
    const bridgeFactor = Math.abs(pluckPos - 0.5) * 2; // 0 no meio, 1 nas pontas
    const baseCutoff = 950 + this.tone * 7800 + bridgeFactor * 2200 + vel * 2400;
    // Cordas mais graves (6ª/5ª) têm um leve reforço quente nos médios-graves
    const stringToneScale = stringNumber ? 0.88 + (6 - stringNumber) * 0.045 : 1;

    const toneFilter = ctx.createBiquadFilter();
    toneFilter.type = 'lowpass';
    toneFilter.frequency.setValueAtTime(
      Math.min(16500, baseCutoff * stringToneScale),
      now
    );
    toneFilter.Q.value = 0.75 + bridgeFactor * 0.5;

    const nodesToDisconnect = [src, toneFilter];
    let chainEnd = toneFilter;
    src.connect(toneFilter);

    // Cadeia de Amplificador / Overdrive quando drive > 0
    if (this.drive > 0.02) {
      const preGain = ctx.createGain();
      preGain.gain.setValueAtTime(1 + this.drive * 4.5, now);

      const shaper = ctx.createWaveShaper();
      shaper.curve = this._getDriveCurve(this.drive);
      shaper.oversample = '2x';

      // Filtro de gabinete (speaker sim) para evitar chiado digital agudo
      const cabFilter = ctx.createBiquadFilter();
      cabFilter.type = 'lowpass';
      cabFilter.frequency.setValueAtTime(
        5200 - this.drive * 1400 + this.tone * 1800,
        now
      );
      cabFilter.Q.value = 1.1;

      chainEnd.connect(preGain);
      preGain.connect(shaper);
      shaper.connect(cabFilter);
      chainEnd = cabFilter;
      nodesToDisconnect.push(preGain, shaper, cabFilter);
    }

    const gainNode = ctx.createGain();
    const driveComp = 1 / (1 + this.drive * 0.55);
    const peakGain = (0.22 + vel * 0.78) * sampledCfg.gainBoost * driveComp;

    // Ataque ultrarrápido de 3ms para evitar clique + sustain natural do sample
    gainNode.gain.setValueAtTime(0.001, now);
    gainNode.gain.linearRampToValueAtTime(peakGain, now + 0.004);
    chainEnd.connect(gainNode);
    nodesToDisconnect.push(gainNode);

    const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (panner) {
      panner.pan.setValueAtTime(Math.max(-0.85, Math.min(0.85, pan)), now);
      gainNode.connect(panner);
      panner.connect(this.ks.dryGain);
      panner.connect(this.ks.convolver);
      nodesToDisconnect.push(panner);
    } else {
      gainNode.connect(this.ks.dryGain);
      gainNode.connect(this.ks.convolver);
    }

    let ended = false;
    let voiceHandle = null;
    const cleanup = () => {
      ended = true;
      if (voiceHandle) this.activeVoices.delete(voiceHandle);
      for (const node of nodesToDisconnect) {
        try {
          node.disconnect();
        } catch {
          // Nó já desconectado
        }
      }
    };

    src.onended = cleanup;

    try {
      src.start(now, cached.entry.trimOffsetSec);
    } catch {
      src.start(now);
    }

    voiceHandle = {
      baseFreq: freq,
      isActive: () => !ended,
      setFrequency: (newFreq) => {
        if (ended || !ctx || !newFreq || !sampleFreq) return;
        const ratio = Math.max(0.25, Math.min(4.0, newFreq / sampleFreq));
        src.playbackRate.setTargetAtTime(ratio, ctx.currentTime, 0.025);
      },
      stop: () => {
        if (ended || !ctx) return;
        ended = true;
        this.activeVoices.delete(voiceHandle);
        try {
          gainNode.gain.cancelScheduledValues(ctx.currentTime);
          gainNode.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.015);
          src.stop(ctx.currentTime + 0.07);
        } catch {
          cleanup();
        }
      },
    };

    this.activeVoices.add(voiceHandle);
    return voiceHandle;
  }
}
