import {
  lengthToNote,
  lengthToContinuousFreq,
  SCALES,
  GUITAR_STANDARD_TUNING,
} from './scale.js';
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
const btnPreset = document.getElementById('btn-preset');
const btnGuitar = document.getElementById('btn-guitar');
const btnUndo = document.getElementById('btn-undo');
const btnClear = document.getElementById('btn-clear');
const btnSettings = document.getElementById('btn-settings');
const btnFullscreen = document.getElementById('btn-fullscreen');

const settingsPanel = document.getElementById('settings-panel');
const btnCloseSettings = document.getElementById('btn-close-settings');
const selectTimbre = document.getElementById('select-timbre');
const selectScale = document.getElementById('select-scale');
const selectSlide = document.getElementById('select-slide');
const btnBlackBg = document.getElementById('btn-black-bg');
const btnMouse = document.getElementById('btn-mouse');
const btnFlipCamera = document.getElementById('btn-flip-camera');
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
let currentStream = null;
let facingMode = 'user'; // 'user' (frontal espelhada) ou 'environment' (traseira)
let blackBgMode = false;
let videoOpacity = 1;
let mouseMode = false;

let currentScaleId = 'hirajoshi';
let slideMode = 'continuous'; // 'continuous' (glissando livre) ou 'scale' (degraus da escala)

let latestHands = [];
let smoothInferenceMs = 0;

let nextStringId = 1;
const strings = []; // Cordas fixadas no ar
const particles = []; // Partículas luminosas ao tocar
const shockwaves = []; // Anéis de energia ao tocar

// Corda viva sendo segurada (pinça 1 ou 2 mãos) — pode ser tocada e deslizada ao vivo!
let heldString = null;
let mouseDraft = null;
let lastMousePos = null;

// Rastreamento da posição anterior dos 20 pontos por mão (e mouse)
const prevFingertips = new Map();
const fingertipTrails = new Map();
const pluckCooldowns = new Map();

const MIN_STRING_LENGTH = 60;
const GRAB_ENDPOINT_RADIUS = 38;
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

function intersectSegments(p1, p2, a, b) {
  const rx = p2.x - p1.x;
  const ry = p2.y - p1.y;
  const sx = b.x - a.x;
  const sy = b.y - a.y;

  const denom = cross2D(rx, ry, sx, sy);
  if (Math.abs(denom) < 1e-6) return null;

  const qpx = a.x - p1.x;
  const qpy = a.y - p1.y;

  const t = cross2D(qpx, qpy, sx, sy) / denom;
  const u = cross2D(qpx, qpy, rx, ry) / denom;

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

/**
 * Calcula a distância assinada de um ponto P até o segmento A->B (para efeito elástico pré-dedilhado).
 */
function pointToSegmentSigned(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1) return null;
  const u = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  if (u < 0.05 || u > 0.95) return null;
  const len = Math.sqrt(lenSq);
  const nx = -dy / len;
  const ny = dx / len;
  const signedDist = (p.x - a.x) * nx + (p.y - a.y) * ny;
  return { u, signedDist, absDist: Math.abs(signedDist) };
}

// --- Gestão de cordas ---
function createStringObj(a, b, customNote = null, opts = {}) {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const note = customNote || lengthToNote(len, width, currentScaleId);
  return {
    id: nextStringId++,
    a: { x: a.x, y: a.y },
    b: { x: b.x, y: b.y },
    length: len,
    note,
    liveFreq: note.freq,
    amp: 0,
    phase: 0,
    pluckPos: 0.5,
    direction: 1,
    glow: 0.85,
    bendU: 0.5,
    bendOffset: 0,
    thicknessScale: opts.thicknessScale || 1,
    timbreOverride: opts.timbreOverride || null,
    isGuitar: Boolean(opts.isGuitar),
    createdAt: performance.now(),
    lastPluckedAt: 0,
    activeVoices: [],
  };
}

function addAirString(a, b, silent = false, customNote = null, opts = {}) {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < MIN_STRING_LENGTH) return null;

  const str = createStringObj(a, b, customNote, opts);
  strings.push(str);
  metricStrings.textContent = String(strings.length);

  if (!silent) {
    triggerPluck(str, 0.5, 0.36, 1);
  }
  return str;
}

