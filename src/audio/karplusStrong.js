/**
 * Motor de síntese Karplus-Strong (1983) puro usando Web Audio API.
 * Zero samples pré-gravados: cada nota (e o próprio reverb) é sintetizada matematicamente.
 * Suporta múltiplos timbres físicos, desbloqueio mobile/iOS e pitch bend (slide) em tempo real.
 */

// Mini WAV silencioso (1 sample, 8kHz) em base64 para forçar a categoria Playback no iOS < 17
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

export const TIMBRES = {
  harp: {
    id: 'harp',
    label: 'Harpa Cristalina',
    octaveMult: 1,
    exciteMin: 0.16,
    exciteScale: 0.80,
    combMix: 0.55,
    decayBias: 0.0005,
    blendBase: 0.54,
    blendScale: 0.34,
    filterMin: 1200,
    filterSpan: 10000,
    durationScale: 1.05,
  },
  nylon: {
    id: 'nylon',
    label: 'Violão Nylon',
    octaveMult: 1,
    exciteMin: 0.08,
    exciteScale: 0.52,
    combMix: 0.72,
    decayBias: -0.0003,
    blendBase: 0.48,
    blendScale: 0.24,
    filterMin: 680,
    filterSpan: 5200,
    durationScale: 0.95,
  },
  koto: {
    id: 'koto',
    label: 'Koto / Metálico',
    octaveMult: 1,
    exciteMin: 0.34,
    exciteScale: 0.65,
    combMix: 0.84,
    decayBias: 0.0008,
    blendBase: 0.66,
    blendScale: 0.28,
    filterMin: 1900,
    filterSpan: 12000,
    durationScale: 0.92,
  },
  bass: {
    id: 'bass',
    label: 'Baixo Profundo',
    octaveMult: 0.5,
    exciteMin: 0.07,
    exciteScale: 0.42,
    combMix: 0.60,
    decayBias: 0.0011,
    blendBase: 0.46,
    blendScale: 0.22,
    filterMin: 420,
    filterSpan: 2800,
    durationScale: 1.25,
  },
};

