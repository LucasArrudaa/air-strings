/**
 * Palco interativo da tela inicial (Hero Stage):
 * Renderiza 6 cordas luminosas atravessando a tela que reagem ao cursor/toque
 * com vibração harmônica, curvatura elástica, partículas e preview sonoro real.
 * Pausa automaticamente quando o overlay é fechado para zero custo de CPU.
 */

import { GUITAR_STANDARD_TUNING } from './scale.js';

const MODE_PALETTES = {
  guitar: {
    hues: [32, 36, 40, 194, 200, 208],
    labels: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'],
    thickness: [1.45, 1.3, 1.15, 1.0, 0.88, 0.78],
  },
  acoustic: {
    hues: [28, 32, 36, 40, 44, 48],
    labels: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'],
    thickness: [1.4, 1.26, 1.12, 0.98, 0.86, 0.76],
  },
  harp: {
    hues: [188, 196, 204, 174, 42, 34],
    labels: ['C2', 'D2', 'E♭2', 'G2', 'A♭2', 'C3'],
    thickness: [1.2, 1.1, 1.02, 0.95, 0.88, 0.8],
  },
};

export class HeroStage {
  constructor(canvas, onPluck = null) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onPluck = onPluck;

    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.mode = 'guitar';
    this.running = false;
    this.rafId = null;
    this.lastTime = 0;
    this.lastAmbientPluck = 0;

    this.strings = [];
    this.particles = [];
    this.prevPointer = null;
    this.currPointer = null;
    this.lastPluckTime = new Map();

    this._onResize = () => this.resize();
    this._onPointerMove = (e) => this._handlePointerMove(e);
    this._onPointerLeave = () => {
      this.prevPointer = null;
      this.currPointer = null;
    };
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.resize();
    this._buildStrings();

    window.addEventListener('resize', this._onResize);
    window.addEventListener('pointermove', this._onPointerMove, { passive: true });
    window.addEventListener('pointerleave', this._onPointerLeave);

    this.lastTime = performance.now();
    this.lastAmbientPluck = this.lastTime;

    // Pequena onda visual inicial ao abrir a página
    this.strings.forEach((s, idx) => {
      setTimeout(() => {
        if (this.running) this._exciteString(s, 0.5, 0.42, 1, true);
      }, 180 + idx * 75);
    });

    const loop = (now) => {
      if (!this.running) return;
      this._tick(now);
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerleave', this._onPointerLeave);
  }

  setMode(mode) {
    if (!MODE_PALETTES[mode]) return;
    this.mode = mode;
    const palette = MODE_PALETTES[mode];
    this.strings.forEach((s, idx) => {
      s.hue = palette.hues[idx];
      s.label = palette.labels[idx];
      s.thickness = palette.thickness[idx];
      setTimeout(() => {
        if (this.running) this._exciteString(s, 0.5, 0.48, 1, true);
      }, idx * 45);
    });
  }