function retuneAllStrings() {
  for (const str of strings) {
    if (str.isGuitar) continue; // Mantém afinação real do violão (E A D G B E)
    str.note = lengthToNote(str.length, width, currentScaleId);
    str.liveFreq = str.note.freq;
  }
  if (heldString) {
    heldString.note = lengthToNote(heldString.length, width, currentScaleId);
    heldString.liveFreq =
      slideMode === 'continuous'
        ? lengthToContinuousFreq(heldString.length, width, currentScaleId)
        : heldString.note.freq;
  }
}

function triggerPluck(str, pluckPos, velocity, direction = 1, useLiveFreq = false) {
  const now = performance.now();
  const vel = Math.max(0.12, Math.min(1, velocity));

  const midX = (str.a.x + str.b.x) * 0.5;
  const pan = (midX / Math.max(1, width)) * 2 - 1;
  const freqToPlay = useLiveFreq && str.liveFreq ? str.liveFreq : str.note.freq;

  const voice = synth.pluck(freqToPlay, {
    velocity: vel,
    pluckPos: Math.max(0.08, Math.min(0.92, pluckPos)),
    pan,
    timbreId: str.timbreOverride || synth.timbreId,
  });

  if (voice) {
    str.activeVoices = (str.activeVoices || []).filter((v) => v.isActive());
    str.activeVoices.push(voice);
    if (str.activeVoices.length > 4) {
      str.activeVoices.shift();
    }
  }

  // Solta a tensão elástica e inicia vibração harmônica
  str.bendOffset = 0;
  str.amp = Math.min(36, 8 + vel * 28);
  str.phase = 0;
  str.pluckPos = pluckPos;
  str.direction = direction;
  str.glow = 1;
  str.lastPluckedAt = now;

  metricNote.textContent = `${str.note.name} (${Math.round(freqToPlay)} Hz)`;

  const hitX = str.a.x + (str.b.x - str.a.x) * pluckPos;
  const hitY = str.a.y + (str.b.y - str.a.y) * pluckPos;

  // Anel de energia (shockwave) no ponto do dedilhado
  shockwaves.push({
    x: hitX,
    y: hitY,
    radius: 8,
    maxRadius: 42 + vel * 68,
    life: 1,
    hue: str.note.hue,
    lineWidth: 2 + vel * 3,
  });

  // Partículas luminosas
  const count = Math.floor(7 + vel * 15);
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = (0.9 + Math.random() * 3.0) * (0.5 + vel);
    particles.push({
      x: hitX,
      y: hitY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 1,
      decay: 0.02 + Math.random() * 0.024,
      radius: 2 + Math.random() * 2.8,
      hue: str.note.hue,
    });
  }
}

function createHarpPreset() {
  synth.unlock();
  strings.length = 0;
  const count = 6;
  const startY = height * 0.22;
  const endY = height * 0.74;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const y = startY + t * (endY - startY);
    const span = width * (0.60 - t * 0.36);
    const cx = width * 0.5;
    addAirString({ x: cx - span / 2, y }, { x: cx + span / 2, y }, true);
  }
  metricStrings.textContent = String(strings.length);
}

/**
 * Adiciona um violão real de 6 cordas com afinação padrão exata (E2 A2 D3 G3 B3 E4),
 * timbre Violão Nylon (Karplus-Strong) e calibres visuais proporcionais (bordões -> primas).
 */
