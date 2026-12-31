/**
 * Wrapper para o MediaPipe Hand Landmarker do Google (21 pontos por mão).
 * Inclui Filtro One-Euro adaptativo + detecção de pinça 3D com debounce temporal,
 * filtro anti-punho e filtro anti-movimento brusco para eliminar linhas fantasma.
 */

const TASKS_VISION_CDN =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs';
const WASM_ROOT =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';
const HAND_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

// Índices dos 21 landmarks do MediaPipe Hands
export const FINGERTIP_INDICES = [4, 8, 12, 16, 20];
// 21 pontos ativos por mão (pulso/base da palma + todas as 4 articulações de cada um dos 5 dedos)
export const ACTIVE_POINT_INDICES = [
  0,                // Pulso / base da palma
  1, 2, 3, 4,       // Polegar
  5, 6, 7, 8,       // Indicador
  9, 10, 11, 12,    // Médio
  13, 14, 15, 16,   // Anelar
  17, 18, 19, 20,   // Mínimo
];

export function getFingerGroup(landmarkIdx) {
  if (landmarkIdx <= 0) return 5; // Grupo da palma/pulso
  return Math.floor((landmarkIdx - 1) / 4);
}

export const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],       // Polegar
  [0, 5], [5, 6], [6, 7], [7, 8],       // Indicador
  [5, 9], [9, 10], [10, 11], [11, 12],  // Médio
  [9, 13], [13, 14], [14, 15], [15, 16],// Anelar
  [13, 17], [17, 18], [18, 19], [19, 20], // Mínimo
  [0, 17],                              // Base da palma
];

// Parâmetros responsivos para pinça natural (1 ou 2 mãos)
const PINCH_ENTER_RATIO = 0.44;        // Distância normalizada para iniciar pinça
const PINCH_EXIT_RATIO = 0.62;         // Histerese generosa para não soltar enquanto estica
const PINCH_CONFIRM_MS = 65;           // Confirmação rápida (~2 frames)
const PINCH_RELEASE_GRACE_MS = 120;    // Tolerância contra frames ruidosos enquanto segura
const MAX_START_SPEED_NORM = 3.2;      // Permite fazer pinça mesmo movimentando as mãos

/**
 * Filtro One-Euro (Casiez et al., 2012):
 * Remove tremor quando o dedo está parado e mantém resposta instantânea em movimentos rápidos.
 */
class OneEuroFilter1D {
  constructor(minCutoff = 1.8, beta = 0.018, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.xPrev = null;
    this.dxPrev = 0;
  }

  _alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  filter(x, dt) {
    if (this.xPrev === null) {
      this.xPrev = x;
      this.dxPrev = 0;
      return x;
    }
    const safeDt = Math.max(0.004, Math.min(0.1, dt));
    const dx = (x - this.xPrev) / safeDt;
    const ad = this._alpha(this.dCutoff, safeDt);
    const edx = ad * dx + (1 - ad) * this.dxPrev;
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    const a = this._alpha(cutoff, safeDt);
    const filtered = a * x + (1 - a) * this.xPrev;
    this.xPrev = filtered;
    this.dxPrev = edx;
    return filtered;
  }
}

function dist3D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));
}

/**
 * Verifica se a mão está fechada em punho (médio, anelar e mínimo dobrados para dentro da palma).
 * Evita disparar pinça quando o usuário fecha a mão ou passa rápido de lado.
 */
function isClosedFist(worldOrLm) {
  const wrist = worldOrLm[0];
  const pairs = [
    [12, 9],  // Médio: ponta vs base
    [16, 13], // Anelar: ponta vs base
    [20, 17], // Mínimo: ponta vs base
  ];
  let curledCount = 0;
  for (const [tipIdx, mcpIdx] of pairs) {
    const dTip = dist3D(worldOrLm[tipIdx], wrist);
    const dMcp = dist3D(worldOrLm[mcpIdx], wrist);
    if (dTip < dMcp * 1.08) {
      curledCount++;
    }
  }
  return curledCount >= 3;
}

