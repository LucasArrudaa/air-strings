import { lengthToNote, SCALE_24 } from './scale.js';
import { KarplusStrongSynth } from './karplusStrong.js';
import {
  HandTracker,
  FINGERTIP_INDICES,
  ACTIVE_POINT_INDICES,
  HAND_CONNECTIONS,
  getFingerGroup,
} from './handTracker.js';
import { PersonSegmenter } from './personSegmenter.js';

// --- DOM ---
const video = document.getElementById('webcam');
const canvas = document.getElementById('stage');
const ctx = canvas.getContext('2d');

const statusDot = document.getElementById('status-dot');
const statusText = document.getElementById('status-text');
const metricMs = document.getElementById('metric-ms');
const metricStrings = document.getElementById('metric-strings');
const metricNote = document.getElementById('metric-note');
const hintText = document.getElementById('hint-text');

const overlay = document.getElementById('start-overlay');
const btnStartCamera = document.getElementById('btn-start-camera');
const btnStartMouse = document.getElementById('btn-start-mouse');
const btnUnlockAudio = document.getElementById('btn-unlock-audio');
const btnCamera = document.getElementById('btn-camera');
const btnBlackBg = document.getElementById('btn-black-bg');
const btnMouse = document.getElementById('btn-mouse');
const btnPreset = document.getElementById('btn-preset');
const btnUndo = document.getElementById('btn-undo');
const btnClear = document.getElementById('btn-clear');
const videoOpacitySlider = document.getElementById('video-opacity');
const reverbSlider = document.getElementById('reverb-mix');

// --- Estado global ---
const synth = new KarplusStrongSynth();
const tracker = new HandTracker();
const segmenter = new PersonSegmenter();

let width = window.innerWidth;
let height = window.innerHeight;
let dpr = Math.min(window.devicePixelRatio || 1, 2);

let cameraActive = false;
let blackBgMode = false;
let videoOpacity = 1;
let mouseMode = false;
let latestHands = [];
let smoothInferenceMs = 0;

let nextStringId = 1;
const strings = []; // Cordas fixadas no ar
const particles = []; // Partículas luminosas ao tocar

// Estado de criação/segura de corda por pinça (1 ou 2 mãos) ou arraste (mouse)
let heldString = null; // Corda viva sendo segurada (pode ser tocada com a outra mão!)
let mouseDraft = null; // { a, b, note, length }

// Rastreamento da posição anterior das pontas dos dedos (e mouse)
const prevFingertips = new Map(); // fingerKey -> { x, y, time }
const fingertipTrails = new Map(); // fingerKey -> Array<{ x, y }>
const pluckCooldowns = new Map(); // `${stringId}_${fingerKey}` -> timestamp

const MIN_STRING_LENGTH = 64;
const PLUCK_COOLDOWN_MS = 95;

// --- Resize ---
function resize() {
  width = window.innerWidth;
  height = window.innerHeight;
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);
resize();

// --- Utilitários geométricos ---
function cross2D(ax, ay, bx, by) {
  return ax * by - ay * bx;
}

/**
 * Testa interseção entre o segmento P1->P2 (movimento do dedo) e A->B (corda).
 * Retorna { u, x, y, side } onde u ∈ [0, 1] é a posição ao longo da corda A->B.
 */
function intersectSegments(p1, p2, a, b) {
  const rx = p2.x - p1.x;
  const ry = p2.y - p1.y;
  const sx = b.x - a.x;
  const sy = b.y - a.y;

  const denom = cross2D(rx, ry, sx, sy);
  if (Math.abs(denom) < 1e-6) return null;

  const qpx = a.x - p1.x;
  const qpy = a.y - p1.y;

  const t = cross2D(qpx, qpy, sx, sy) / denom; // posição no movimento do dedo
  const u = cross2D(qpx, qpy, rx, ry) / denom; // posição ao longo da corda

  if (t >= 0 && t <= 1 && u >= 0.02 && u <= 0.98) {
    return {
      u,
      x: a.x + u * sx,
      y: a.y + u * sy,
      side: denom > 0 ? 1 : -1,
    };
  }
  return null;
}