function createGuitarPreset() {
  synth.unlock();
  synth.setTimbre('nylon');
  selectTimbre.value = 'nylon';
  strings.length = 0;

  const count = GUITAR_STANDARD_TUNING.length; // 6 cordas
  const span = Math.min(width * 0.76, 860);
  const cx = width * 0.5;
  const startY = height * 0.26;
  const endY = height * 0.72;
  // Leve inclinação natural de braço de violão (~16px)
  const tilt = Math.min(28, height * 0.035);

  const created = [];
  for (let i = 0; i < count; i++) {
    const g = GUITAR_STANDARD_TUNING[i];
    const t = i / (count - 1);
    const y = startY + t * (endY - startY);
    const str = addAirString(
      { x: cx - span / 2, y: y - tilt },
      { x: cx + span / 2, y: y + tilt },
      true,
      {
        index: g.index,
        name: g.name,
        midi: g.midi,
        freq: g.freq,
        hue: g.hue,
        pitchT: t,
      },
      {
        thicknessScale: g.thickness,
        timbreOverride: 'nylon',
        isGuitar: true,
      }
    );
    if (str) created.push(str);
  }

  metricStrings.textContent = String(strings.length);
  setStatus('Violão 6 cordas ativo (E2 · A2 · D3 · G3 · B3 · E4)', 'live');

  // Arpejo suave de confirmação (6ª até 1ª corda) para ouvir a afinação do violão
  created.forEach((str, idx) => {
    setTimeout(() => {
      if (strings.includes(str)) {
        triggerPluck(str, 0.52, 0.42, 1);
      }
    }, idx * 75);
  });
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
  const dt = Math.max(4, now - prev.time);
  const dist = Math.hypot(curr.x - prev.x, curr.y - prev.y);
  if (dist < 1.4 || dt > 180) return;

  const speedNorm = (dist / Math.max(1, width)) / (dt / 1000);
  const velocity = Math.max(0.12, Math.min(1, (speedNorm - 0.08) / 2.0));

  const targets = extraTarget ? [...strings, extraTarget] : strings;
  for (const str of targets) {
    if (str !== extraTarget && now - str.createdAt < 220) continue;

    const cdKey = `${str.id}_${cooldownGroupKey}`;
    const lastHit = pluckCooldowns.get(cdKey) || 0;
    if (now - lastHit < PLUCK_COOLDOWN_MS) continue;

    const hit = intersectSegments(prev, curr, str.a, str.b);
    if (hit) {
      pluckCooldowns.set(cdKey, now);
      const isHeld = str === extraTarget;
      triggerPluck(str, hit.u, velocity, hit.side, isHeld && slideMode === 'continuous');
    }
  }
}

/**
 * Tenta pegar uma extremidade de uma corda já fixa no ar para mover/reafinar ao vivo.
 */
function tryGrabExistingString(pinchPt, handId) {
  let bestIdx = -1;
  let bestDist = GRAB_ENDPOINT_RADIUS;
  let grabbedEnd = 'b';

  for (let i = strings.length - 1; i >= 0; i--) {
    const s = strings[i];
    const dA = Math.hypot(pinchPt.x - s.a.x, pinchPt.y - s.a.y);
    const dB = Math.hypot(pinchPt.x - s.b.x, pinchPt.y - s.b.y);
    if (dA < bestDist) {
      bestDist = dA;
      bestIdx = i;
      grabbedEnd = 'a';
    }
    if (dB < bestDist) {
      bestDist = dB;
      bestIdx = i;
      grabbedEnd = 'b';
    }
  }

  if (bestIdx === -1) return null;

  const [existing] = strings.splice(bestIdx, 1);
  metricStrings.textContent = String(strings.length);

  // Mantém a extremidade oposta ancorada em `a` e liga a extremidade pega em `b` (dragHandId)
  if (grabbedEnd === 'a') {
    const oldA = existing.a;
    existing.a = existing.b;
    existing.b = oldA;
  }
  existing.anchorHandId = null;
  existing.dragHandId = handId;
  return existing;
}

function createHeldString(a, b, anchorHandId, dragHandId) {
  const str = createStringObj(a, b);
  str.glow = 0.9;
  str.anchorHandId = anchorHandId;
  str.dragHandId = dragHandId;
  return str;
}

