/**
 * Motor de síntese Karplus-Strong (1983) puro usando Web Audio API.
 * Zero samples pré-gravados: cada nota (e o próprio reverb) é sintetizada matematicamente.
 */
// Mini WAV silencioso (1 sample, 8kHz) em base64 para forçar a categoria Playback no iOS < 17
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

export class KarplusStrongSynth {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.dryGain = null;
    this.wetGain = null;
    this.convolver = null;
    this.reverbMix = 0.32;
    this.onStateChange = null;
    this._iosAudioUnlocked = false;
  }

  get state() {
    return this.ctx ? this.ctx.state : 'uninitialized';
  }

  get isRunning() {
    return Boolean(this.ctx && this.ctx.state === 'running');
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
    this.masterGain.gain.value = 0.9;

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
      // Toca um buffer silencioso de 1 sample para destravar o pipeline de áudio no iOS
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
        // Filtro passa-baixa simples para deixar a cauda quente
        lp = lp * 0.65 + white * 0.35;
        data[i] = lp * env * 0.55;
      }
    }
    return impulse;
  }

  /**
   * Dedilha uma corda sintetizada com Karplus-Strong (1983).
   * @param {number} freq Frequência fundamental em Hz
   * @param {object} opts
   * @param {number} opts.velocity Velocidade normalizada [0..1] (define volume e brilho)
   * @param {number} opts.pluckPos Posição do toque ao longo da corda [0.05..0.95]
   * @param {number} opts.pan Posição estéreo [-1..1]
   */
  pluck(freq, { velocity = 0.7, pluckPos = 0.5, pan = 0 } = {}) {
    this.init();
    if (this.ctx.state !== 'running') {
      this.ctx.resume().catch(() => {});
    }

    const sr = this.ctx.sampleRate;
    const vel = Math.max(0.08, Math.min(1, velocity));

    // Duração mais longa para notas graves, mais curta para agudas
    const duration = Math.max(1.4, Math.min(4.2, 3.6 - Math.log2(freq / 65) * 0.42));
    const totalSamples = Math.floor(sr * duration);

    // Delay fracionário para afinação precisa em todas as 24 notas
    const exactPeriod = sr / freq;
    const period = Math.max(2, Math.floor(exactPeriod));
    const frac = exactPeriod - period;

    // 1. Excitação inicial (burst de ruído branco filtrado por brilho + posição do dedilhado)
    const ring = new Float32Array(period + 1);
    const bright = 0.18 + vel * 0.82; // Dedo lento = som escuro/quente; rápido = brilhante
    const exciteAlpha = 0.12 + bright * 0.78;

    let last = 0;
    let mean = 0;
    for (let i = 0; i < period; i++) {
      const white = Math.random() * 2 - 1;
      last = last + exciteAlpha * (white - last);
      ring[i] = last;
      mean += last;
    }
    // Remove DC offset da excitação
    mean /= period;
    for (let i = 0; i < period; i++) {
      ring[i] -= mean;
    }

    // Filtro pente (pick-position comb filter): simula tocar perto da ponte vs. meio da corda
    const pickDelay = Math.max(1, Math.min(period - 1, Math.floor(pluckPos * period)));
    const temp = new Float32Array(period);
    for (let i = 0; i < period; i++) {
      const idx = (i - pickDelay + period) % period;
      temp[i] = ring[i] - 0.65 * ring[idx];
    }
    for (let i = 0; i < period; i++) {
      ring[i] = temp[i];
    }

    // 2. Loop Karplus-Strong (1983):
    //    y[n] = decay * (blend * y[n - N] + (1 - blend) * y[n - N - 1])
    //    com interpolação fracionária para afinação exata.
    const buffer = this.ctx.createBuffer(1, totalSamples, sr);
    const out = buffer.getChannelData(0);

    // Damping dependente da frequência e velocidade (cordas graves sustentam mais)
    const baseDecay = 0.9945 + Math.min(0.0042, (1 / Math.sqrt(freq)) * 0.032);
    const decay = Math.min(0.9988, baseDecay - (1 - vel) * 0.0018);

    // Coeficiente do filtro média móvel (controla o brilho dos harmônicos)
    const blend = 0.5 + bright * 0.36; // 0.5 = KS clássico suave, ~0.86 = mais brilhante

    let ptr = 0;
    let prevDelayed = ring[period - 1];
    let allpassPrevIn = 0;
    let allpassPrevOut = 0;
    // Filtro all-pass de 1ª ordem para compensar a parte fracionária do período
    const allpassCoeff = (1 - frac) / (1 + frac);

    for (let i = 0; i < totalSamples; i++) {
      const current = ring[ptr];
      const filtered = decay * (blend * current + (1 - blend) * prevDelayed);
      prevDelayed = current;

      // All-pass para afinação exata (fractional delay)
      const tuned = allpassCoeff * (filtered - allpassPrevOut) + allpassPrevIn;
      allpassPrevIn = filtered;
      allpassPrevOut = tuned;

      ring[ptr] = tuned;
      // Envelope de fade-out suave nos últimos 5% para evitar clique no final
      let sample = tuned;
      const tailStart = totalSamples * 0.94;
      if (i > tailStart) {
        sample *= 1 - (i - tailStart) / (totalSamples - tailStart);
      }
      out[i] = sample;

      ptr++;
      if (ptr >= period) ptr = 0;
    }

    // Reproduz o buffer sintetizado com volume proporcional à velocidade + pan estéreo
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;

    const gainNode = this.ctx.createGain();
    const volume = 0.16 + vel * 0.72;
    gainNode.gain.value = volume;

    // Filtro extra sutil para reforçar a resposta de brilho à velocidade
    const toneFilter = this.ctx.createBiquadFilter();
    toneFilter.type = 'lowpass';
    toneFilter.frequency.value = 900 + Math.pow(vel, 1.35) * 9500;
    toneFilter.Q.value = 0.7;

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

    src.start();
  }
}