// --- Gestão de cordas ---
function addAirString(a, b, silent = false) {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < MIN_STRING_LENGTH) return null;

  const note = lengthToNote(len, width);
  const str = {
    id: nextStringId++,
    a: { x: a.x, y: a.y },
    b: { x: b.x, y: b.y },
    length: len,
    note,
    // Estado de vibração visual
    amp: 0,
    phase: 0,
    pluckPos: 0.5,
    direction: 1,
    glow: 0.85,
    createdAt: performance.now(),
    lastPluckedAt: 0,
  };

  strings.push(str);
  metricStrings.textContent = String(strings.length);

  if (!silent) {
    triggerPluck(str, 0.5, 0.34, 1);
  }
  return str;
}

function triggerPluck(str, pluckPos, velocity, direction = 1) {
  const now = performance.now();
  const vel = Math.max(0.12, Math.min(1, velocity));

  // Pan estéreo baseado no centro da corda na tela
  const midX = (str.a.x + str.b.x) * 0.5;
  const pan = (midX / Math.max(1, width)) * 2 - 1;

  synth.pluck(str.note.freq, {
    velocity: vel,
    pluckPos: Math.max(0.08, Math.min(0.92, pluckPos)),
    pan,
  });

  // Atualiza animação de vibração da corda
  str.amp = Math.min(34, 7 + vel * 26);
  str.phase = 0;
  str.pluckPos = pluckPos;
  str.direction = direction;
  str.glow = 1;
  str.lastPluckedAt = now;

  metricNote.textContent = `${str.note.name} (${Math.round(str.note.freq)} Hz)`;

  // Emite partículas luminosas no ponto do dedilhado
  const hitX = str.a.x + (str.b.x - str.a.x) * pluckPos;
  const hitY = str.a.y + (str.b.y - str.a.y) * pluckPos;
  const count = Math.floor(6 + vel * 14);
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = (0.8 + Math.random() * 2.8) * (0.5 + vel);
    particles.push({
      x: hitX,
      y: hitY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 1,
      decay: 0.02 + Math.random() * 0.025,
      radius: 1.5 + Math.random() * 2.5,
      hue: str.note.hue,
    });
  }
}

function createHarpPreset() {
  synth.init();
  strings.length = 0;
  // Cria 6 cordas em leque com comprimentos diferentes (6 notas graves -> agudas)
  const count = 6;
  const startY = height * 0.24;
  const endY = height * 0.76;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const y = startY + t * (endY - startY);
    const span = width * (0.58 - t * 0.34);
    const cx = width * 0.5;
    addAirString({ x: cx - span / 2, y }, { x: cx + span / 2, y }, true);
  }
  metricStrings.textContent = String(strings.length);
}

// --- Detecção de cruzamento (20 pontos por mão ou mouse) ---
function checkFingerCrossing(
  pointKey,
  curr,
  now,
  cooldownGroupKey = pointKey,
  saveTrail = true,
  extraTarget = null
) {
  const prev = prevFingertips.get(pointKey);
  prevFingertips.set(pointKey, { x: curr.x, y: curr.y, time: now });

  // Atualiza rastro visual nas pontas dos dedos (ou mouse)
  if (saveTrail) {
    let trail = fingertipTrails.get(pointKey);
    if (!trail) {
      trail = [];
      fingertipTrails.set(pointKey, trail);
    }
    trail.push({ x: curr.x, y: curr.y });
    if (trail.length > 8) trail.shift();
  }

  if (!prev) return;
  const dt = Math.max(4, now - prev.time); // ms
  const dist = Math.hypot(curr.x - prev.x, curr.y - prev.y);
  if (dist < 1.5 || dt > 180) return;

  // Velocidade normalizada em larguras-de-tela por segundo
  const speedNorm = (dist / Math.max(1, width)) / (dt / 1000);
  // Mapeia velocidade típica de mão (0.15 .. 2.4 telas/s) para [0.12 .. 1.0]
  const velocity = Math.max(0.12, Math.min(1, (speedNorm - 0.08) / 2.0));

  const targets = extraTarget ? [...strings, extraTarget] : strings;
  for (const str of targets) {
    // Evita re-tocar imediatamente após fixar uma nova corda (mas libera a corda segurada ao vivo)
    if (str !== extraTarget && now - str.createdAt < 220) continue;

    // Cooldown agrupado por dedo para os 4 pontos do mesmo dedo não dispararem 4x seguidas
    const cdKey = `${str.id}_${cooldownGroupKey}`;
    const lastHit = pluckCooldowns.get(cdKey) || 0;
    if (now - lastHit < PLUCK_COOLDOWN_MS) continue;

    const hit = intersectSegments(prev, curr, str.a, str.b);
    if (hit) {
      pluckCooldowns.set(cdKey, now);
      triggerPluck(str, hit.u, velocity, hit.side);
    }
  }
}