// --- Atualização das mãos (pinça 1 ou 2 mãos + reafinar + slide ao vivo + efeito elástico) ---
function processHands(hands, now) {
  const handById = new Map(hands.map((h) => [h.id, h]));
  const pinchingHands = hands.filter((h) => h.isPinching);

  if (!heldString) {
    if (pinchingHands.length >= 2) {
      const h0 = pinchingHands[0];
      const h1 = pinchingHands[1];
      heldString = createHeldString(h0.pinchPoint, h1.pinchPoint, h0.id, h1.id);
    } else if (pinchingHands.length === 1) {
      const h0 = pinchingHands[0];
      // Primeiro tenta pegar a ponta de uma corda existente para reafinar; senão cria nova
      heldString =
        tryGrabExistingString(h0.pinchPoint, h0.id) ||
        createHeldString(h0.pinchPoint, h0.pinchPoint, null, h0.id);
    }
  } else {
    if (heldString.anchorHandId) {
      const hA = handById.get(heldString.anchorHandId);
      if (hA && hA.isPinching) {
        heldString.a = { ...hA.pinchPoint };
      } else {
        heldString.anchorHandId = null;
      }
    }

    if (heldString.dragHandId) {
      const hB = handById.get(heldString.dragHandId);
      if (hB && hB.isPinching) {
        heldString.b = { ...hB.pinchPoint };
      } else {
        heldString.dragHandId = null;
      }
    }

    if (!heldString.anchorHandId && heldString.dragHandId) {
      const otherPinch = pinchingHands.find((h) => h.id !== heldString.dragHandId);
      if (otherPinch) {
        heldString.anchorHandId = otherPinch.id;
        heldString.a = { ...otherPinch.pinchPoint };
      }
    } else if (heldString.anchorHandId && !heldString.dragHandId) {
      const tempPt = heldString.a;
      heldString.a = heldString.b;
      heldString.b = tempPt;
      heldString.dragHandId = heldString.anchorHandId;
      heldString.anchorHandId = null;
    }

    // Atualiza comprimento, nota e aplica Slide / Pitch Bend ao vivo nas vozes que ainda estão soando!
    heldString.length = Math.hypot(
      heldString.b.x - heldString.a.x,
      heldString.b.y - heldString.a.y
    );
    heldString.note = lengthToNote(heldString.length, width, currentScaleId);
    heldString.liveFreq =
      slideMode === 'continuous'
        ? lengthToContinuousFreq(heldString.length, width, currentScaleId)
        : heldString.note.freq;

    if (heldString.activeVoices && heldString.activeVoices.length > 0) {
      heldString.activeVoices = heldString.activeVoices.filter((v) => v.isActive());
      for (const voice of heldString.activeVoices) {
        voice.setFrequency(heldString.liveFreq);
      }
      if (heldString.activeVoices.length > 0) {
        metricNote.textContent = `${heldString.note.name} (${Math.round(heldString.liveFreq)} Hz)`;
      }
    }

    // Soltou todas as mãos -> fixa a corda no ar (ou descarta se curta demais)
    if (!heldString.anchorHandId && !heldString.dragHandId) {
      if (heldString.length >= MIN_STRING_LENGTH) {
        const finalized = {
          ...heldString,
          createdAt: now,
          anchorHandId: null,
          dragHandId: null,
          liveFreq: heldString.note.freq,
        };
        strings.push(finalized);
        metricStrings.textContent = String(strings.length);
        if (now - finalized.lastPluckedAt > 300) {
          triggerPluck(finalized, 0.5, 0.34, 1);
        }
      }
      heldString = null;
    }
  }

  // Mãos livres podem tocar todas as cordas — inclusive a heldString ao vivo!
  const activeKeys = new Set();
  const freeFingertips = [];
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
        const pt = hand.points[ptIdx];
        prevFingertips.set(key, { x: pt.x, y: pt.y, time: now });
        continue;
      }

      const groupKey = `${hand.id}_f${getFingerGroup(ptIdx)}`;
      const isTip = FINGERTIP_INDICES.includes(ptIdx);
      if (isTip) freeFingertips.push(hand.points[ptIdx]);
      checkFingerCrossing(key, hand.points[ptIdx], now, groupKey, isTip, playableHeld);
    }
  }

  // Atualiza efeito elástico pré-dedilhado nas cordas quando uma ponta de dedo chega perto
  updateElasticBend(freeFingertips, playableHeld);

  for (const key of prevFingertips.keys()) {
    if (!key.startsWith('mouse_') && !activeKeys.has(key)) {
      prevFingertips.delete(key);
      fingertipTrails.delete(key);
    }
  }
}

function updateElasticBend(points, extraTarget = null) {
  const targets = extraTarget ? [...strings, extraTarget] : strings;
  const maxPullDist = 26;

  for (const str of targets) {
    let best = null;
    for (const pt of points) {
      const res = pointToSegmentSigned(pt, str.a, str.b);
      if (res && res.absDist < maxPullDist) {
        if (!best || res.absDist < best.absDist) {
          best = res;
        }
      }
    }

    if (best && str.amp < 5) {
      const strength = 1 - best.absDist / maxPullDist;
      const targetOffset = best.signedDist * 0.45 * strength;
      str.bendU = best.u;
      str.bendOffset += (targetOffset - str.bendOffset) * 0.45;
    } else {
      str.bendOffset *= 0.72;
      if (Math.abs(str.bendOffset) < 0.1) str.bendOffset = 0;
    }
  }
}