  resize() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (this.strings.length > 0) {
      this._layoutStrings();
    }
  }

  _buildStrings() {
    const palette = MODE_PALETTES[this.mode];
    this.strings = GUITAR_STANDARD_TUNING.map((g, idx) => ({
      index: idx,
      stringNumber: g.stringNumber,
      midi: g.midi,
      freq: g.freq,
      hue: palette.hues[idx],
      label: palette.labels[idx],
      thickness: palette.thickness[idx],
      yLeft: 0,
      yRight: 0,
      amp: 0,
      phase: 0,
      glow: 0.25,
      direction: 1,
      bendU: 0.5,
      bendOffset: 0,
    }));
    this._layoutStrings();
  }

  _layoutStrings() {
    const count = this.strings.length;
    const topY = this.height * 0.14;
    const bottomY = this.height * 0.86;
    const tilt = Math.min(48, this.height * 0.055);
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      const baseY = topY + t * (bottomY - topY);
      this.strings[i].yLeft = baseY - tilt;
      this.strings[i].yRight = baseY + tilt;
    }
  }

  _stringYAt(str, x) {
    const u = Math.max(0, Math.min(1, x / Math.max(1, this.width)));
    return str.yLeft + (str.yRight - str.yLeft) * u;
  }

  _handlePointerMove(e) {
    if (!this.running) return;
    const now = performance.now();
    const curr = { x: e.clientX, y: e.clientY, time: now };
    const prev = this.prevPointer;
    this.prevPointer = curr;
    this.currPointer = curr;

    if (!prev) return;
    const dt = Math.max(6, now - prev.time);
    if (dt > 140) return;

    const dy = curr.y - prev.y;
    const dx = curr.x - prev.x;
    const dist = Math.hypot(dx, dy);
    if (dist < 1.5) return;

    const speed = Math.min(1, (dist / Math.max(1, this.height)) / (dt / 1000) / 1.4);
    const velocity = Math.max(0.24, Math.min(0.92, 0.24 + speed * 0.68));

    for (const str of this.strings) {
      const yPrev = this._stringYAt(str, prev.x);
      const yCurr = this._stringYAt(str, curr.x);
      const dPrev = prev.y - yPrev;
      const dCurr = curr.y - yCurr;

      if ((dPrev <= 0 && dCurr > 0) || (dPrev >= 0 && dCurr < 0)) {
        const last = this.lastPluckTime.get(str.index) || 0;
        if (now - last < 110) continue;
        this.lastPluckTime.set(str.index, now);

        const u = Math.max(0.08, Math.min(0.92, curr.x / Math.max(1, this.width)));
        const dir = dCurr > 0 ? 1 : -1;
        this._exciteString(str, u, velocity, dir, false);
      }
    }
  }

  _exciteString(str, u, velocity, direction = 1, silent = false) {
    str.amp = Math.min(26, 6 + velocity * 20);
    str.phase = 0;
    str.direction = direction;
    str.glow = Math.max(str.glow, 0.55 + velocity * 0.45);
    str.bendOffset = 0;

    const hitX = u * this.width;
    const hitY = this._stringYAt(str, hitX);
    const count = silent ? 5 : Math.floor(8 + velocity * 12);

    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const spd = (0.7 + Math.random() * 2.4) * (0.5 + velocity);
      this.particles.push({
        x: hitX,
        y: hitY,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd,
        life: 1,
        decay: 0.018 + Math.random() * 0.02,
        radius: 1.5 + Math.random() * 2.2,
        hue: str.hue,
      });
    }

    if (!silent && this.onPluck) {
      const pan = u * 2 - 1;
      this.onPluck(str, u, velocity, pan);
    }
  }

  _tick(now) {
    const dtSec = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    // Pulso ambiental bem suave se o usuário não mexer o mouse por alguns segundos
    if (now - this.lastAmbientPluck > 3400) {
      this.lastAmbientPluck = now;
      const pick = this.strings[Math.floor(Math.random() * this.strings.length)];
      if (pick && pick.amp < 1.5) {
        this._exciteString(pick, 0.25 + Math.random() * 0.5, 0.3, 1, true);
      }
    }

    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    // Atmosfera de palco quente + iluminação lateral sutil
    const bgGrad = ctx.createRadialGradient(
      this.width * 0.5,
      this.height * 0.44,
      this.width * 0.04,
      this.width * 0.5,
      this.height * 0.5,
      Math.max(this.width, this.height) * 0.78
    );
    bgGrad.addColorStop(0, '#101829');
    bgGrad.addColorStop(0.55, '#090d18');
    bgGrad.addColorStop(1, '#04060b');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, this.width, this.height);

    // Brilho quente sutil no canto superior esquerdo e frio no inferior direito
    const warmGlow = ctx.createRadialGradient(
      this.width * 0.16,
      this.height * 0.18,
      0,
      this.width * 0.16,
      this.height * 0.18,
      this.width * 0.42
    );
    warmGlow.addColorStop(0, 'rgba(245, 158, 11, 0.10)');
    warmGlow.addColorStop(1, 'rgba(245, 158, 11, 0)');
    ctx.fillStyle = warmGlow;
    ctx.fillRect(0, 0, this.width, this.height);

    const coolGlow = ctx.createRadialGradient(
      this.width * 0.84,
      this.height * 0.82,
      0,
      this.width * 0.84,
      this.height * 0.82,
      this.width * 0.42
    );
    coolGlow.addColorStop(0, 'rgba(56, 189, 248, 0.10)');
    coolGlow.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = coolGlow;
    ctx.fillRect(0, 0, this.width, this.height);

    // Atualiza e desenha as 6 cordas interativas
    const segments = 48;
    for (const str of this.strings) {
      if (str.amp > 0.05) {
        const visualFreq = 26 + str.index * 6.5;
        str.phase += dtSec * visualFreq;
        str.amp *= Math.pow(0.14, dtSec);
      } else {
        str.amp = 0;
      }
      str.glow = Math.max(0.2, str.glow - dtSec * 0.85);

      // Efeito elástico quando o cursor se aproxima da corda
      if (this.currPointer && str.amp < 3) {
        const sy = this._stringYAt(str, this.currPointer.x);
        const signed = this.currPointer.y - sy;
        const absD = Math.abs(signed);
        if (absD < 34) {
          const strength = 1 - absD / 34;
          str.bendU = Math.max(0.06, Math.min(0.94, this.currPointer.x / Math.max(1, this.width)));
          str.bendOffset += (signed * 0.38 * strength - str.bendOffset) * 0.38;
        } else {
          str.bendOffset *= 0.78;
        }
      } else {
        str.bendOffset *= 0.78;
      }

      const glowColor = `hsl(${str.hue}, 95%, 58%)`;
      const coreColor = `hsl(${str.hue}, 100%, 88%)`;

      ctx.save();
      ctx.beginPath();
      for (let i = 0; i <= segments; i++) {
        const u = i / segments;
        const px = u * this.width;
        let py = str.yLeft + (str.yRight - str.yLeft) * u;

        if (str.amp > 0.05) {
          const m1 = Math.sin(Math.PI * u) * Math.sin(str.phase);
          const m2 = 0.3 * Math.sin(2 * Math.PI * u) * Math.sin(str.phase * 2.02 + 0.5);
          py += str.amp * str.direction * (m1 + m2);
        }

        if (Math.abs(str.bendOffset) > 0.1) {
          const bu = str.bendU;
          const tent = u <= bu ? u / bu : (1 - u) / (1 - bu);
          py += str.bendOffset * tent;
        }

        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }

      // Halo suave
      ctx.strokeStyle = glowColor;
      ctx.globalAlpha = 0.16 + str.glow * 0.42;
      ctx.lineWidth = (6 + str.glow * 10) * str.thickness;
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = 14 + str.glow * 22;
      ctx.stroke();

      // Núcleo nítido da corda
      ctx.strokeStyle = coreColor;
      ctx.globalAlpha = 0.34 + str.glow * 0.62;
      ctx.lineWidth = (1.25 + str.glow * 1.4) * str.thickness;
      ctx.shadowBlur = 4;
      ctx.stroke();

      // Etiqueta discreta da nota na borda esquerda
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 0.3 + str.glow * 0.55;
      ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = coreColor;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(str.label, 18, str.yLeft - 12);

      ctx.restore();
    }

    // Partículas luminosas
    ctx.save();
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vx *= 0.96;
      p.vy *= 0.96;
      p.life -= p.decay;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius * p.life, 0, Math.PI * 2);
      ctx.fillStyle = `hsla(${p.hue}, 100%, 78%, ${p.life * 0.85})`;
      ctx.fill();
    }
    ctx.restore();
  }
}