function createHeldString(a, b, anchorHandId, dragHandId) {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  return {
    id: nextStringId++,
    a: { x: a.x, y: a.y },
    b: { x: b.x, y: b.y },
    length: len,
    note: lengthToNote(len, width),
    amp: 0,
    phase: 0,
    pluckPos: 0.5,
    direction: 1,
    glow: 0.9,
    createdAt: performance.now(),
    lastPluckedAt: 0,
    anchorHandId,
    dragHandId,
  };
}

// --- Atualização das mãos (pinça com 1 ou 2 mãos + tocar ao vivo com a mão livre) ---
function processHands(hands, now) {
  const handById = new Map(hands.map((h) => [h.id, h]));
  const pinchingHands = hands.filter((h) => h.isPinching);

  if (!heldString) {
    if (pinchingHands.length >= 2) {
      // Pinça com as 2 mãos -> segura as duas pontas da corda
      const h0 = pinchingHands[0];
      const h1 = pinchingHands[1];
      heldString = createHeldString(h0.pinchPoint, h1.pinchPoint, h0.id, h1.id);
    } else if (pinchingHands.length === 1) {
      // Pinça com 1 mão -> ancora ponto A no ar onde fechou a pinça e estica B com a mão
      const h0 = pinchingHands[0];
      heldString = createHeldString(h0.pinchPoint, h0.pinchPoint, null, h0.id);
    }
  } else {
    // Atualiza ponta A (se uma mão estiver segurando A)
    if (heldString.anchorHandId) {
      const hA = handById.get(heldString.anchorHandId);
      if (hA && hA.isPinching) {
        heldString.a = { ...hA.pinchPoint };
      } else {
        // Soltou a mão de A -> ponta A fica ancorada no ar!
        heldString.anchorHandId = null;
      }
    }

    // Atualiza ponta B (se uma mão estiver segurando B)
    if (heldString.dragHandId) {
      const hB = handById.get(heldString.dragHandId);
      if (hB && hB.isPinching) {
        heldString.b = { ...hB.pinchPoint };
      } else {
        // Soltou a mão de B -> se A ainda estiver segurada, troca para continuar segurando
        heldString.dragHandId = null;
      }
    }

    // Se a 2ª mão também fizer pinça enquanto 1 mão segura, passa a segurar a outra ponta
    if (!heldString.anchorHandId && heldString.dragHandId) {
      const otherPinch = pinchingHands.find((h) => h.id !== heldString.dragHandId);
      if (otherPinch) {
        heldString.anchorHandId = otherPinch.id;
        heldString.a = { ...otherPinch.pinchPoint };
      }
    } else if (heldString.anchorHandId && !heldString.dragHandId) {
      // Move a mão restante para dragHandId e ancora a outra ponta
      const tempPt = heldString.a;
      heldString.a = heldString.b;
      heldString.b = tempPt;
      heldString.dragHandId = heldString.anchorHandId;
      heldString.anchorHandId = null;
    }

    // Atualiza comprimento e nota ao vivo
    heldString.length = Math.hypot(
      heldString.b.x - heldString.a.x,
      heldString.b.y - heldString.a.y
    );
    heldString.note = lengthToNote(heldString.length, width);

    // Se soltou todas as mãos -> fixa a corda no ar (ou descarta se curta demais)
    if (!heldString.anchorHandId && !heldString.dragHandId) {
      if (heldString.length >= MIN_STRING_LENGTH) {
        const finalized = {
          ...heldString,
          createdAt: now,
          anchorHandId: null,
          dragHandId: null,
        };
        strings.push(finalized);
        metricStrings.textContent = String(strings.length);
        // Só dá um pluck suave de confirmação se não tiver acabado de ser tocada ao vivo
        if (now - finalized.lastPluckedAt > 300) {
          triggerPluck(finalized, 0.5, 0.34, 1);
        }
      }
      heldString = null;
    }
  }

  // Mãos livres (que NÃO estão segurando a corda) podem tocar todas as cordas — inclusive a heldString ao vivo!
  const activeKeys = new Set();
  const playableHeld =
    heldString && heldString.length >= MIN_STRING_LENGTH ? heldString : null;

  for (const hand of hands) {
    const isHoldingHand =
      heldString &&
      (hand.id === heldString.anchorHandId || hand.id === heldString.dragHandId);

    for (const ptIdx of ACTIVE_POINT_INDICES) {
      const key = `${hand.id}_${ptIdx}`;
      activeKeys.add(key);

      if (isHoldingHand) {
        // Apenas atualiza posição sem disparar notas com a própria mão que está segurando
        const pt = hand.points[ptIdx];
        prevFingertips.set(key, { x: pt.x, y: pt.y, time: now });
        continue;
      }

      const groupKey = `${hand.id}_f${getFingerGroup(ptIdx)}`;
      const isTip = FINGERTIP_INDICES.includes(ptIdx);
      checkFingerCrossing(key, hand.points[ptIdx], now, groupKey, isTip, playableHeld);
    }
  }

  // Remove rastros de dedos que sumiram da câmera
  for (const key of prevFingertips.keys()) {
    if (!key.startsWith('mouse_') && !activeKeys.has(key)) {
      prevFingertips.delete(key);
      fingertipTrails.delete(key);
    }
  }
}