// --- Modo Mouse / Toque ---
function getPointerPos(e) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: e.clientX - rect.left,
    y: e.clientY - rect.top,
  };
}

canvas.addEventListener('pointerdown', (e) => {
  if (!mouseMode) return;
  synth.unlock();
  const pos = getPointerPos(e);
  lastMousePos = pos;
  mouseDraft = createStringObj(pos, pos);
  canvas.setPointerCapture(e.pointerId);
});

canvas.addEventListener('pointermove', (e) => {
  if (!mouseMode) return;
  const pos = getPointerPos(e);
  lastMousePos = pos;
  const now = performance.now();

  if (mouseDraft) {
    mouseDraft.b = pos;
    mouseDraft.length = Math.hypot(pos.x - mouseDraft.a.x, pos.y - mouseDraft.a.y);
    mouseDraft.note = lengthToNote(mouseDraft.length, width, currentScaleId);
    mouseDraft.liveFreq = mouseDraft.note.freq;
    prevFingertips.set('mouse_0', { x: pos.x, y: pos.y, time: now });
  } else {
    checkFingerCrossing('mouse_0', pos, now);
    updateElasticBend([pos]);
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
  lastMousePos = null;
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
    const mirrored = facingMode === 'user';
    if (blackBgMode && segmenter.hasMask && coverRect) {
      video.style.visibility = 'hidden';
      ctx.fillStyle = '#04060b';
      ctx.fillRect(0, 0, width, height);
      segmenter.drawPerson(ctx, video, width, height, coverRect, videoOpacity, mirrored);
      return;
    }

    video.style.visibility = 'visible';
    video.style.opacity = String(videoOpacity);
    video.style.transform = mirrored ? 'scaleX(-1)' : 'none';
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
  const nx = -dy / len;
  const ny = dx / len;

  if (str.amp > 0.05) {
    const visualFreq = 26 + (note.index / 23) * 44;
    str.phase += dtSec * visualFreq;
    str.amp *= Math.pow(0.08, dtSec);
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

  ctx.beginPath();
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    let disp = 0;

    // Vibração multi-harmônica após o toque
    if (str.amp > 0.05) {
      const m1 = Math.sin(Math.PI * u) * Math.sin(str.phase);
      const m2 = 0.35 * Math.sin(2 * Math.PI * u) * Math.sin(str.phase * 2.02 + 0.6);
      const m3 = 0.14 * Math.sin(3 * Math.PI * u) * Math.sin(str.phase * 3.05 + 1.2);
      disp += str.amp * str.direction * (m1 + m2 + m3);
    }

    // Efeito elástico pré-dedilhado (curva suave triangular no ponto do dedo)
    if (Math.abs(str.bendOffset) > 0.1) {
      const bu = Math.max(0.05, Math.min(0.95, str.bendU));
      const tent = u <= bu ? u / bu : (1 - u) / (1 - bu);
      disp += str.bendOffset * tent;
    }

    const px = a.x + dx * u + nx * disp;
    const py = a.y + dy * u + ny * disp;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }

  const gauge = str.thicknessScale || 1;

  // Camada 1: Halo neon largo e intenso
  ctx.strokeStyle = glowColor;
  ctx.globalAlpha = 0.45 + str.glow * 0.45;
  ctx.lineWidth = (12 + str.glow * 14) * gauge;
  ctx.shadowColor = glowColor;
  ctx.shadowBlur = 24 + str.glow * 30;
  ctx.stroke();

  // Camada 2: Corpo grosso e vivo da corda
  ctx.globalAlpha = 0.98;
  ctx.strokeStyle = bodyColor;
  ctx.lineWidth = (6 + str.glow * 4.5) * gauge;
  ctx.shadowColor = glowColor;
  ctx.shadowBlur = 12;
  ctx.stroke();

  // Camada 3: Núcleo luminoso central
  ctx.globalAlpha = 1;
  ctx.strokeStyle = coreColor;
  ctx.lineWidth = (2.6 + str.glow * 2) * gauge;
  ctx.shadowBlur = 4;
  ctx.stroke();

  // Pinos luminosos nas extremidades da corda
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
  ctx.fillStyle = `hsla(${note.hue}, 100%, 84%, ${0.68 + str.glow * 0.32})`;
  ctx.fillText(note.name, midX + nx * 22, midY + ny * 22);

  ctx.restore();
}

/**
 * Desenha o badge flutuante com nota, frequência e régua visual de afinação (Grave <-> Agudo).
 */
function drawTuningBadge(a, b, note, freq, isSlide = false) {
  const color = `hsl(${note.hue}, 100%, 62%)`;
  const midX = (a.x + b.x) * 0.5;
  const midY = (a.y + b.y) * 0.5 - 32;
  const label = `${note.name} · ${Math.round(freq)} Hz${isSlide ? ' · SLIDE' : ''}`;

  ctx.save();
  ctx.font = '700 12px ui-monospace, SFMono-Regular, Menlo, monospace';
  const tw = Math.max(126, ctx.measureText(label).width);
  const boxW = tw + 22;
  const boxH = 38;

  ctx.fillStyle = 'rgba(10, 14, 24, 0.88)';
  ctx.beginPath();
  ctx.roundRect(midX - boxW / 2, midY - boxH / 2, boxW, boxH, 10);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Texto da nota + Hz
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, midX, midY - 6);

  // Régua discreta de afinação (esquerda = grave, direita = agudo)
  const barW = boxW - 24;
  const barX = midX - barW / 2;
  const barY = midY + 9;
  const t = note.pitchT ?? note.index / 23;

  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.beginPath();
  ctx.roundRect(barX, barY - 2, barW, 4, 2);
  ctx.fill();

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(barX, barY - 2, Math.max(4, barW * t), 4, 2);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(barX + barW * t, barY, 4, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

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
  ctx.restore();

  if (valid) {
    drawTuningBadge(a, b, note, note.freq, false);
  } else {
    const midX = (a.x + b.x) * 0.5;
    const midY = (a.y + b.y) * 0.5 - 22;
    ctx.save();
    ctx.font = '700 12px ui-monospace, SFMono-Regular, Menlo, monospace';
    const label = 'Estique a mão';
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(10, 14, 24, 0.84)';
    ctx.beginPath();
    ctx.roundRect(midX - tw / 2 - 10, midY - 12, tw + 20, 24, 8);
    ctx.fill();
    ctx.fillStyle = '#cbd5e1';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, midX, midY);
    ctx.restore();
  }
}

// Cores neon vivas para os 5 dedos (polegar, indicador, médio, anelar, mínimo)
const FINGER_COLORS = ['#fbbf24', '#38bdf8', '#34d399', '#f472b6', '#c084fc'];

function drawHands(hands) {
  ctx.save();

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

    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(226, 232, 240, 0.75)';
    ctx.fill();

    for (const idx of ACTIVE_POINT_INDICES) {
      const pt = pts[idx];
      const isTip = FINGERTIP_INDICES.includes(idx);
      const group = getFingerGroup(idx);
      const color = FINGER_COLORS[group] || '#6ee7ff';

      ctx.beginPath();
      ctx.arc(pt.x, pt.y, isTip ? 6.5 : 4.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = isTip ? 14 : 8;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(pt.x, pt.y, isTip ? 2.6 : 1.7, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.shadowBlur = 0;
      ctx.fill();
    }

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

function drawShockwaves() {
  ctx.save();
  for (let i = shockwaves.length - 1; i >= 0; i--) {
    const sw = shockwaves[i];
    sw.radius += (sw.maxRadius - sw.radius) * 0.16;
    sw.life -= 0.045;
    if (sw.life <= 0) {
      shockwaves.splice(i, 1);
      continue;
    }

    ctx.beginPath();
    ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2);
    ctx.strokeStyle = `hsla(${sw.hue}, 100%, 72%, ${sw.life * 0.85})`;
    ctx.lineWidth = sw.lineWidth * sw.life;
    ctx.shadowColor = `hsl(${sw.hue}, 100%, 60%)`;
    ctx.shadowBlur = 14;
    ctx.stroke();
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
    const mirrored = facingMode === 'user';
    coverRect = getVideoCoverRect(video, width, height);
    const res = tracker.detect(video, width, height, coverRect, mirrored);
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
  } else if (mouseMode && lastMousePos && !mouseDraft) {
    updateElasticBend([lastMousePos]);
  }

  drawBackground(coverRect);

  for (const str of strings) {
    drawString(str, dtSec);
  }

  if (heldString) {
    if (heldString.length >= MIN_STRING_LENGTH) {
      drawString(heldString, dtSec);
      drawTuningBadge(
        heldString.a,
        heldString.b,
        heldString.note,
        heldString.liveFreq || heldString.note.freq,
        slideMode === 'continuous'
      );
    } else {
      drawDraftString(heldString);
    }
  }

  drawDraftString(mouseDraft);
  drawShockwaves();
  drawParticles();

  if (cameraActive && latestHands.length > 0) {
    drawHands(latestHands);
  }

  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

// --- Controles, Áudio Mobile & Câmera ---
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
    synth.pluck(261.63, { velocity: 0.45, pluckPos: 0.5, pan: 0 });
  }
});

function stopCurrentCamera() {
  if (currentStream) {
    for (const track of currentStream.getTracks()) {
      track.stop();
    }
    currentStream = null;
  }
}

async function startCamera(requestedFacing = facingMode) {
  synth.unlock();
  overlay.classList.add('hidden');
  setStatus('Solicitando acesso à câmera...', 'loading');

  try {
    stopCurrentCamera();
    facingMode = requestedFacing;

    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        facingMode: { ideal: facingMode },
      },
      audio: false,
    });
    currentStream = stream;
    video.srcObject = stream;
    await video.play();
    tracker.resetSmoothing();

    await synth.unlock();
    updateAudioBanner();

    await tracker.init((msg) => setStatus(msg, 'loading'));

    cameraActive = true;
    btnCamera.textContent = 'Câmera ON';
    btnFlipCamera.textContent =
      facingMode === 'user' ? 'Câmera: Frontal' : 'Câmera: Traseira';
    setStatus('MediaPipe Hands ativo (20 pts/mão)', 'live');
    updateAudioBanner();
  } catch (err) {
    console.error(err);
    setStatus(`Câmera indisponível (${err.name}). Usando modo Mouse.`, 'idle');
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
      'Modo Mouse: arraste para criar corda • passe o cursor para tocar';
  } else {
    hintText.textContent =
      'Pinça 1 ou 2 mãos = esticar/reafinar • Toque com a outra mão + deslize ao vivo • Soltar = fixar';
  }
}

