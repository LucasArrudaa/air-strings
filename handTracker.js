/**
 * Wrapper para o MediaPipe Hand Landmarker do Google (21 pontos por mão).
 * Inclui Filtro One-Euro adaptativo para eliminar tremor sem adicionar lag em movimentos rápidos.
 */

const TASKS_VISION_CDN =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs';
const WASM_ROOT =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';
const HAND_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

// Índices dos 21 landmarks do MediaPipe Hands
export const FINGERTIP_INDICES = [4, 8, 12, 16, 20];
// 20 pontos ativos por mão (todas as 4 articulações de cada um dos 5 dedos)
export const ACTIVE_POINT_INDICES = [
  1, 2, 3, 4,       // Polegar
  5, 6, 7, 8,       // Indicador
  9, 10, 11, 12,    // Médio
  13, 14, 15, 16,   // Anelar
  17, 18, 19, 20,   // Mínimo
];

export function getFingerGroup(landmarkIdx) {
  if (landmarkIdx <= 0) return -1;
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

export class HandTracker {
  constructor() {
    this.landmarker = null;
    this.lastVideoTime = -1;
    this.lastDetectTs = 0;
    this.pinchStates = new Map(); // handKey -> boolean (histerese de pinça)
    this.filters = new Map(); // handKey -> Array<{ fx, fy }>
    this.lastInferenceMs = 0;
  }

  async init(onStatus) {
    if (this.landmarker) return;

    onStatus?.('Carregando MediaPipe Hand Landmarker...');
    const visionModule = await import(TASKS_VISION_CDN);
    const { FilesetResolver, HandLandmarker } = visionModule;

    const vision = await FilesetResolver.forVisionTasks(WASM_ROOT);

    try {
      this.landmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: HAND_MODEL_URL,
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.45,
        minHandPresenceConfidence: 0.45,
        minTrackingConfidence: 0.45,
      });
    } catch {
      this.landmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: HAND_MODEL_URL,
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.45,
        minHandPresenceConfidence: 0.45,
        minTrackingConfidence: 0.45,
      });
    }
  }

  resetSmoothing() {
    this.filters.clear();
    this.pinchStates.clear();
    this.lastVideoTime = -1;
  }

  /**
   * Processa o quadro atual do vídeo e retorna as mãos detectadas com suavização One-Euro.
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
    const handednessList = result.handednesses || [];

    const dx = coverRect ? coverRect.dx : 0;
    const dy = coverRect ? coverRect.dy : 0;
    const dw = coverRect ? coverRect.dw : width;
    const dh = coverRect ? coverRect.dh : height;

    for (let i = 0; i < rawHands.length; i++) {
      const lm = rawHands[i];
      const label = handednessList[i]?.[0]?.categoryName || `Hand${i}`;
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

      // Mede tamanho de referência da palma (pulso 0 até base do dedo médio 9)
      const palmSize = Math.hypot(
        points[9].x - points[0].x,
        points[9].y - points[0].y
      );
      const refSize = Math.max(24, palmSize);

      // Distância entre ponta do polegar (4) e ponta do indicador (8)
      const pinchDist = Math.hypot(
        points[4].x - points[8].x,
        points[4].y - points[8].y
      );
      const pinchRatio = pinchDist / refSize;

      // Histerese para evitar flicker ao abrir/fechar a pinça
      const wasPinching = this.pinchStates.get(handKey) || false;
      const isPinching = wasPinching ? pinchRatio < 0.47 : pinchRatio < 0.34;
      this.pinchStates.set(handKey, isPinching);

      const pinchPoint = {
        x: (points[4].x + points[8].x) * 0.5,
        y: (points[4].y + points[8].y) * 0.5,
      };

      hands.push({
        id: handKey,
        label,
        points,
        isPinching,
        pinchRatio,
        pinchPoint,
      });
    }

    // Limpa estados e filtros antigos de mãos que saíram do quadro
    for (const key of this.pinchStates.keys()) {
      if (!seenKeys.has(key)) {
        this.pinchStates.delete(key);
        this.filters.delete(key);
      }
    }

    return { hands, inferenceMs: this.lastInferenceMs, updated: true };
  }
}