// --- Modo Mouse / Toque (fallback ou complementar) ---
function getPointerPos(e) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: e.clientX - rect.left,
    y: e.clientY - rect.top,
  };
}

canvas.addEventListener('pointerdown', (e) => {
  if (!mouseMode) return;
  synth.init();
  const pos = getPointerPos(e);
  mouseDraft = {
    a: pos,
    b: { ...pos },
    length: 0,
    note: SCALE_24[SCALE_24.length - 1],
  };
  canvas.setPointerCapture(e.pointerId);
});

canvas.addEventListener('pointermove', (e) => {
  if (!mouseMode) return;
  const pos = getPointerPos(e);
  const now = performance.now();

  if (mouseDraft) {
    mouseDraft.b = pos;
    mouseDraft.length = Math.hypot(pos.x - mouseDraft.a.x, pos.y - mouseDraft.a.y);
    mouseDraft.note = lengthToNote(mouseDraft.length, width);
    prevFingertips.set('mouse_0', { x: pos.x, y: pos.y, time: now });
  } else {
    checkFingerCrossing('mouse_0', pos, now);
  }
});

canvas.addEventListener('pointerup', (e) => {
  if (!mouseMode || !mouseDraft) return;
  addAirString(mouseDraft.a, mouseDraft.b, false);
  mouseDraft = null;
  if (canvas.hasPointerCapture(e.pointerId)) {
    canvas.releasePointerCapture(e.pointerId);
  }
});

canvas.addEventListener('pointerleave', () => {
  prevFingertips.delete('mouse_0');
  fingertipTrails.delete('mouse_0');
});

// --- Renderização Canvas 2D ---
function getVideoCoverRect(videoEl, canvasW, canvasH) {
  const vw = videoEl.videoWidth || canvasW;
  const vh = videoEl.videoHeight || canvasH;
  const scale = Math.max(canvasW / vw, canvasH / vh);
  const dw = vw * scale;
  const dh = vh * scale;
  const dx = (canvasW - dw) * 0.5;
  const dy = (canvasH - dh) * 0.5;
  return { dx, dy, dw, dh };
}