// --- Eventos da UI ---
btnStartCamera.addEventListener('click', () => startCamera('user'));
btnStartMouse.addEventListener('click', async () => {
  await synth.unlock();
  overlay.classList.add('hidden');
  enableMouseMode(true);
  setStatus('Modo Mouse/Toque ativo (Karplus-Strong)', 'live');
  createHarpPreset();
  updateAudioBanner();
});

btnCamera.addEventListener('click', () => {
  if (!cameraActive) startCamera(facingMode);
});

btnFlipCamera.addEventListener('click', () => {
  const next = facingMode === 'user' ? 'environment' : 'user';
  startCamera(next);
});

btnSettings.addEventListener('click', () => {
  settingsPanel.classList.toggle('hidden');
  btnSettings.classList.toggle('btn-primary', !settingsPanel.classList.contains('hidden'));
});

btnCloseSettings.addEventListener('click', () => {
  settingsPanel.classList.add('hidden');
  btnSettings.classList.remove('btn-primary');
});

btnFullscreen.addEventListener('click', () => {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
});

selectTimbre.addEventListener('change', (e) => {
  synth.unlock();
  synth.setTimbre(e.target.value);
  // Toca uma nota de demonstração curta ao trocar o timbre
  const demoNote = SCALES[currentScaleId].notes[5];
  synth.pluck(demoNote.freq, { velocity: 0.55, pluckPos: 0.5, pan: 0 });
});

selectScale.addEventListener('change', (e) => {
  currentScaleId = e.target.value;
  retuneAllStrings();
});

selectSlide.addEventListener('change', (e) => {
  slideMode = e.target.value;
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
        blackBgMode ? 'MediaPipe Hands + Fundo Preto ativo' : 'MediaPipe Hands ativo (20 pts/mão)',
        'live'
      );
    }
  } else {
    video.style.visibility = 'visible';
    if (cameraActive) {
      setStatus('MediaPipe Hands ativo (20 pts/mão)', 'live');
    }
  }
});

btnMouse.addEventListener('click', () => {
  synth.unlock();
  enableMouseMode(!mouseMode);
});

btnPreset.addEventListener('click', createHarpPreset);
btnGuitar.addEventListener('click', createGuitarPreset);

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
  } else if (e.key === 'Escape') {
    settingsPanel.classList.add('hidden');
    btnSettings.classList.remove('btn-primary');
  }
});