export class HandTracker {
  constructor() {
    this.landmarker = null;
    this.lastVideoTime = -1;
    this.lastDetectTs = 0;
    this.pinchMeta = new Map(); // handKey -> { active, candidateSince, lostSince, prevWrist }
    this.filters = new Map();   // handKey -> Array<{ fx, fy }>
    this.lastInferenceMs = 0;
  }

  async init(onStatus) {
    if (this.landmarker) return;

    onStatus?.('Carregando MediaPipe Hand Landmarker...');
    const visionModule = await import(TASKS_VISION_CDN);
    const { FilesetResolver, HandLandmarker } = visionModule;

    const vision = await FilesetResolver.forVisionTasks(WASM_ROOT);

    const commonOptions = {
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.45,
      minHandPresenceConfidence: 0.45,
      minTrackingConfidence: 0.48,
    };

    try {
      this.landmarker = await HandLandmarker.createFromOptions(vision, {
        ...commonOptions,
        baseOptions: {
          modelAssetPath: HAND_MODEL_URL,
          delegate: 'GPU',
        },
      });
    } catch {
      this.landmarker = await HandLandmarker.createFromOptions(vision, {
        ...commonOptions,
        baseOptions: {
          modelAssetPath: HAND_MODEL_URL,
          delegate: 'CPU',
        },
      });
    }
  }

  resetSmoothing() {
    this.filters.clear();
    this.pinchMeta.clear();
    this.lastVideoTime = -1;
  }