function drawBackground(coverRect) {
  ctx.clearRect(0, 0, width, height);

  if (cameraActive) {
    if (blackBgMode && segmenter.hasMask && coverRect) {
      // Esconde o <video> original e desenha apenas a pessoa recortada sobre fundo preto puro
      video.style.visibility = 'hidden';
      ctx.fillStyle = '#04060b';
      ctx.fillRect(0, 0, width, height);
      segmenter.drawPerson(ctx, video, width, height, coverRect, videoOpacity);
      return;
    }

    // Modo câmera normal (sem recorte de fundo)
    video.style.visibility = 'visible';
    video.style.opacity = String(videoOpacity);
    return;
  }

  const grad = ctx.createRadialGradient(
    width * 0.5,
    height * 0.45,
    width * 0.08,
    width * 0.5,
    height * 0.5,
    Math.max(width, height) * 0.75
  );
  grad.addColorStop(0, '#0d1324');
  grad.addColorStop(1, '#05070e');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
}

function drawString(str, dtSec) {
  const { a, b, note } = str;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.max(1, str.length);
  // Vetor normal perpendicular à corda
  const nx = -dy / len;
  const ny = dx / len;

  // Atualiza física visual da vibração
  if (str.amp > 0.05) {
    // Frequência visual proporcional à nota (mais agudo vibra mais rápido)
    const visualFreq = 26 + (note.index / 23) * 44;
    str.phase += dtSec * visualFreq;
    str.amp *= Math.pow(0.08, dtSec); // Amortecimento exponencial suave
  } else {
    str.amp = 0;
  }
  str.glow = Math.max(0.28, str.glow - dtSec * 1.15);

  const segments = 40;
  const glowColor = `hsl(${note.hue}, 100%, 56%)`;
  const bodyColor = `hsl(${note.hue}, 100%, 64%)`;
  const coreColor = `hsl(${note.hue}, 100%, 92%)`;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Constrói o caminho vibrante da corda uma única vez
  ctx.beginPath();
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    let disp = 0;
    if (str.amp > 0.05) {
      // Sobreposição de 3 harmônicos da corda presa nas extremidades
      const m1 = Math.sin(Math.PI * u) * Math.sin(str.phase);
      const m2 = 0.35 * Math.sin(2 * Math.PI * u) * Math.sin(str.phase * 2.02 + 0.6);
      const m3 = 0.14 * Math.sin(3 * Math.PI * u) * Math.sin(str.phase * 3.05 + 1.2);
      disp = str.amp * str.direction * (m1 + m2 + m3);
    }
    const px = a.x + dx * u + nx * disp;
    const py = a.y + dy * u + ny * disp;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }

  // Camada 1: Halo neon largo e intenso
  ctx.strokeStyle = glowColor;
  ctx.globalAlpha = 0.45 + str.glow * 0.45;
  ctx.lineWidth = 12 + str.glow * 14;
  ctx.shadowColor = glowColor;
  ctx.shadowBlur = 24 + str.glow * 30;
  ctx.stroke();

  // Camada 2: Corpo grosso e super vivo da corda
  ctx.globalAlpha = 0.98;
  ctx.strokeStyle = bodyColor;
  ctx.lineWidth = 6 + str.glow * 4.5;
  ctx.shadowColor = glowColor;
  ctx.shadowBlur = 12;
  ctx.stroke();

  // Camada 3: Núcleo luminoso central
  ctx.globalAlpha = 1;
  ctx.strokeStyle = coreColor;
  ctx.lineWidth = 2.6 + str.glow * 2;
  ctx.shadowBlur = 4;
  ctx.stroke();

  // Pinos luminosos maiores nas extremidades da corda no ar
  for (const pt of [a, b]) {
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 7.5 + str.glow * 3, 0, Math.PI * 2);
    ctx.fillStyle = bodyColor;
    ctx.shadowColor = glowColor;
    ctx.shadowBlur = 18;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 3.8 + str.glow * 1.4, 0, Math.PI * 2);
    ctx.fillStyle = coreColor;
    ctx.shadowBlur = 0;
    ctx.fill();
  }

  // Etiqueta da nota no centro da corda
  const midX = (a.x + b.x) * 0.5;
  const midY = (a.y + b.y) * 0.5;
  ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
  ctx.shadowBlur = 6;
  ctx.font = '700 14px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = `hsla(${note.hue}, 100%, 82%, ${0.65 + str.glow * 0.35})`;
  ctx.fillText(note.name, midX + nx * 22, midY + ny * 22);

  ctx.restore();
}

