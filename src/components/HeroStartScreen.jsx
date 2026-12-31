import React, { useEffect, useRef } from 'react';
import {
  Camera,
  Check,
  Guitar,
  Hand,
  Lock,
  MousePointerClick,
  Music,
  Sparkles,
} from 'lucide-react';
import { GUITAR_STANDARD_TUNING } from '../audio/scale.js';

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

const INSTRUMENTS = [
  {
    id: 'guitar',
    name: 'Guitarra Elétrica',
    desc: '6 cordas reais (E A D G B E), acordes ao vivo e overdrive.',
    Icon: Guitar,
  },
  {
    id: 'acoustic',
    name: 'Violão Acústico',
    desc: 'Samples reais de cordas de aço e nylon com timbre quente.',
    Icon: Music,
  },
  {
    id: 'harp',
    name: 'Harpa Livre',
    desc: 'Desenhe cordas no ar com pinça e faça slide ao vivo.',
    Icon: Sparkles,
  },
];

export default function HeroStartScreen({
  selectedMode,
  onSelectMode,
  onStartCamera,
  onStartMouse,
  onHeroPluck,
  onFirstInteraction,
}) {
  const canvasRef = useRef(null);
  const modeRef = useRef(selectedMode);
  const onPluckRef = useRef(onHeroPluck);
  const stringsRef = useRef([]);

  useEffect(() => {
    onPluckRef.current = onHeroPluck;
  }, [onHeroPluck]);

  useEffect(() => {
    modeRef.current = selectedMode;
    const palette = MODE_PALETTES[selectedMode] || MODE_PALETTES.guitar;
    stringsRef.current.forEach((s, idx) => {
      s.hue = palette.hues[idx];
      s.label = palette.labels[idx];
      s.thickness = palette.thickness[idx];
      setTimeout(() => {
        s.amp = Math.max(s.amp, 12);
        s.phase = 0;
        s.glow = 0.85;
      }, idx * 45);
    });
  }, [selectedMode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let rafId = null;
    let lastTime = performance.now();
    let lastAmbientPluck = lastTime;
    let prevPointer = null;
    let currPointer = null;
    const lastPluckMap = new Map();
    const particles = [];

    const palette = MODE_PALETTES[modeRef.current] || MODE_PALETTES.guitar;
    const strings = GUITAR_STANDARD_TUNING.map((g, idx) => ({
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
    stringsRef.current = strings;

    function layoutStrings() {
      const topY = height * 0.14;
      const bottomY = height * 0.86;
      const tilt = Math.min(48, height * 0.055);
      strings.forEach((s, i) => {
        const t = i / (strings.length - 1);
        const baseY = topY + t * (bottomY - topY);
        s.yLeft = baseY - tilt;
        s.yRight = baseY + tilt;
      });
    }

    function resize() {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      layoutStrings();
    }

    function stringYAt(str, x) {
      const u = Math.max(0, Math.min(1, x / Math.max(1, width)));
      return str.yLeft + (str.yRight - str.yLeft) * u;
    }

    function excite(str, u, velocity, direction = 1, silent = false) {
      str.amp = Math.min(26, 6 + velocity * 20);
      str.phase = 0;
      str.direction = direction;
      str.glow = Math.max(str.glow, 0.55 + velocity * 0.45);
      str.bendOffset = 0;

      const hitX = u * width;
      const hitY = stringYAt(str, hitX);
      const count = silent ? 5 : Math.floor(8 + velocity * 12);

      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const spd = (0.7 + Math.random() * 2.4) * (0.5 + velocity);
        particles.push({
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

      if (!silent && onPluckRef.current) {
        onPluckRef.current(str, u, velocity, u * 2 - 1);
      }
    }

    function onPointerMove(e) {
      const now = performance.now();
      const curr = { x: e.clientX, y: e.clientY, time: now };
      const prev = prevPointer;
      prevPointer = curr;
      currPointer = curr;
      if (!prev) return;

      const dt = Math.max(6, now - prev.time);
      if (dt > 140) return;

      const dist = Math.hypot(curr.x - prev.x, curr.y - prev.y);
      if (dist < 1.5) return;

      const speed = Math.min(1, (dist / Math.max(1, height)) / (dt / 1000) / 1.4);
      const velocity = Math.max(0.24, Math.min(0.92, 0.24 + speed * 0.68));

      for (const str of strings) {
        const dPrev = prev.y - stringYAt(str, prev.x);
        const dCurr = curr.y - stringYAt(str, curr.x);
        if ((dPrev <= 0 && dCurr > 0) || (dPrev >= 0 && dCurr < 0)) {
          const last = lastPluckMap.get(str.index) || 0;
          if (now - last < 110) continue;
          lastPluckMap.set(str.index, now);
          const u = Math.max(0.08, Math.min(0.92, curr.x / Math.max(1, width)));
          excite(str, u, velocity, dCurr > 0 ? 1 : -1, false);
        }
      }
    }

    function onPointerLeave() {
      prevPointer = null;
      currPointer = null;
    }

    resize();
    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerleave', onPointerLeave);

    // Onda suave de abertura
    strings.forEach((s, idx) => {
      setTimeout(() => excite(s, 0.5, 0.42, 1, true), 160 + idx * 70);
    });

    function tick(now) {
      const dtSec = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (now - lastAmbientPluck > 3400) {
        lastAmbientPluck = now;
        const pick = strings[Math.floor(Math.random() * strings.length)];
        if (pick && pick.amp < 1.5) {
          excite(pick, 0.25 + Math.random() * 0.5, 0.3, 1, true);
        }
      }

      ctx.clearRect(0, 0, width, height);

      const bgGrad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.44,
        width * 0.04,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.78
      );
      bgGrad.addColorStop(0, '#101829');
      bgGrad.addColorStop(0.55, '#090d18');
      bgGrad.addColorStop(1, '#04060b');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, width, height);

      const warmGlow = ctx.createRadialGradient(
        width * 0.16,
        height * 0.18,
        0,
        width * 0.16,
        height * 0.18,
        width * 0.42
      );
      warmGlow.addColorStop(0, 'rgba(245, 158, 11, 0.11)');
      warmGlow.addColorStop(1, 'rgba(245, 158, 11, 0)');
      ctx.fillStyle = warmGlow;
      ctx.fillRect(0, 0, width, height);

      const coolGlow = ctx.createRadialGradient(
        width * 0.84,
        height * 0.82,
        0,
        width * 0.84,
        height * 0.82,
        width * 0.42
      );
      coolGlow.addColorStop(0, 'rgba(56, 189, 248, 0.11)');
      coolGlow.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.fillStyle = coolGlow;
      ctx.fillRect(0, 0, width, height);

      const segments = 48;
      for (const str of strings) {
        if (str.amp > 0.05) {
          str.phase += dtSec * (26 + str.index * 6.5);
          str.amp *= Math.pow(0.14, dtSec);
        } else {
          str.amp = 0;
        }
        str.glow = Math.max(0.22, str.glow - dtSec * 0.85);

        if (currPointer && str.amp < 3) {
          const signed = currPointer.y - stringYAt(str, currPointer.x);
          const absD = Math.abs(signed);
          if (absD < 34) {
            const strength = 1 - absD / 34;
            str.bendU = Math.max(0.06, Math.min(0.94, currPointer.x / Math.max(1, width)));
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
          const px = u * width;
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

        ctx.strokeStyle = glowColor;
        ctx.globalAlpha = 0.18 + str.glow * 0.42;
        ctx.lineWidth = (6 + str.glow * 10) * str.thickness;
        ctx.shadowColor = glowColor;
        ctx.shadowBlur = 14 + str.glow * 22;
        ctx.stroke();

        ctx.strokeStyle = coreColor;
        ctx.globalAlpha = 0.36 + str.glow * 0.6;
        ctx.lineWidth = (1.3 + str.glow * 1.4) * str.thickness;
        ctx.shadowBlur = 4;
        ctx.stroke();

        ctx.shadowBlur = 0;
        ctx.globalAlpha = 0.34 + str.glow * 0.55;
        ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillStyle = coreColor;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(str.label, 18, str.yLeft - 12);
        ctx.restore();
      }

      ctx.save();
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vx *= 0.96;
        p.vy *= 0.96;
        p.life -= p.decay;
        if (p.life <= 0) {
          particles.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius * p.life, 0, Math.PI * 2);
        ctx.fillStyle = `hsla(${p.hue}, 100%, 78%, ${p.life * 0.85})`;
        ctx.fill();
      }
      ctx.restore();

      rafId = requestAnimationFrame(tick);
    }

    rafId = requestAnimationFrame(tick);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerleave', onPointerLeave);
    };
  }, []);

  return (
    <section
      id="start-overlay"
      className="hero-overlay"
      aria-label="Boas-vindas ao Air Strings"
      onPointerDown={onFirstInteraction}
    >
      <canvas ref={canvasRef} className="hero-canvas" aria-hidden="true" />
      <div className="hero-vignette" aria-hidden="true" />

      <div className="hero-content">
        <header className="hero-header">
          <h1 className="hero-title">Air Strings</h1>
          <p className="hero-subtitle">
            Transforme o ar em uma guitarra, violão ou harpa usando apenas suas mãos.
          </p>
        </header>

        <div className="instrument-picker" role="radiogroup" aria-label="Escolha o instrumento inicial">
          {INSTRUMENTS.map(({ id, name, desc, Icon }) => {
            const active = selectedMode === id;
            return (
              <button
                key={id}
                type="button"
                data-mode={id}
                className={`instrument-card${active ? ' active' : ''}`}
                aria-pressed={active}
                onClick={() => onSelectMode(id)}
              >
                <div className="instrument-card-top">
                  <span className="instrument-icon" aria-hidden="true">
                    <Icon size={19} strokeWidth={1.9} />
                  </span>
                  <span className="instrument-check" aria-hidden="true">
                    <Check size={12} strokeWidth={3} />
                  </span>
                </div>
                <span className="instrument-name">{name}</span>
                <span className="instrument-desc">{desc}</span>
              </button>
            );
          })}
        </div>

        <div className="hero-actions">
          <button
            id="btn-start-camera"
            type="button"
            className="btn-hero-primary"
            onClick={onStartCamera}
          >
            <Camera size={18} strokeWidth={2.2} />
            Ligar Câmera e Tocar
          </button>
          <button
            id="btn-start-mouse"
            type="button"
            className="btn-hero-secondary"
            onClick={onStartMouse}
          >
            <MousePointerClick size={16} strokeWidth={2} />
            Testar com Mouse / Toque
          </button>
        </div>

        <div className="hero-guides" aria-label="Como tocar">
          <div className="hero-guide-item">
            <span className="hero-guide-icon" aria-hidden="true">
              <Hand size={15} />
            </span>
            <div className="hero-guide-text">
              <strong>Bata nas cordas</strong>
              <span>Passe os dedos rápido ou devagar para controlar a força.</span>
            </div>
          </div>

          <div className="hero-guide-item">
            <span className="hero-guide-icon" aria-hidden="true">
              <Music size={15} />
            </span>
            <div className="hero-guide-text">
              <strong>Acordes ao vivo</strong>
              <span>Troque entre Em, G, C, D, Am e E5 com 1 clique ou teclas 1–7.</span>
            </div>
          </div>

          <div className="hero-guide-item">
            <span className="hero-guide-icon" aria-hidden="true">
              <Lock size={15} />
            </span>
            <div className="hero-guide-text">
              <strong>Zero linhas acidentais</strong>
              <span>Pinça 3D firme (~0,2s) ou trava Só Tocar para batidas livres.</span>
            </div>
          </div>
        </div>

        <p className="hero-footnote">
          Passe o mouse sobre as cordas do fundo para sentir o palco &bull; Câmera processada 100% local no navegador.
        </p>
      </div>
    </section>
  );
}