export class KarplusStrongSynth {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.dryGain = null;
    this.wetGain = null;
    this.convolver = null;
    this.reverbMix = 0.32;
    this.timbreId = 'harp';
    this.onStateChange = null;
    this._iosAudioUnlocked = false;
    this.activeVoices = new Set();
    this.maxPolyphony = 14;
    this.bufferCache = new Map();
    this.maxCachedBuffers = 48;
  }

  get state() {
    return this.ctx ? this.ctx.state : 'uninitialized';
  }

  get isRunning() {
    return Boolean(this.ctx && this.ctx.state === 'running');
  }

  setTimbre(timbreId) {
    if (TIMBRES[timbreId]) {
      this.timbreId = timbreId;
    }
  }

  _configureMobileAudioSession() {
    // Safari 17+ / iOS: permite som da Web Audio API mesmo com a chave física no modo silencioso
    try {
      if (navigator.audioSession && navigator.audioSession.type !== 'playback') {
        navigator.audioSession.type = 'playback';
      }
    } catch {
      // Ignora em navegadores que não expõem audioSession ou bloqueiam escrita
    }

    // Fallback para iOS mais antigo: um <audio> silencioso no gesto do usuário ativa a sessão Playback
    if (!this._iosAudioUnlocked) {
      try {
        const audio = new Audio(SILENT_WAV_DATA_URI);
        audio.setAttribute('playsinline', '');
        audio.volume = 0.01;
        const p = audio.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            this._iosAudioUnlocked = true;
          }).catch(() => {});
        }
      } catch {
        // Ignora se bloqueado
      }
    }
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state !== 'running') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }

    this._configureMobileAudioSession();

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx();
    this.ctx.onstatechange = () => {
      this.onStateChange?.(this.ctx.state);
    };

    // Compressor suave na saída para polifonia limpa sem clipping
    const compressor = this.ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 18;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.16;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0.92;

    this.dryGain = this.ctx.createGain();
    this.wetGain = this.ctx.createGain();
    this.convolver = this.ctx.createConvolver();
    this.convolver.buffer = this._createSyntheticImpulse(2.4, 2.8);

    this.setReverbMix(this.reverbMix);

    this.dryGain.connect(this.masterGain);
    this.convolver.connect(this.wetGain);
    this.wetGain.connect(this.masterGain);
    this.masterGain.connect(compressor);
    compressor.connect(this.ctx.destination);

    this.onStateChange?.(this.ctx.state);
  }

  /**
   * Desbloqueia explicitamente o AudioContext dentro de um gesto do usuário
   * (essencial em iOS Safari, Chrome Mobile e após o popup de permissão da câmera).
   */
  async unlock() {
    this._configureMobileAudioSession();
    this.init();

    if (!this.ctx) return false;

    try {
      const silentBuf = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
      const src = this.ctx.createBufferSource();
      src.buffer = silentBuf;
      src.connect(this.ctx.destination);
      src.start(0);
    } catch {
      // Ignora erro caso o contexto ainda esteja fechado
    }

    if (this.ctx.state !== 'running') {
      try {
        await this.ctx.resume();
      } catch {
        // Alguns navegadores só liberam no próximo toque direto
      }
    }

    this.onStateChange?.(this.ctx.state);
    return this.ctx.state === 'running';
  }

  setReverbMix(value) {
    this.reverbMix = Math.max(0, Math.min(0.85, value));
    if (!this.dryGain || !this.wetGain) return;
    this.dryGain.gain.setTargetAtTime(1 - this.reverbMix * 0.45, this.ctx.currentTime, 0.02);
    this.wetGain.gain.setTargetAtTime(this.reverbMix, this.ctx.currentTime, 0.02);
  }

  /**
   * Gera um Impulse Response sintético (ruído exponencialmente amortecido com filtro passa-baixa)
   * para dar ambiência espacial sem usar nenhum arquivo de áudio.
   */
  _createSyntheticImpulse(durationSec, decayPower) {
    const sr = this.ctx.sampleRate;
    const length = Math.floor(sr * durationSec);
    const impulse = this.ctx.createBuffer(2, length, sr);

    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const env = Math.pow(1 - i / length, decayPower);
        const white = Math.random() * 2 - 1;
        lp = lp * 0.65 + white * 0.35;
        data[i] = lp * env * 0.55;
      }
    }
    return impulse;
  }

  /**
   * Dedilha uma corda sintetizada com Karplus-Strong (1983).
   * Retorna um controlador de voz que permite aplicar pitch bend / slide ao vivo!
   */
  pluck(freq, { velocity = 0.7, pluckPos = 0.5, pan = 0, timbreId = this.timbreId } = {}) {
    this.init();
    if (this.ctx.state !== 'running') {
      this.ctx.resume().catch(() => {});
    }

    const timbre = TIMBRES[timbreId] || TIMBRES.harp;
    const targetFreq = Math.max(36, freq * timbre.octaveMult);
    const sr = this.ctx.sampleRate;
    const vel = Math.max(0.08, Math.min(1, velocity));

    // Duração equilibrada: longa o suficiente para sustain natural sem travar a main thread
    const rawDuration = Math.max(
      1.2,
      Math.min(3.0, (3.1 - Math.log2(targetFreq / 65) * 0.36) * timbre.durationScale)
    );

    const cacheKey = `${timbre.id}_${Math.round(targetFreq * 2)}_${Math.round(vel * 4)}_${Math.round(pluckPos * 3)}`;
    let buffer = this.bufferCache.get(cacheKey);

    if (!buffer) {
      const totalSamples = Math.floor(sr * rawDuration);

      // Delay fracionário para afinação precisa em todas as 24 notas
      const exactPeriod = sr / targetFreq;
      const period = Math.max(2, Math.floor(exactPeriod));
      const frac = exactPeriod - period;

      // 1. Excitação inicial (burst de ruído branco filtrado por brilho + posição do dedilhado)
      const ring = new Float32Array(period + 1);
      const bright = 0.18 + vel * 0.82;
      const exciteAlpha = Math.min(0.98, timbre.exciteMin + bright * timbre.exciteScale);

      let last = 0;
      let mean = 0;
      for (let i = 0; i < period; i++) {
        const white = Math.random() * 2 - 1;
        last = last + exciteAlpha * (white - last);
        ring[i] = last;
        mean += last;
      }
      mean /= period;
      for (let i = 0; i < period; i++) {
        ring[i] -= mean;
      }

      // Filtro pente (pick-position comb filter): simula tocar perto da ponte vs. meio da corda
      const pickDelay = Math.max(1, Math.min(period - 1, Math.floor(pluckPos * period)));
      const temp = new Float32Array(period);
      for (let i = 0; i < period; i++) {
        const idx = (i - pickDelay + period) % period;
        temp[i] = ring[i] - timbre.combMix * ring[idx];
      }
      for (let i = 0; i < period; i++) {
        ring[i] = temp[i];
      }

      // 2. Loop Karplus-Strong (1983) com filtro all-pass para afinação fracionária exata
      buffer = this.ctx.createBuffer(1, totalSamples, sr);
      const out = buffer.getChannelData(0);

      const baseDecay = 0.9945 + Math.min(0.0042, (1 / Math.sqrt(targetFreq)) * 0.032) + timbre.decayBias;
      const decay = Math.max(0.985, Math.min(0.9991, baseDecay - (1 - vel) * 0.0018));
      const blend = Math.min(0.94, timbre.blendBase + bright * timbre.blendScale);

      let ptr = 0;
      let prevDelayed = ring[period - 1];
      let allpassPrevIn = 0;
      let allpassPrevOut = 0;
      const allpassCoeff = (1 - frac) / (1 + frac);

      for (let i = 0; i < totalSamples; i++) {
        const current = ring[ptr];
        const filtered = decay * (blend * current + (1 - blend) * prevDelayed);
        prevDelayed = current;

        const tuned = allpassCoeff * (filtered - allpassPrevOut) + allpassPrevIn;
        allpassPrevIn = filtered;
        allpassPrevOut = tuned;

        ring[ptr] = tuned;
        let sample = tuned;
        const tailStart = totalSamples * 0.93;
        if (i > tailStart) {
          sample *= 1 - (i - tailStart) / (totalSamples - tailStart);
        }
        out[i] = sample;

        ptr++;
        if (ptr >= period) ptr = 0;
      }

      this.bufferCache.set(cacheKey, buffer);
      if (this.bufferCache.size > this.maxCachedBuffers) {
        const oldestKey = this.bufferCache.keys().next().value;
        if (oldestKey !== undefined) this.bufferCache.delete(oldestKey);
      }
    }

    // Limite global de polifonia: encerra a voz mais antiga antes de acumular
    while (this.activeVoices.size >= this.maxPolyphony) {
      const oldest = this.activeVoices.values().next().value;
      if (!oldest) break;
      oldest.stop();
    }

    // 3. Reprodução com controle ao vivo de playbackRate (para Slide / Pitch Bend)
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;

    const gainNode = this.ctx.createGain();
    const volume = 0.18 + vel * 0.72;
    gainNode.gain.value = volume;

    const toneFilter = this.ctx.createBiquadFilter();
    toneFilter.type = 'lowpass';
    toneFilter.frequency.value = timbre.filterMin + Math.pow(vel, 1.35) * timbre.filterSpan;
    toneFilter.Q.value = timbreId === 'koto' ? 1.4 : 0.7;

    const panner = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null;
    if (panner) {
      panner.pan.value = Math.max(-0.85, Math.min(0.85, pan));
      src.connect(toneFilter);
      toneFilter.connect(gainNode);
      gainNode.connect(panner);
      panner.connect(this.dryGain);
      panner.connect(this.convolver);
    } else {
      src.connect(toneFilter);
      toneFilter.connect(gainNode);
      gainNode.connect(this.dryGain);
      gainNode.connect(this.convolver);
    }

    let ended = false;
    let voiceHandle = null;
    const cleanup = () => {
      if (ended && !this.activeVoices.has(voiceHandle)) return;
      ended = true;
      if (voiceHandle) this.activeVoices.delete(voiceHandle);
      try {
        src.disconnect();
        toneFilter.disconnect();
        gainNode.disconnect();
        panner?.disconnect();
      } catch {
        // Nós já desconectados
      }
    };

    src.onended = cleanup;
    src.start();

    const baseFreq = freq;
    voiceHandle = {
      baseFreq,
      isActive: () => !ended,
      /**
       * Desliza suavemente a frequência da nota que ainda está soando (Pitch Bend / Slide).
       */
      setFrequency: (newFreq) => {
        if (ended || !this.ctx || !newFreq || !baseFreq) return;
        const ratio = Math.max(0.25, Math.min(4.0, newFreq / baseFreq));
        src.playbackRate.setTargetAtTime(ratio, this.ctx.currentTime, 0.025);
      },
      stop: () => {
        if (ended || !this.ctx) return;
        ended = true;
        this.activeVoices.delete(voiceHandle);
        try {
          gainNode.gain.cancelScheduledValues(this.ctx.currentTime);
          gainNode.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.015);
          src.stop(this.ctx.currentTime + 0.06);
        } catch {
          cleanup();
        }
      },
    };

    this.activeVoices.add(voiceHandle);
    return voiceHandle;
  }
}