function drawDraftString(draft) {
  if (!draft) return;
  const { a, b, length, note } = draft;
  const valid = length >= MIN_STRING_LENGTH;
  const color = valid ? `hsl(${note.hue}, 100%, 62%)` : '#94a3b8';

  ctx.save();
  ctx.lineCap = 'round';
  ctx.setLineDash([12, 8]);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.strokeStyle = color;
  ctx.lineWidth = 5.5;
  ctx.shadowColor = color;
  ctx.shadowBlur = 22;
  ctx.stroke();
  ctx.setLineDash([]);

  for (const pt of [a, b]) {
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 10, 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.stroke();
  }

  // Badge com nota e frequência em tempo real
  const midX = (a.x + b.x) * 0.5;
  const midY = (a.y + b.y) * 0.5 - 22;
  const label = valid
    ? `${note.name} · ${Math.round(note.freq)} Hz`
    : 'Afaste mais as mãos';

  ctx.font = '700 13px ui-monospace, SFMono-Regular, Menlo, monospace';
  const tw = ctx.measureText(label).width;
  ctx.fillStyle = 'rgba(10, 14, 24, 0.84)';
  ctx.beginPath();
  ctx.roundRect(midX - tw / 2 - 10, midY - 13, tw + 20, 26, 8);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, midX, midY);
  ctx.restore();
}

// Cores neon vivas para os 5 dedos (polegar, indicador, médio, anelar, mínimo)
const FINGER_COLORS = ['#fbbf24', '#38bdf8', '#34d399', '#f472b6', '#c084fc'];

function drawHands(hands) {
  ctx.save();

  // Rastros das pontas dos dedos
  for (const trail of fingertipTrails.values()) {
    if (trail.length < 2) continue;
    ctx.beginPath();
    ctx.moveTo(trail[0].x, trail[0].y);
    for (let i = 1; i < trail.length; i++) {
      ctx.lineTo(trail[i].x, trail[i].y);
    }
    ctx.strokeStyle = 'rgba(110, 231, 255, 0.45)';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  for (const hand of hands) {
    const pts = hand.points;

    // Esqueleto nítido conectando os pontos da mão
    ctx.strokeStyle = hand.isPinching
      ? 'rgba(192, 132, 252, 0.85)'
      : 'rgba(110, 231, 255, 0.55)';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.shadowColor = hand.isPinching ? '#a855f7' : '#38bdf8';
    ctx.shadowBlur = 8;
    ctx.beginPath();
    for (const [i, j] of HAND_CONNECTIONS) {
      ctx.moveTo(pts[i].x, pts[i].y);
      ctx.lineTo(pts[j].x, pts[j].y);
    }
    ctx.stroke();

    // Base do pulso (índice 0)
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(226, 232, 240, 0.75)';
    ctx.fill();

    // Todos os 20 pontos ativos de rastreio por mão (4 articulações x 5 dedos)
    for (const idx of ACTIVE_POINT_INDICES) {
      const pt = pts[idx];
      const isTip = FINGERTIP_INDICES.includes(idx);
      const group = getFingerGroup(idx);
      const color = FINGER_COLORS[group] || '#6ee7ff';

      // Anel/ponto colorido com glow
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, isTip ? 6.5 : 4.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = isTip ? 14 : 8;
      ctx.fill();

      // Núcleo branco para nitidez sobre qualquer fundo
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, isTip ? 2.6 : 1.7, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.shadowBlur = 0;
      ctx.fill();
    }

    // Anel luminoso na pinça
    if (hand.isPinching) {
      ctx.beginPath();
      ctx.arc(hand.pinchPoint.x, hand.pinchPoint.y, 15, 0, Math.PI * 2);
      ctx.strokeStyle = '#e9d5ff';
      ctx.lineWidth = 3;
      ctx.shadowColor = '#a855f7';
      ctx.shadowBlur = 18;
      ctx.stroke();
    }
  }

  ctx.restore();
}

function drawParticles() {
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
    ctx.fillStyle = `hsla(${p.hue}, 100%, 78%, ${p.life})`;
    ctx.fill();
  }
  ctx.restore();
}