  /**
   * Processa o quadro atual do vídeo e retorna as mãos detectadas com suavização One-Euro
   * e detecção robusta de pinça 3D.
   */
  detect(video, width, height, coverRect = null, mirrored = true) {
    if (!this.landmarker || video.readyState < 2) {
      return { hands: [], inferenceMs: this.lastInferenceMs, updated: false };
    }

    if (video.currentTime === this.lastVideoTime) {
      return { hands: null, inferenceMs: this.lastInferenceMs, updated: false };
    }
    this.lastVideoTime = video.currentTime;

    const t0 = performance.now();
    const dtSec = this.lastDetectTs ? (t0 - this.lastDetectTs) / 1000 : 1 / 60;
    this.lastDetectTs = t0;

    const result = this.landmarker.detectForVideo(video, t0);
    this.lastInferenceMs = performance.now() - t0;

    const hands = [];
    const seenKeys = new Set();

    const rawHands = result.landmarks || [];
    const worldHands = result.worldLandmarks || [];
    const handednessList = result.handednesses || [];

    const dx = coverRect ? coverRect.dx : 0;
    const dy = coverRect ? coverRect.dy : 0;
    const dw = coverRect ? coverRect.dw : width;
    const dh = coverRect ? coverRect.dh : height;

    for (let i = 0; i < rawHands.length; i++) {
      const lm = rawHands[i];
      const wlm = worldHands[i] || lm;
      const handedness = handednessList[i]?.[0];
      const confidence = handedness?.score ?? 1;
      // Ignora apenas detecções muito ruidosas (permite palma rápida ou inclinada)
      if (confidence < 0.35) continue;

      const label = handedness?.categoryName || `Hand${i}`;
      const handKey = seenKeys.has(label) ? `${label}_${i}` : label;
      seenKeys.add(handKey);

      let handFilters = this.filters.get(handKey);
      if (!handFilters || handFilters.length !== lm.length) {
        handFilters = lm.map(() => ({
          fx: new OneEuroFilter1D(1.9, 0.016, 1.0),
          fy: new OneEuroFilter1D(1.9, 0.016, 1.0),
        }));
        this.filters.set(handKey, handFilters);
      }

      // Mapeia os 21 landmarks para pixels no canvas + suavização One-Euro
      const points = lm.map((p, idx) => {
        const rawX = dx + (mirrored ? 1 - p.x : p.x) * dw;
        const rawY = dy + p.y * dh;
        return {
          x: handFilters[idx].fx.filter(rawX, dtSec),
          y: handFilters[idx].fy.filter(rawY, dtSec),
          z: p.z,
        };
      });

      // Combina distância 2D (visual na câmera) + 3D (worldLandmarks) para não falhar por ruído de profundidade Z
      const palm3D = Math.max(
        0.03,
        dist3D(wlm[0], wlm[9]),
        dist3D(wlm[5], wlm[17]) * 1.15
      );
      const pinchRatio3D = dist3D(wlm[4], wlm[8]) / palm3D;

      const palm2D = Math.max(
        0.04,
        Math.hypot(lm[0].x - lm[9].x, lm[0].y - lm[9].y),
        Math.hypot(lm[5].x - lm[17].x, lm[5].y - lm[17].y) * 1.15
      );
      const pinchRatio2D = Math.hypot(lm[4].x - lm[8].x, lm[4].y - lm[8].y) / palm2D;
      const pinchRatio = Math.min(pinchRatio2D, pinchRatio3D);

      // Calcula velocidade da mão para evitar disparos apenas em movimentos extremos
      let meta = this.pinchMeta.get(handKey);
      if (!meta) {
        meta = {
          active: false,
          candidateSince: 0,
          lostSince: 0,
          prevPos: { x: points[8].x, y: points[8].y },
        };
        this.pinchMeta.set(handKey, meta);
      }

      const safeDt = Math.max(0.008, Math.min(0.12, dtSec));
      const movePx = Math.hypot(
        points[8].x - meta.prevPos.x,
        points[8].y - meta.prevPos.y
      );
      const speedNorm = (movePx / Math.max(1, width)) / safeDt;
      meta.prevPos = { x: points[8].x, y: points[8].y };

      const fist = isClosedFist(wlm);
      const isFastMove = speedNorm > MAX_START_SPEED_NORM;

      let pinchProgress = 0;

      if (meta.active) {
        // Já está em pinça: usa histerese + janela de graça para não soltar enquanto estica
        if (pinchRatio < PINCH_EXIT_RATIO) {
          meta.lostSince = 0;
          pinchProgress = 1;
        } else {
          if (!meta.lostSince) meta.lostSince = t0;
          if (t0 - meta.lostSince >= PINCH_RELEASE_GRACE_MS) {
            meta.active = false;
            meta.candidateSince = 0;
            meta.lostSince = 0;
            pinchProgress = 0;
          } else {
            pinchProgress = 1;
          }
        }
      } else {
        // Permite dedos restantes dobrados naturalmente ao fazer pinça (mão esquerda ou duas mãos)
        const validCandidate = pinchRatio < PINCH_ENTER_RATIO && !isFastMove;

        if (validCandidate) {
          if (!meta.candidateSince) meta.candidateSince = t0;
          const elapsed = t0 - meta.candidateSince;
          pinchProgress = Math.min(1, elapsed / PINCH_CONFIRM_MS);
          if (elapsed >= PINCH_CONFIRM_MS) {
            meta.active = true;
            meta.lostSince = 0;
            pinchProgress = 1;
          }
        } else {
          meta.candidateSince = 0;
          pinchProgress = 0;
        }
      }

      const pinchPoint = {
        x: (points[4].x + points[8].x) * 0.5,
        y: (points[4].y + points[8].y) * 0.5,
      };

      const palmCenter = {
        x: (points[0].x + points[5].x + points[9].x + points[13].x + points[17].x) / 5,
        y: (points[0].y + points[5].y + points[9].y + points[13].y + points[17].y) / 5,
      };

      hands.push({
        id: handKey,
        label,
        points,
        palmCenter,
        isPinching: meta.active,
        pinchProgress,
        pinchRatio,
        pinchPoint,
        speedNorm,
        isFist: fist,
      });
    }

    // Limpa estados e filtros antigos de mãos que saíram do quadro
    for (const key of this.pinchMeta.keys()) {
      if (!seenKeys.has(key)) {
        this.pinchMeta.delete(key);
        this.filters.delete(key);
      }
    }

    return { hands, inferenceMs: this.lastInferenceMs, updated: true };
  }
}