// --- Loop principal ---
let lastFrameTime = performance.now();

function tick(now) {
  const dtSec = Math.min(0.05, (now - lastFrameTime) / 1000);
  lastFrameTime = now;

  let coverRect = null;
  if (cameraActive) {
    coverRect = getVideoCoverRect(video, width, height);
    const res = tracker.detect(video, width, height, coverRect);
    if (res.updated && res.hands) {
      latestHands = res.hands;
      smoothInferenceMs = smoothInferenceMs
        ? smoothInferenceMs * 0.85 + res.inferenceMs * 0.15
        : res.inferenceMs;
      metricMs.textContent = `${smoothInferenceMs.toFixed(1)} ms`;
      processHands(latestHands, now);
    }

    if (blackBgMode) {
      segmenter.update(video, now);
    }
  }

  drawBackground(coverRect);

  for (const str of strings) {
    drawString(str, dtSec);
  }

  if (heldString) {
    if (heldString.length >= MIN_STRING_LENGTH) {
      // Desenha a corda viva vibrando ao vivo enquanto você segura e toca com a outra mão
      drawString(heldString, dtSec);
      // Badge flutuante com a nota/frequência atual ao vivo
      const { a, b, note } = heldString;
      const color = `hsl(${note.hue}, 100%, 62%)`;
      const midX = (a.x + b.x) * 0.5;
      const midY = (a.y + b.y) * 0.5 - 26;
      const label = `${note.name} · ${Math.round(note.freq)} Hz`;
      ctx.save();
      ctx.font = '700 13px ui-monospace, SFMono-Regular, Menlo, monospace';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(10, 14, 24, 0.86)';
      ctx.beginPath();
      ctx.roundRect(midX - tw / 2 - 10, midY - 13, tw + 20, 26, 8);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, midX, midY);
      ctx.restore();
    } else {
      drawDraftString(heldString);
    }
  }

  drawDraftString(mouseDraft);
  drawParticles();

  if (cameraActive && latestHands.length > 0) {
    drawHands(latestHands);
  }

  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

// --- Controles & Câmera ---
function setStatus(text, mode = 'idle') {
  statusText.textContent = text;
  statusDot.className = 'dot';
  if (mode === 'live') statusDot.classList.add('live');
  if (mode === 'loading') statusDot.classList.add('loading');
}

function updateAudioBanner() {
  const started = overlay.classList.contains('hidden');
  const blocked = started && !synth.isRunning;
  btnUnlockAudio.classList.toggle('hidden', !blocked);
}

synth.onStateChange = () => {
  updateAudioBanner();
};

// Qualquer toque/clique na tela tenta reativar o AudioContext caso o celular tenha suspendido
function unlockOnUserGesture() {
  if (!overlay.classList.contains('hidden')) return;
  if (!synth.isRunning) {
    synth.unlock().then(updateAudioBanner);
  }
}
window.addEventListener('touchstart', unlockOnUserGesture, { passive: true });
window.addEventListener('pointerdown', unlockOnUserGesture, { passive: true });
window.addEventListener('click', unlockOnUserGesture, { passive: true });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    unlockOnUserGesture();
  }
});

btnUnlockAudio.addEventListener('click', async (e) => {
  e.stopPropagation();
  const ok = await synth.unlock();
  updateAudioBanner();
  if (ok) {
    // Toca uma nota suave de confirmação (C4) para o usuário ouvir que o som destravou
    synth.pluck(261.63, { velocity: 0.45, pluckPos: 0.5, pan: 0 });
  }
});

async function startCamera() {
  synth.unlock();
  overlay.classList.add('hidden');
  setStatus('Solicitando acesso à webcam...', 'loading');

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        facingMode: 'user',
      },
      audio: false,
    });
    video.srcObject = stream;
    await video.play();

    // Tenta reativar o áudio após o popup de permissão da câmera (iOS/Android costumam suspender)
    await synth.unlock();
    updateAudioBanner();

    await tracker.init((msg) => setStatus(msg, 'loading'));

    cameraActive = true;
    btnCamera.textContent = 'Câmera Ativa';
    setStatus('MediaPipe Hand Landmarker ativo (20 pts/mão)', 'live');
    updateAudioBanner();
  } catch (err) {
    console.error(err);
    setStatus(`Webcam indisponível (${err.name}). Usando modo Mouse.`, 'idle');
    enableMouseMode(true);
    updateAudioBanner();
  }
}

function enableMouseMode(active) {
  mouseMode = active;
  btnMouse.textContent = `Modo Mouse: ${mouseMode ? 'ON' : 'OFF'}`;
  btnMouse.classList.toggle('btn-primary', mouseMode);
  if (mouseMode) {
    hintText.textContent =
      'Modo Mouse: clique e arraste para esticar uma corda • passe o cursor sobre as cordas para dedilhar (velocidade = volume + brilho)';
  } else {
    hintText.textContent =
      'Pinça com 1 ou 2 mãos = esticar corda • Toque com a outra mão enquanto segura • Soltar = fixar no ar';
  }
}

btnStartCamera.addEventListener('click', startCamera);
btnStartMouse.addEventListener('click', async () => {
  await synth.unlock();
  overlay.classList.add('hidden');
  enableMouseMode(true);
  setStatus('Modo Mouse/Toque ativo (Karplus-Strong)', 'live');
  createHarpPreset();
  updateAudioBanner();
});

btnCamera.addEventListener('click', () => {
  if (!cameraActive) startCamera();
});

btnBlackBg.addEventListener('click', async () => {
  blackBgMode = !blackBgMode;
  btnBlackBg.textContent = `Fundo Preto: ${blackBgMode ? 'ON' : 'OFF'}`;
  btnBlackBg.classList.toggle('btn-primary', blackBgMode);
  if (blackBgMode) {
    await segmenter.init((msg) => setStatus(msg, 'loading')).catch((err) => {
      console.warn('Selfie Segmenter indisponível:', err);
      blackBgMode = false;
      btnBlackBg.textContent = 'Fundo Preto: OFF';
      btnBlackBg.classList.remove('btn-primary');
    });
    if (cameraActive) {
      setStatus(
        blackBgMode ? 'MediaPipe Hands + Fundo Preto ativo' : 'MediaPipe Hand Landmarker ativo (20 pts/mão)',
        'live'
      );
    }
  } else {
    video.style.visibility = 'visible';
    if (cameraActive) {
      setStatus('MediaPipe Hand Landmarker ativo (20 pts/mão)', 'live');
    }
  }
});

btnMouse.addEventListener('click', () => {
  synth.unlock();
  enableMouseMode(!mouseMode);
});

btnPreset.addEventListener('click', () => {
  synth.unlock();
  createHarpPreset();
});

btnUndo.addEventListener('click', () => {
  strings.pop();
  metricStrings.textContent = String(strings.length);
});

btnClear.addEventListener('click', () => {
  strings.length = 0;
  metricStrings.textContent = '0';
});

videoOpacitySlider.addEventListener('input', (e) => {
  videoOpacity = Number(e.target.value) / 100;
  video.style.opacity = String(videoOpacity);
});

reverbSlider.addEventListener('input', (e) => {
  synth.setReverbMix(Number(e.target.value) / 100);
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'c' || e.key === 'C') {
    strings.length = 0;
    metricStrings.textContent = '0';
  } else if (e.key === 'z' || e.key === 'Z') {
    strings.pop();
    metricStrings.textContent = String(strings.length);
  }
});
